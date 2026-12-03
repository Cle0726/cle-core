/**
 * Pure thread run-lifecycle state tracker for K8-1 P3 -- fills in the three missing run
 * states (`queued`, `waiting`, `interrupted`) alongside the run states C.le. already has
 * (`idle`, `running`, `completed`, `failed`, `aborted`), with clean transition validation
 * and a Metre-board friendly status projector.
 *
 * Background: briefs/cle-core-1120/T3-PORT-PLAN.md section 3 item 4 and section 4 row P3;
 * briefs/cle-core-1120/T3-EVENTS.md section 2 item 3 ("运行状态要补") and section 6 item 4.
 *
 * This is a pure new module -- it does not touch any existing business module. It only emits
 * onto thread-events' appendLifecycle, which already restricts the *emitted* `lifecycle`
 * event's `state` to queued/waiting/interrupted (see thread-events' lifecyclePayload) --
 * running, completed, failed and aborted are tracked here for the full state machine but are
 * not routed through thread-events, matching T3-EVENTS.md's framing that those four already
 * have a C.le. story elsewhere (the chat/agent streams) and only the three gaps are new.
 *
 * Public shape:
 *   RUN_STATES: all 8 recognized states, in their natural lifecycle order.
 *   isValidTransition(from, to): pure boolean.
 *   reduceThreadLifecycle(currentState, nextState): pure reducer -- returns nextState or
 *     throws TypeError on an invalid transition (from an invalid currentState/nextState
 *     value, or a transition RUN_STATES-wise disallowed).
 *   projectMetreBoardStatus(state): pure mapper -- RUN_STATES plus the legacy board
 *     vocabulary used by metre-board (`done`, `stopped`) -> one of 'run' / 'wait' /
 *     'done' / 'fail', so existing Metre status consumers keep working unmodified.
 *   createThreadLifecycleTracker(store): stateful per-thread tracker. `store` must
 *     implement appendLifecycle (see thread-events). Exposes markQueued / markWaiting
 *     / markInterrupted / markRunning / markEnded / getState / snapshot / toMetreBoardStatus.
 */
import type { LifecycleDetails, ThreadEventEnvelope } from "./thread-events.js";

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

// Natural lifecycle order: idle -> queued -> running -> {waiting, completed, failed,
// aborted, interrupted} -> ... -> back to idle/queued for a fresh attempt.
export const RUN_STATES = Object.freeze([
  "idle",
  "queued",
  "running",
  "waiting",
  "interrupted",
  "completed",
  "failed",
  "aborted",
] as const);

export type RunState = (typeof RUN_STATES)[number];

// The three states thread-events' appendLifecycle actually carries onto the wire.
export const EMITTED_LIFECYCLE_STATES = Object.freeze([
  "queued",
  "waiting",
  "interrupted",
] as const);

export type EmittedLifecycleState = (typeof EMITTED_LIFECYCLE_STATES)[number];

// The terminal states a run can end in via markEnded (completed/failed/aborted are all
// "the run is over" -- interrupted is deliberately NOT terminal here, since T3-EVENTS.md
// treats it as a run that can still resume, not a finished one).
export const TERMINAL_END_STATES = Object.freeze(["completed", "failed", "aborted"] as const);

export type TerminalEndState = (typeof TERMINAL_END_STATES)[number];

const TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = Object.freeze({
  idle: Object.freeze(["queued", "running"] as const),
  queued: Object.freeze(["running", "interrupted", "aborted"] as const),
  running: Object.freeze(["waiting", "completed", "failed", "aborted", "interrupted"] as const),
  waiting: Object.freeze(["running", "interrupted", "aborted"] as const),
  interrupted: Object.freeze(["queued", "running", "idle"] as const),
  completed: Object.freeze(["idle", "queued"] as const),
  failed: Object.freeze(["idle", "queued"] as const),
  aborted: Object.freeze(["idle", "queued"] as const),
});

function isRunState(value: unknown): value is RunState {
  return typeof value === "string" && (RUN_STATES as readonly string[]).includes(value);
}

/** Pure: is `from -> to` an allowed transition? Unknown states are simply not valid. */
export function isValidTransition(from: unknown, to: unknown): boolean {
  if (!isRunState(from)) {
    return false;
  }
  const allowed = TRANSITIONS[from];
  return Array.isArray(allowed) && (allowed as readonly unknown[]).includes(to);
}

/**
 * Pure reducer: validates and "applies" a transition, returning the next state. Throws
 * TypeError (never silently clamps/ignores) when either state name is unrecognized or the
 * transition itself is disallowed -- callers get a clear, specific reason in every case.
 */
export function reduceThreadLifecycle(currentState: unknown, nextState: unknown): RunState {
  if (!isRunState(currentState)) {
    throw new TypeError(
      `currentState must be one of ${RUN_STATES.join(" / ")}, got ${String(currentState)}`,
    );
  }
  if (!isRunState(nextState)) {
    throw new TypeError(
      `nextState must be one of ${RUN_STATES.join(" / ")}, got ${String(nextState)}`,
    );
  }
  if (!isValidTransition(currentState, nextState)) {
    throw new TypeError(`invalid run-lifecycle transition: ${currentState} -> ${nextState}`);
  }
  return nextState;
}

export type MetreBoardStatus = "run" | "wait" | "done" | "fail";

// Metre-board projection. The RUN_STATES entries are new; `done` and `stopped` are kept as
// aliases matching metre-board's existing STATUS_WORDS/BOARD_STATE vocabulary verbatim
// (queued/running/waiting/failed/interrupted already agree with that file; `done`/`stopped`
// are the two words RUN_STATES doesn't have its own name for) so a caller holding an old-
// style status string still projects correctly and nothing already working breaks.
const METRE_BOARD_STATE: Readonly<Record<string, MetreBoardStatus>> = Object.freeze({
  idle: "wait",
  queued: "wait",
  running: "run",
  waiting: "wait",
  interrupted: "fail",
  completed: "done",
  failed: "fail",
  aborted: "fail",
  done: "done",
  stopped: "wait",
});

