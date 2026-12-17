// Multi-session concurrent reconnect catch-up coordinator (K8-3 W3).
//
// Design contract (K8-3-FRONTEND-DESIGN.md §2.3B & K8-3-gap.md W3):
//  - On reconnect (and initial connect), concurrently reconciles the selected
//    session + secondary-pane threads + top-N watched sidebar sessions with:
//      1. `replayThread(threadId)` (`chat.history` + `thread.events.replay`)
//      2. `thread.pending.list({ threadId, includeDescendants: true })`
//      3. `thread.background.list({ threadId })`
//  - Caches per-thread pending approval queues and active background jobs so
//    switching from session A to session B already has B's pending approvals
//    and background tasks ready before B is opened.
//  - Respects Metre lock defense-in-depth: while `isLocked()` is true, pending
//    approval queries are skipped and cached pending queues are cleared.
//  - Zero DOM access, zero third-party brand names, failure-isolated per RPC.

import { buildApprovalQueue, type ApprovalQueue } from "../components/approval/approval-queue-store.js";
import type {
  BackgroundWorkRecord,
  SessionRow,
  ThreadEventEnvelope,
} from "./rpc-types.js";
import { parseBackgroundListResult, parsePendingListResult } from "./thread-rpc-client.js";
import type { ThreadRpc } from "./thread-stream-client.js";

export const DEFAULT_MAX_SIDEBAR_WATCHED = 6;

export interface ReconnectTargetsInput {
  readonly selectedKey: string | null;
  readonly secondaryPaneThreadIds?: readonly string[];
  readonly sidebarSessions: readonly SessionRow[];
  readonly maxSidebarWatched?: number;
}

export interface ThreadReconnectCatchupPorts {
  readonly rpc: ThreadRpc;
  readonly replayThread: (threadId: string) => Promise<unknown>;
  readonly isLocked?: () => boolean;
  readonly onUpdated?: () => void;
}

export interface ReconnectCatchupSummary {
  readonly targetThreadIds: readonly string[];
  readonly replayedThreadIds: readonly string[];
  readonly pendingLoadedThreadIds: readonly string[];
  readonly backgroundLoadedThreadIds: readonly string[];
}

