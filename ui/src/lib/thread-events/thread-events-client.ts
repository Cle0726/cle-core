// Control UI module: per-thread event replay/reconciliation client.
//
// This is a dependency-injected, side-effect-free port of the legacy
// thread-events frontend consumer. It tracks a monotonically increasing
// per-thread sequence cursor, reconciles delta and evicted-window snapshot
// replays from the gateway, retains a bounded recent-event window, and
// surfaces "session replaced" notices through injected sinks instead of
// touching the DOM or any global object directly.

export const MAX_RETAINED_EVENTS = 256;

const RPC_TIMEOUT_MS = 15_000;
const UNKNOWN_METHOD_RE = /unknown method|method not found|not found|not implemented|unsupported/i;
const PRIMARY_REPLAY_METHOD = "thread.events.replay";
const FALLBACK_REPLAY_METHOD = "pinkie.thread.events";

export interface ThreadEventEnvelope {
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly [key: string]: unknown;
}

export interface SessionReplacedCopy {
  readonly label: string;
  readonly text: string;
}

export interface SessionReplacedNotice extends SessionReplacedCopy {
  readonly threadId: string;
  readonly sequence: number;
  readonly reason: string;
}

export interface ThreadEventsUpdatedEvent {
  readonly threadId: string;
  readonly mode: "delta" | "snapshot";
  readonly cursor: number | null;
  readonly count: number;
}

export type ThreadEventsBusEvent =
  | { readonly type: "updated"; readonly detail: ThreadEventsUpdatedEvent }
  | { readonly type: "session-replaced"; readonly detail: SessionReplacedNotice };

export interface ThreadEventsBus {
  emit(event: ThreadEventsBusEvent): void;
}

export interface ThreadEventsRpcClient {
  request(
    method: string,
    params: Readonly<Record<string, unknown>>,
    timeoutMs: number,
  ): Promise<unknown>;
}

export interface ThreadEventsNotificationSink {
  notify(notice: SessionReplacedNotice): void;
}

export interface ThreadEventsBoardSink {
  setNotices(threadId: string, notices: readonly SessionReplacedNotice[]): void;
}

export interface ThreadEventsClientPorts {
  readonly rpc: ThreadEventsRpcClient;
  readonly bus: ThreadEventsBus;
  readonly notificationSink?: ThreadEventsNotificationSink;
  readonly boardSink?: ThreadEventsBoardSink;
}

export interface ThreadEventsState {
  readonly events: readonly ThreadEventEnvelope[];
  readonly cursor: number | null;
  readonly synchronized: boolean;
  readonly lastMode: "delta" | "snapshot" | null;
  readonly lastSyncAt: number | null;
  readonly notices: readonly SessionReplacedNotice[];
}

interface InternalThreadState {
  events: ThreadEventEnvelope[];
  readonly bySeq: Map<number, ThreadEventEnvelope>;
  cursor: number | null;
  synchronized: boolean;
  lastMode: "delta" | "snapshot" | null;
  lastSyncAt: number | null;
  replaying: boolean;
  pendingReplay: boolean;
  streamId: string | null;
  needsSnapshot: boolean;
  readonly notices: SessionReplacedNotice[];
}

interface ParsedReplayResponse {
  readonly events: readonly ThreadEventEnvelope[];
  readonly mode: "delta" | "snapshot";
  readonly snapshotSequence: number | null;
  readonly lastSequence: number | null;
  readonly streamId: string | null;
}

const SESSION_REPLACED_COPY: Readonly<Record<string, SessionReplacedCopy>> = Object.freeze({
  compaction: Object.freeze({ label: "压缩换记录", text: "上下文已压缩，已切换到新记录" }),
  midnight_rollover: Object.freeze({
    label: "跨天换记录",
    text: "跨过午夜节点，已自动切换到新记录",
  }),
  new_session: Object.freeze({ label: "新会话记录", text: "已开启新会话，切换到新记录" }),
});

const DEFAULT_SESSION_REPLACED_COPY: SessionReplacedCopy = Object.freeze({
  label: "记录已切换",
  text: "会话记录已切换，已自动同步最新内容",
});