/** Pure: project any recognized run/board state onto the Metre board's run/wait/done/fail vocabulary. */
export function projectMetreBoardStatus(state: unknown): MetreBoardStatus {
  if (typeof state !== "string" || !Object.hasOwn(METRE_BOARD_STATE, state)) {
    throw new TypeError(`unrecognized state for Metre board projection: ${String(state)}`);
  }
  return METRE_BOARD_STATE[state]!;
}

export type ThreadLifecycleStore = {
  appendLifecycle: (
    threadId: string,
    details: LifecycleDetails,
    opts?: { at?: number; commandId?: string },
  ) => ThreadEventEnvelope;
};

export type ThreadLifecycleRecord = {
  state: RunState;
  detail: unknown;
  updatedAt: number | null;
};

export type ThreadLifecycleTransitionResult = ThreadLifecycleRecord & {
  envelope: ThreadEventEnvelope | null;
};

export type ThreadLifecycleSnapshotEntry = {
  threadId: string;
  state: RunState;
  detail: unknown;
  updatedAt: number | null;
};

export type ThreadLifecycleTracker = {
  markQueued: (threadId: string, detail?: unknown) => ThreadLifecycleTransitionResult;
  markWaiting: (threadId: string, detail?: unknown) => ThreadLifecycleTransitionResult;
  markInterrupted: (threadId: string, detail?: unknown) => ThreadLifecycleTransitionResult;
  markRunning: (threadId: string) => ThreadLifecycleTransitionResult;
  markEnded: (
    threadId: string,
    status: TerminalEndState,
    detail?: unknown,
  ) => ThreadLifecycleTransitionResult;
  getState: (threadId: string) => ThreadLifecycleRecord;
  snapshot: () => ThreadLifecycleSnapshotEntry[];
  toMetreBoardStatus: (threadId: string) => MetreBoardStatus;
};

function isTerminalEndState(value: unknown): value is TerminalEndState {
  return typeof value === "string" && (TERMINAL_END_STATES as readonly string[]).includes(value);
}

/**
 * Stateful per-thread tracker. `store` must implement appendLifecycle (thread-events'
 * createThreadEventStore does). Threads default to 'idle' the first time they're seen --
 * there is no explicit "register thread" step.
 */
export function createThreadLifecycleTracker(store: ThreadLifecycleStore): ThreadLifecycleTracker {
  if (!store || typeof store.appendLifecycle !== "function") {
    throw new TypeError("store must implement appendLifecycle (see thread-events)");
  }

  const records = new Map<string, ThreadLifecycleRecord>();

  function currentRecordOf(threadId: string): ThreadLifecycleRecord {
    return records.get(threadId) || { state: "idle", detail: undefined, updatedAt: null };
  }

  function transitionTo(
    threadId: string,
    nextState: RunState,
    detail: unknown,
    { emit }: { emit: boolean },
  ): ThreadLifecycleTransitionResult {
    assertNonEmptyString(threadId, "threadId");
    const current = currentRecordOf(threadId).state;
    reduceThreadLifecycle(current, nextState); // throws on an invalid move
    const record: ThreadLifecycleRecord = { state: nextState, detail, updatedAt: Date.now() };
    records.set(threadId, record);
    let envelope: ThreadEventEnvelope | null = null;
    if (emit) {
      envelope = store.appendLifecycle(
        threadId,
        detail === undefined ? { state: nextState } : { state: nextState, detail },
      );
    }
    return { ...record, envelope };
  }

  function markQueued(threadId: string, detail?: unknown): ThreadLifecycleTransitionResult {
    return transitionTo(threadId, "queued", detail, { emit: true });
  }

  function markWaiting(threadId: string, detail?: unknown): ThreadLifecycleTransitionResult {
    return transitionTo(threadId, "waiting", detail, { emit: true });
  }

  function markInterrupted(threadId: string, detail?: unknown): ThreadLifecycleTransitionResult {
    return transitionTo(threadId, "interrupted", detail, { emit: true });
  }

  function markRunning(threadId: string): ThreadLifecycleTransitionResult {
    // 'running' is not one of EMITTED_LIFECYCLE_STATES -- the run already has a C.le.
    // story via the chat/agent streams, so this only updates local tracker state.
    return transitionTo(threadId, "running", undefined, { emit: false });
  }

  function markEnded(
    threadId: string,
    status: TerminalEndState,
    detail?: unknown,
  ): ThreadLifecycleTransitionResult {
    if (!isTerminalEndState(status)) {
      throw new TypeError(
        `status must be one of ${TERMINAL_END_STATES.join(" / ")}, got ${String(status)}`,
      );
    }
    return transitionTo(threadId, status, detail, { emit: false });
  }

  function getState(threadId: string): ThreadLifecycleRecord {
    assertNonEmptyString(threadId, "threadId");
    return { ...currentRecordOf(threadId) };
  }

  function snapshot(): ThreadLifecycleSnapshotEntry[] {
    return [...records.entries()].map(([threadId, record]) => ({ threadId, ...record }));
  }

  function toMetreBoardStatus(threadId: string): MetreBoardStatus {
    return projectMetreBoardStatus(currentRecordOf(threadId).state);
  }

  return Object.freeze({
    markQueued,
    markWaiting,
    markInterrupted,
    markRunning,
    markEnded,
    getState,
    snapshot,
    toMetreBoardStatus,
  });
}
