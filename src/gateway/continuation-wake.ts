/**
 * Pure continuation-wake tracker for K8-1 P6 -- equivalent of the provider
 * continuation service. Background commands/subtasks that finish after the
 * parent session was released idle must wake the parent; a parent that is still
 * attended sees the result through its own stream and is not woken twice.
 *
 * This is a pure new module. It emits onto a caller-supplied thread-event store's
 * generic `append` only -- an unrecognized `kind` simply advances the sequence
 * and is never validated or filtered, so the new `continuation_wake` /
 * `continuation_cancelled` kinds compose safely without editing that store.
 *
 * What this module is deliberately NOT: it does not own run-lifecycle state. A
 * caller that already tracks a thread as running/idle/waiting tells this tracker
 * the same thing through markThreadActive/markThreadIdle so the two modules stay
 * decoupled but composable.
 *
 * Public shape:
 *   createContinuationWakeTracker(store):
 *     registerBackgroundWork(threadId, jobId, detail) -> record
 *       Starts tracking one background command/subtask for a thread. Throws on an
 *       empty threadId/jobId or on registering an already-pending jobId twice.
 *     markThreadActive(threadId) / markThreadIdle(threadId)
 *       Tells the tracker whether the parent thread is currently attended
 *       (running) or has already been released idle/waiting. Threads default to
 *       "idle" the first time they're seen.
 *     markBackgroundWorkDone(threadId, jobId, detail) -> {record, woke, envelope}
 *       Completes a registered job. If the parent thread was already idle at
 *       completion time, emits a `continuation_wake` envelope via store.append
 *       (woke === true, envelope !== null); if the parent was still active, no
 *       wake is needed (woke === false, envelope === null). Throws on an empty
 *       threadId/jobId or on an unknown/already-completed jobId (double-completion
 *       is rejected, not silently ignored).
 *     cancelBackgroundWork(threadId, jobId, detail) -> {record, envelope}
 *       Cancels a registered job. Unlike completion, cancellation always emits a
 *       `continuation_cancelled` envelope regardless of whether the parent is
 *       active or idle. Throws on an empty threadId/jobId or on an
 *       unknown/already-resolved jobId.
 *     getPendingWork(threadId) -> [{jobId, detail, startedAt}, ...]
 *       Still-registered (not yet completed/cancelled) jobs for a thread, oldest
 *       first.
 *     snapshot() -> [{threadId, active, pending: [...]}, ...]
 *       Every thread the tracker has ever seen, each with its current active flag
 *       and still-pending jobs.
 */
import type { ThreadEventEnvelopeLike, ThreadEventStoreLike } from "./pending-requests.js";

/** One still-pending background job. */
export type BackgroundWorkRecord = {
  jobId: string;
  detail: unknown;
  startedAt: number;
};

/** A completed or cancelled background job. */
export type BackgroundWorkTerminalRecord = {
  jobId: string;
  detail: unknown;
  startedAt: number;
  endedAt: number;
};

export type ContinuationWakeResult = {
  record: BackgroundWorkTerminalRecord;
  /** True when the parent was idle and a `continuation_wake` envelope was emitted. */
  woke: boolean;
  envelope: ThreadEventEnvelopeLike | null;
};

export type ContinuationCancelResult = {
  record: BackgroundWorkTerminalRecord;
  envelope: ThreadEventEnvelopeLike;
};

export type ContinuationSnapshotEntry = {
  threadId: string;
  active: boolean;
  pending: BackgroundWorkRecord[];
};

export type ContinuationWakeTracker = {
  registerBackgroundWork(threadId: string, jobId: string, detail?: unknown): BackgroundWorkRecord;
  markThreadActive(threadId: string): void;
  markThreadIdle(threadId: string): void;
  markBackgroundWorkDone(threadId: string, jobId: string, detail?: unknown): ContinuationWakeResult;
  cancelBackgroundWork(threadId: string, jobId: string, detail?: unknown): ContinuationCancelResult;
  getPendingWork(threadId: string): BackgroundWorkRecord[];
  snapshot(): ContinuationSnapshotEntry[];
};

type ThreadState = {
  active: boolean;
  jobs: Map<string, BackgroundWorkRecord>;
};

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

/**
 * Create a tracker bound to one thread-event store. `store` must implement
 * `append` (the thread-event store does).
 */