/** Formats the user-facing copy for a session_replaced notice. Always brand-free. */
export function formatSessionReplaced(reason: string): SessionReplacedCopy {
  return SESSION_REPLACED_COPY[reason] ?? DEFAULT_SESSION_REPLACED_COPY;
}

function isValidEnvelope(candidate: unknown): candidate is ThreadEventEnvelope {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  const record = candidate as Record<string, unknown>;
  return (
    typeof record.sequence === "number" &&
    Number.isInteger(record.sequence) &&
    record.sequence >= 1 &&
    typeof record.threadId === "string" &&
    record.threadId.length > 0 &&
    typeof record.kind === "string" &&
    record.kind.length > 0
  );
}

function extractReplacedReason(envelope: ThreadEventEnvelope): string {
  const reason = envelope.reason;
  return typeof reason === "string" && reason.length > 0 ? reason : "unknown";
}

function parseReplayResponse(response: unknown): ParsedReplayResponse {
  if (typeof response !== "object" || response === null) {
    throw new Error("invalid thread events replay response");
  }
  const record = response as Record<string, unknown>;
  const rawEvents = record.events;
  if (!Array.isArray(rawEvents) || record.synchronized !== true) {
    throw new Error("invalid thread events replay response");
  }
  const events = rawEvents.filter(isValidEnvelope);
  const mode = record.mode === "delta" ? "delta" : "snapshot";
  const snapshotSequence = Number.isInteger(record.snapshotSequence)
    ? (record.snapshotSequence as number)
    : null;
  const lastSequence = Number.isInteger(record.lastSequence)
    ? (record.lastSequence as number)
    : null;
  const streamId = typeof record.streamId === "string" && record.streamId ? record.streamId : null;
  return { events, mode, snapshotSequence, lastSequence, streamId };
}

function createEmptyState(): InternalThreadState {
  return {
    events: [],
    bySeq: new Map(),
    cursor: null,
    synchronized: false,
    lastMode: null,
    lastSyncAt: null,
    replaying: false,
    pendingReplay: false,
    streamId: null,
    needsSnapshot: false,
    notices: [],
  };
}

function toPublicState(state: InternalThreadState | undefined): ThreadEventsState {
  if (!state) {
    return {
      events: [],
      cursor: null,
      synchronized: false,
      lastMode: null,
      lastSyncAt: null,
      notices: [],
    };
  }
  return {
    events: [...state.events],
    cursor: state.cursor,
    synchronized: state.synchronized,
    lastMode: state.lastMode,
    lastSyncAt: state.lastSyncAt,
    notices: [...state.notices],
  };
}

/**
 * Tracks per-thread event sequence cursors, reconciles replay responses
 * (delta merge or evicted-window snapshot reset), retains a bounded recent
 * window, and raises session_replaced notices. All side effects are routed
 * through the injected ports — no globals, no DOM, no timers.
 */
export class ThreadEventsClient {
  private readonly ports: ThreadEventsClientPorts;
  private readonly threads = new Map<string, InternalThreadState>();
  private readonly updatedListeners = new Set<(event: ThreadEventsUpdatedEvent) => void>();
  private readonly sessionReplacedListeners = new Set<(notice: SessionReplacedNotice) => void>();
  private preferredRpc: string | null = null;
  private disposed = false;

  constructor(ports: ThreadEventsClientPorts) {
    this.ports = ports;
  }

  /** Reads the current retained window and cursor for a thread (read-only). */
  getState(threadId: string): ThreadEventsState {
    return toPublicState(this.threads.get(threadId));
  }

  /** Returns the retained, sequence-ordered events for a thread. */
  timelineEntries(threadId: string): readonly ThreadEventEnvelope[] {
    return this.getState(threadId).events;
  }