function normalizeThreadKey(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isRunningSession(row: SessionRow): boolean {
  return (
    row.hasActiveRun === true ||
    (row.activeRunIds !== undefined && row.activeRunIds.length > 0)
  );
}

/**
 * Selects the ordered, deduplicated list of threads to concurrently reconcile
 * on reconnect:
 *   1. Currently selected primary thread (`selectedKey`)
 *   2. Secondary pane threads (e.g. open board voices / split pane)
 *   3. Top-N sidebar watched sessions (active/running first, then most recent)
 */
export function selectReconnectTargetThreadIds(input: ReconnectTargetsInput): readonly string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string | null | undefined): void => {
    const key = normalizeThreadKey(candidate);
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    ordered.push(key);
  };

  add(input.selectedKey);
  for (const id of input.secondaryPaneThreadIds ?? []) {
    add(id);
  }

  const maxSidebar = Math.max(0, input.maxSidebarWatched ?? DEFAULT_MAX_SIDEBAR_WATCHED);
  if (maxSidebar > 0 && input.sidebarSessions.length > 0) {
    const remaining = input.sidebarSessions.filter((row) => !seen.has(row.key.trim()));
    const prioritized = [...remaining].toSorted((a, b) => {
      const aRunning = isRunningSession(a) ? 1 : 0;
      const bRunning = isRunningSession(b) ? 1 : 0;
      if (aRunning !== bRunning) {
        return bRunning - aRunning;
      }
      const aTs = typeof a.updatedAt === "number" && Number.isFinite(a.updatedAt) ? a.updatedAt : -1;
      const bTs = typeof b.updatedAt === "number" && Number.isFinite(b.updatedAt) ? b.updatedAt : -1;
      if (aTs !== bTs) {
        return bTs - aTs;
      }
      return 0;
    });

    let addedSidebar = 0;
    for (const row of prioritized) {
      if (addedSidebar >= maxSidebar) {
        break;
      }
      const key = normalizeThreadKey(row.key);
      if (key && !seen.has(key)) {
        seen.add(key);
        ordered.push(key);
        addedSidebar += 1;
      }
    }
  }

  return ordered;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJobIdFromPayload(payload: unknown): string | null {
  if (!isPlainRecord(payload)) {
    return null;
  }
  for (const key of ["jobId", "id", "toolCallId"] as const) {
    const val = payload[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function readDetailTextFromPayload(payload: unknown): string | undefined {
  if (!isPlainRecord(payload)) {
    return undefined;
  }
  for (const key of ["summary", "command", "detail"] as const) {
    const val = payload[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

/**
 * Coordinates concurrent multi-session catch-up on reconnect and maintains
 * per-thread caches of pending approval queues and active background jobs.
 */
export class ThreadReconnectCatchup {
  private readonly pendingByThread = new Map<string, ApprovalQueue>();
  private readonly backgroundByThread = new Map<string, readonly BackgroundWorkRecord[]>();
  private readonly pendingSeq = new Map<string, number>();
  private readonly backgroundSeq = new Map<string, number>();
  private readonly backgroundEventsDuringFetch = new Map<string, ThreadEventEnvelope[]>();

  constructor(private readonly ports: ThreadReconnectCatchupPorts) {}

  /** Returns the pre-warmed approval queue for `threadId`, or `null` when locked or empty. */
  getCachedApprovalQueue(threadId: string | null): ApprovalQueue | null {
    if (!threadId || this.ports.isLocked?.()) {
      return null;
    }
    const queue = this.pendingByThread.get(threadId);
    return queue && queue.primary !== null ? queue : null;
  }

  /** Updates or clears the cached pending approval queue for one thread. */
  setPendingQueue(threadId: string, queue: ApprovalQueue | null): void {
    const key = normalizeThreadKey(threadId);
    if (!key) {
      return;
    }
    // A foreground refresh can resolve or clear approvals while catch-up is in flight.
    this.pendingSeq.set(key, (this.pendingSeq.get(key) ?? 0) + 1);
    if (!queue || queue.primary === null) {
      this.pendingByThread.delete(key);
    } else {
      this.pendingByThread.set(key, queue);
    }
  }

  /** Returns active background jobs for `threadId` (empty when locked or none active). */
  getBackgroundJobs(threadId: string | null): readonly BackgroundWorkRecord[] {
    if (!threadId || this.ports.isLocked?.()) {
      return [];
    }
    return this.backgroundByThread.get(threadId) ?? [];
  }

  /** Total count of active background jobs across all tracked threads. */
  getTotalBackgroundJobCount(): number {
    if (this.ports.isLocked?.()) {
      return 0;
    }
    let total = 0;
    for (const jobs of this.backgroundByThread.values()) {
      total += jobs.length;
    }
    return total;
  }

  /** Clears all cached sensitive approval queues immediately when Metre lock engages. */
  clearPendingForLock(): void {
    this.pendingByThread.clear();
    for (const key of this.pendingSeq.keys()) {
      this.pendingSeq.set(key, (this.pendingSeq.get(key) ?? 0) + 1);
    }
  }

  /** Refreshes `thread.pending.list` for a single thread and updates its cache. */
  async refreshPendingForThread(threadId: string): Promise<ApprovalQueue | null> {
    const outcome = await this.fetchPendingForThread(threadId);
    return outcome.queue;
  }

  private async fetchPendingForThread(
    threadId: string,
  ): Promise<{ readonly ok: boolean; readonly queue: ApprovalQueue | null }> {
    const key = normalizeThreadKey(threadId);
    if (!key || this.ports.isLocked?.()) {
      return { ok: false, queue: null };
    }
    const seq = (this.pendingSeq.get(key) ?? 0) + 1;
    this.pendingSeq.set(key, seq);
    try {
      const raw = await this.ports.rpc.request("thread.pending.list", {
        threadId: key,
        includeDescendants: true,
      });
      if (this.pendingSeq.get(key) !== seq || this.ports.isLocked?.()) {
        return { ok: false, queue: null };
      }
      const parsed = parsePendingListResult(raw, key);
      if (!parsed) {
        return { ok: false, queue: null };
      }
      const queue = buildApprovalQueue(parsed.pending, parsed.descendants ?? []);
      this.setPendingQueue(key, queue);
      return { ok: true, queue: queue.primary ? queue : null };
    } catch {
      return { ok: false, queue: null };
    }
  }

  /** Refreshes `thread.background.list` for a single thread and updates its cache. */
  async refreshBackgroundForThread(threadId: string): Promise<readonly BackgroundWorkRecord[] | null> {
    const key = normalizeThreadKey(threadId);
    if (!key) {
      return null;
    }
    const seq = (this.backgroundSeq.get(key) ?? 0) + 1;
    this.backgroundSeq.set(key, seq);
    const liveEvents: ThreadEventEnvelope[] = [];
    this.backgroundEventsDuringFetch.set(key, liveEvents);
    try {
      const raw = await this.ports.rpc.request("thread.background.list", { threadId: key });
      if (this.backgroundSeq.get(key) !== seq) {
        return null;
      }
      const parsed = parseBackgroundListResult(raw, key);
      if (!parsed) {
        return null;
      }
      if (parsed.jobs.length === 0) {
        this.backgroundByThread.delete(key);
      } else {
        this.backgroundByThread.set(key, parsed.jobs);
      }
      // The response describes an earlier snapshot. Replay events received while it
      // was in flight, including completions for jobs not yet in our cache.
      this.backgroundEventsDuringFetch.delete(key);
      for (const event of liveEvents) {
        this.applyLiveThreadEvent(event);
      }
      return this.backgroundByThread.get(key) ?? [];
    } catch {
      return null;
    } finally {
      if (this.backgroundEventsDuringFetch.get(key) === liveEvents) {
        this.backgroundEventsDuringFetch.delete(key);
      }
    }
  }

  /**
   * Concurrently catches up all target threads (selected + secondary pane +
   * top-N sidebar watched sessions) with replay, pending approvals, and
   * background job lists. Individual RPC failures never abort sibling threads.
   */
  async catchUp(input: ReconnectTargetsInput): Promise<ReconnectCatchupSummary> {
    const targetThreadIds = selectReconnectTargetThreadIds(input);
    const replayedThreadIds: string[] = [];
    const pendingLoadedThreadIds: string[] = [];
    const backgroundLoadedThreadIds: string[] = [];
    const locked = Boolean(this.ports.isLocked?.());

    if (locked) {
      this.clearPendingForLock();
    }

    await Promise.allSettled(
      targetThreadIds.map(async (threadId) => {
        const tasks: Array<Promise<void>> = [
          this.ports
            .replayThread(threadId)
            .then(() => {
              replayedThreadIds.push(threadId);
            })
            .catch(() => {
              // Individual replay failure must not block sibling sessions.
            }),
          this.refreshBackgroundForThread(threadId).then((jobs) => {
            if (jobs !== null) {
              backgroundLoadedThreadIds.push(threadId);
            }
          }),
        ];
        if (!locked) {
          tasks.push(
            this.fetchPendingForThread(threadId).then((outcome) => {
              if (outcome.ok) {
                pendingLoadedThreadIds.push(threadId);
              }
            }),
          );
        }
        await Promise.allSettled(tasks);
      }),
    );

    this.ports.onUpdated?.();
    return {
      targetThreadIds,
      replayedThreadIds,
      pendingLoadedThreadIds,
      backgroundLoadedThreadIds,
    };
  }

  /**
   * Applies live `background_work`, `continuation_wake`, and
   * `continuation_cancelled` envelopes to keep the background-job strip current
   * between reconnects. Returns `true` when the cached job list changed.
   */
  applyLiveThreadEvent(envelope: ThreadEventEnvelope): boolean {
    const key = normalizeThreadKey(envelope.threadId);
    if (!key) {
      return false;
    }
    if (
      (envelope.kind === "background_work" ||
        envelope.kind === "continuation_wake" ||
        envelope.kind === "continuation_cancelled") &&
      readJobIdFromPayload(envelope.payload)
    ) {
      this.backgroundEventsDuringFetch.get(key)?.push(envelope);
    }
    if (envelope.kind === "continuation_wake" || envelope.kind === "continuation_cancelled") {
      const jobId = readJobIdFromPayload(envelope.payload);
      if (!jobId) {
        return false;
      }
      const existing = this.backgroundByThread.get(key);
      if (!existing) {
        return false;
      }
      const next = existing.filter((job) => job.jobId !== jobId);
      if (next.length === existing.length) {
        return false;
      }
      if (next.length === 0) {
        this.backgroundByThread.delete(key);
      } else {
        this.backgroundByThread.set(key, next);
      }
      return true;
    }
    if (envelope.kind === "background_work") {
      const jobId = readJobIdFromPayload(envelope.payload);
      if (!jobId) {
        return false;
      }
      const rawStatus =
        isPlainRecord(envelope.payload) && typeof envelope.payload.status === "string"
          ? envelope.payload.status.trim().toLowerCase()
          : "running";
      const existing = this.backgroundByThread.get(key) ?? [];
      if (
        rawStatus === "completed" ||
        rawStatus === "done" ||
        rawStatus === "failed" ||
        rawStatus === "cancelled" ||
        rawStatus === "interrupted"
      ) {
        const next = existing.filter((job) => job.jobId !== jobId);
        if (next.length === existing.length) {
          return false;
        }
        if (next.length === 0) {
          this.backgroundByThread.delete(key);
        } else {
          this.backgroundByThread.set(key, next);
        }
        return true;
      }
      const detail = readDetailTextFromPayload(envelope.payload);
      const startedAt =
        typeof envelope.at === "number" && Number.isFinite(envelope.at) ? envelope.at : 0;
      const nextRecord: BackgroundWorkRecord = {
        jobId,
        ...(detail !== undefined ? { detail } : {}),
        startedAt,
      };
      const idx = existing.findIndex((job) => job.jobId === jobId);
      const next =
        idx === -1
          ? [...existing, nextRecord]
          : existing.map((job, i) => (i === idx ? nextRecord : job));
      this.backgroundByThread.set(key, next);
      return true;
    }
    return false;
  }
}