export function createContinuationWakeTracker(
  store: ThreadEventStoreLike,
): ContinuationWakeTracker {
  if (!store || typeof store.append !== "function") {
    throw new TypeError("store must implement append (see thread-events)");
  }

  // threadId -> {active: boolean, jobs: Map<jobId, {detail, startedAt}>}
  const threads = new Map<string, ThreadState>();

  function stateFor(threadId: string): ThreadState {
    let state = threads.get(threadId);
    if (!state) {
      state = { active: false, jobs: new Map() };
      threads.set(threadId, state);
    }
    return state;
  }

  function requireJob(
    state: ThreadState,
    threadId: string,
    jobId: string,
    action: string,
  ): BackgroundWorkRecord {
    const job = state.jobs.get(jobId);
    if (!job) {
      throw new TypeError(
        `cannot ${action}: no pending background work ${jobId} for thread ${threadId}`,
      );
    }
    return job;
  }

  function registerBackgroundWork(
    threadId: string,
    jobId: string,
    detail?: unknown,
  ): BackgroundWorkRecord {
    assertNonEmptyString(threadId, "threadId");
    assertNonEmptyString(jobId, "jobId");
    const state = stateFor(threadId);
    if (state.jobs.has(jobId)) {
      throw new TypeError(`background work ${jobId} is already registered for thread ${threadId}`);
    }
    const record: BackgroundWorkRecord = { jobId, detail, startedAt: Date.now() };
    state.jobs.set(jobId, record);
    return { ...record };
  }

  function markThreadActive(threadId: string): void {
    assertNonEmptyString(threadId, "threadId");
    stateFor(threadId).active = true;
  }

  function markThreadIdle(threadId: string): void {
    assertNonEmptyString(threadId, "threadId");
    stateFor(threadId).active = false;
  }

  function markBackgroundWorkDone(
    threadId: string,
    jobId: string,
    detail?: unknown,
  ): ContinuationWakeResult {
    assertNonEmptyString(threadId, "threadId");
    assertNonEmptyString(jobId, "jobId");
    const state = stateFor(threadId);
    const job = requireJob(state, threadId, jobId, "complete");
    state.jobs.delete(jobId);
    const record: BackgroundWorkTerminalRecord = {
      jobId,
      detail: detail === undefined ? job.detail : detail,
      startedAt: job.startedAt,
      endedAt: Date.now(),
    };

    // The whole point of this module: only wake the parent when it had already
    // been released idle/waiting. An active (attended) parent will see the result
    // through its own already-open stream, so waking it again would be a
    // duplicate signal.
    const woke = state.active === false;
    let envelope: ThreadEventEnvelopeLike | null = null;
    if (woke) {
      envelope = store.append(threadId, "continuation_wake", {
        jobId,
        detail: record.detail,
        startedAt: record.startedAt,
        endedAt: record.endedAt,
      });
    }
    return { record, woke, envelope };
  }

  function cancelBackgroundWork(
    threadId: string,
    jobId: string,
    detail?: unknown,
  ): ContinuationCancelResult {
    assertNonEmptyString(threadId, "threadId");
    assertNonEmptyString(jobId, "jobId");
    const state = stateFor(threadId);
    const job = requireJob(state, threadId, jobId, "cancel");
    state.jobs.delete(jobId);
    const record: BackgroundWorkTerminalRecord = {
      jobId,
      detail: detail === undefined ? job.detail : detail,
      startedAt: job.startedAt,
      endedAt: Date.now(),
    };

    // Cancellation is unconditional: the parent needs to know its background work
    // was killed whether or not it is currently attended, so it never just
    // silently waits forever.
    const envelope = store.append(threadId, "continuation_cancelled", {
      jobId,
      detail: record.detail,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
    });
    return { record, envelope };
  }

  function getPendingWork(threadId: string): BackgroundWorkRecord[] {
    assertNonEmptyString(threadId, "threadId");
    const state = threads.get(threadId);
    if (!state) {
      return [];
    }
    return [...state.jobs.values()]
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((job) => ({ ...job }));
  }

  function snapshot(): ContinuationSnapshotEntry[] {
    return [...threads.entries()].map(([threadId, state]) => ({
      threadId,
      active: state.active,
      pending: [...state.jobs.values()]
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((job) => ({ ...job })),
    }));
  }

  return Object.freeze({
    registerBackgroundWork,
    markThreadActive,
    markThreadIdle,
    markBackgroundWorkDone,
    cancelBackgroundWork,
    getPendingWork,
    snapshot,
  });
}