  /** Inserts a single live envelope, deduping by sequence. Returns whether it was newly retained. */
  ingest(envelope: ThreadEventEnvelope): boolean {
    if (this.disposed || !isValidEnvelope(envelope)) {
      return false;
    }
    const state = this.stateOf(envelope.threadId);
    const incomingStream = typeof envelope.streamId === "string" ? envelope.streamId : null;
    let streamChanged = false;
    if (incomingStream && state.streamId && incomingStream !== state.streamId) {
      this.resetStream(state, envelope.threadId, incomingStream);
      streamChanged = true;
    } else if (incomingStream && !state.streamId) {
      state.streamId = incomingStream;
    }
    const inserted = this.insertEnvelopeIntoState(state, envelope.threadId, envelope);
    if (!inserted) {
      return false;
    }
    this.emitUpdated(envelope.threadId, { mode: "delta", cursor: state.cursor, count: 1 });
    if (streamChanged) {
      void this.sync(envelope.threadId);
    }
    return true;
  }

  /**
   * Requests a replay from the current cursor and reconciles the response.
   * Re-entrant calls for the same thread are coalesced into a single
   * trailing re-run instead of stacking concurrent requests.
   */
  async sync(threadId: string): Promise<ThreadEventsState | null> {
    const key = threadId.trim();
    if (!key || this.disposed) {
      return null;
    }
    const state = this.stateOf(key);
    if (state.replaying) {
      state.pendingReplay = true;
      return null;
    }
    state.replaying = true;
    const requestedStreamId = state.streamId;
    try {
      const response = await this.requestReplay(
        key,
        state.needsSnapshot ? null : state.cursor,
        requestedStreamId,
      );
      if (this.disposed) {
        return null;
      }
      const parsed = parseReplayResponse(response);
      // A live event from a new gateway may arrive while an old replay is in flight.
      // Never let the older response switch the client back to the previous stream.
      if (
        state.streamId !== requestedStreamId &&
        parsed.streamId &&
        parsed.streamId !== state.streamId
      ) {
        state.pendingReplay = true;
        return null;
      }
      return this.applyReplay(key, state, parsed);
    } catch {
      state.synchronized = false;
      return null;
    } finally {
      state.replaying = false;
      if (state.pendingReplay && !this.disposed) {
        state.pendingReplay = false;
        void this.sync(key);
      }
    }
  }

  /** Subscribes to retained-window updates. Returns an unsubscribe function. */
  onUpdated(listener: (event: ThreadEventsUpdatedEvent) => void): () => void {
    this.updatedListeners.add(listener);
    return () => {
      this.updatedListeners.delete(listener);
    };
  }

  /** Subscribes to session_replaced notices. Returns an unsubscribe function. */
  onSessionReplaced(listener: (notice: SessionReplacedNotice) => void): () => void {
    this.sessionReplacedListeners.add(listener);
    return () => {
      this.sessionReplacedListeners.delete(listener);
    };
  }

  /** Clears all retained state and listeners. Further calls become safe no-ops. */
  dispose(): void {
    this.disposed = true;
    this.threads.clear();
    this.updatedListeners.clear();
    this.sessionReplacedListeners.clear();
  }

  private stateOf(threadId: string): InternalThreadState {
    let state = this.threads.get(threadId);
    if (!state) {
      state = createEmptyState();
      this.threads.set(threadId, state);
    }
    return state;
  }

  private async requestReplay(
    threadId: string,
    afterSequence: number | null,
    streamId: string | null,
  ): Promise<unknown> {
    const params: Readonly<Record<string, unknown>> =
      afterSequence === null
        ? { threadId }
        : { threadId, afterSequence, ...(streamId ? { streamId } : {}) };
    const primary = this.preferredRpc ?? PRIMARY_REPLAY_METHOD;
    try {
      const response = await this.ports.rpc.request(primary, params, RPC_TIMEOUT_MS);
      if (this.preferredRpc === null) {
        this.preferredRpc = primary;
      }
      return response;
    } catch (error) {
      if (this.disposed) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (primary === PRIMARY_REPLAY_METHOD && UNKNOWN_METHOD_RE.test(message)) {
        this.preferredRpc = FALLBACK_REPLAY_METHOD;
        return this.ports.rpc.request(FALLBACK_REPLAY_METHOD, params, RPC_TIMEOUT_MS);
      }
      throw error;
    }
  }

  private applyReplay(
    threadId: string,
    state: InternalThreadState,
    parsed: ParsedReplayResponse,
  ): ThreadEventsState {
    if (parsed.streamId && state.streamId && parsed.streamId !== state.streamId) {
      this.resetStream(state, threadId, parsed.streamId);
    } else if (parsed.streamId && !state.streamId) {
      state.streamId = parsed.streamId;
    }
    const maxFromMeta = Math.max(parsed.snapshotSequence ?? 0, parsed.lastSequence ?? 0);
    if (parsed.mode === "snapshot") {
      state.needsSnapshot = false;
      const seenSequences = new Set(state.bySeq.keys());
      const incomingMax = parsed.events.reduce(
        (acc, env) => (env.sequence > acc ? env.sequence : acc),
        maxFromMeta,
      );
      const newerLive = state.events.filter((env) => env.sequence > incomingMax);
      state.events = [];
      state.bySeq.clear();
      state.cursor = incomingMax;
      for (const env of parsed.events) {
        this.insertEnvelopeIntoState(state, threadId, env, !seenSequences.has(env.sequence));
      }
      for (const env of newerLive) {
        this.insertEnvelopeIntoState(state, threadId, env, false);
      }
    } else {
      for (const env of parsed.events) {
        this.insertEnvelopeIntoState(state, threadId, env);
      }
      if (maxFromMeta > (state.cursor ?? 0)) {
        state.cursor = maxFromMeta;
      }
      if (state.cursor === null) {
        state.cursor = maxFromMeta;
      }
    }
    state.synchronized = true;
    state.lastMode = parsed.mode;
    state.lastSyncAt = Date.now();
    this.emitUpdated(threadId, {
      mode: parsed.mode,
      cursor: state.cursor,
      count: parsed.events.length,
    });
    return toPublicState(state);
  }

  private resetStream(state: InternalThreadState, threadId: string, streamId: string): void {
    state.events = [];
    state.bySeq.clear();
    state.cursor = null;
    state.notices.length = 0;
    state.synchronized = false;
    state.streamId = streamId;
    state.needsSnapshot = true;
    this.ports.boardSink?.setNotices(threadId, []);
  }

  private insertEnvelopeIntoState(
    state: InternalThreadState,
    threadId: string,
    envelope: ThreadEventEnvelope,
    notify = true,
  ): boolean {
    if (state.bySeq.has(envelope.sequence)) {
      return false;
    }
    state.bySeq.set(envelope.sequence, envelope);
    state.events.push(envelope);
    state.events.sort((a, b) => a.sequence - b.sequence);
    while (state.events.length > MAX_RETAINED_EVENTS) {
      const removed = state.events.shift();
      if (removed) {
        state.bySeq.delete(removed.sequence);
      }
    }
    if (state.cursor === null || envelope.sequence > state.cursor) {
      state.cursor = envelope.sequence;
    }
    if (notify && envelope.kind === "session_replaced") {
      this.handleSessionReplaced(state, threadId, envelope);
    }
    return true;
  }

  private handleSessionReplaced(
    state: InternalThreadState,
    threadId: string,
    envelope: ThreadEventEnvelope,
  ): void {
    const reason = extractReplacedReason(envelope);
    const copy = formatSessionReplaced(reason);
    const notice: SessionReplacedNotice = {
      threadId,
      sequence: envelope.sequence,
      reason,
      ...copy,
    };
    state.notices.push(notice);
    this.ports.notificationSink?.notify(notice);
    this.ports.boardSink?.setNotices(threadId, [...state.notices]);
    this.ports.bus.emit({ type: "session-replaced", detail: notice });
    for (const listener of this.sessionReplacedListeners) {
      listener(notice);
    }
  }

  private emitUpdated(
    threadId: string,
    detail: {
      readonly mode: "delta" | "snapshot";
      readonly cursor: number | null;
      readonly count: number;
    },
  ): void {
    const event: ThreadEventsUpdatedEvent = { threadId, ...detail };
    this.ports.bus.emit({ type: "updated", detail: event });
    for (const listener of this.updatedListeners) {
      listener(event);
    }
  }
}
