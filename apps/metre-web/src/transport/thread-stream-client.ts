// Per-thread replay + live event reconciliation with gap healing.
//
// Design contract (K8-3 PR-1):
//  1. Attach a local live buffer before requesting replay.
//  2. snapshot -> reset projection and apply events in order; delta -> filter
//     events at or below the cursor, then apply in order.
//  3. Flush buffered live events with sequence > cursor after reconciliation.
//  4. A sequence jump (> lastSeq + 1) immediately triggers a catch-up replay.
//  5. Unknown kinds only advance the cursor; never throw or interrupt rendering.
//  6. Per-thread concurrency is coalesced (one replay in flight, one trailing).

import type { ThreadEventEnvelope, ThreadEventsReplayResult } from "./rpc-types.js";
import { isThreadEventEnvelope } from "./rpc-types.js";

export interface ThreadRpc {
  request(
    method: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
}

export interface ThreadStreamPorts {
  readonly rpc: ThreadRpc;
  readonly replayMethod?: string;
  readonly maxRetainedEvents?: number;
}

export interface ThreadStreamState {
  readonly threadId: string;
  readonly events: readonly ThreadEventEnvelope[];
  readonly lastSequence: number;
  readonly mode: "snapshot" | "delta" | null;
  readonly synchronized: boolean;
}

interface InternalThreadState {
  readonly bySequence: Map<number, ThreadEventEnvelope>;
  events: ThreadEventEnvelope[];
  lastSequence: number;
  mode: "snapshot" | "delta" | null;
  synchronized: boolean;
  replaying: boolean;
  pendingReplay: boolean;
  replayIdle: Promise<void> | null;
  resolveReplayIdle: (() => void) | null;
  readonly liveBuffer: ThreadEventEnvelope[];
  readonly knownKinds: Set<string>;
  streamId: string | null;
  needsSnapshot: boolean;
}

const DEFAULT_MAX_RETAINED_EVENTS = 256;
const DEFAULT_REPLAY_METHOD = "thread.events.replay";

type ReplayWithStream = ThreadEventsReplayResult & { readonly streamId?: string };

function streamIdOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const streamId = (value as { streamId?: unknown }).streamId;
  return typeof streamId === "string" && streamId ? streamId : null;
}

export function parseReplayResult(raw: unknown, threadId: string): ReplayWithStream | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (record.synchronized !== true || !Array.isArray(record.events)) {
    return null;
  }
  // A foreign snapshot must not reset this thread or advance its replay cursor.
  if (record.threadId !== undefined && record.threadId !== threadId) {
    return null;
  }
  // Applying a higher sequence first would discard earlier events as duplicates.
  const events = record.events.filter(isThreadEventEnvelope).toSorted((a, b) => a.sequence - b.sequence);
  const mode = record.mode === "delta" ? "delta" : "snapshot";
  const lastSequence =
    typeof record.lastSequence === "number" && Number.isInteger(record.lastSequence)
      ? record.lastSequence
      : events.reduce((max, event) => Math.max(max, event.sequence), 0);
  const streamId = streamIdOf(record);
  return { threadId, mode, events, lastSequence, synchronized: true, ...(streamId ? { streamId } : {}) };
}

export class ThreadStreamClient {
  private readonly threads = new Map<string, InternalThreadState>();

  constructor(private readonly ports: ThreadStreamPorts) {}

  getState(threadId: string): ThreadStreamState {
    const state = this.threads.get(threadId);
    if (!state) {
      return {
        threadId,
        events: [],
        lastSequence: 0,
        mode: null,
        synchronized: false,
      };
    }
    return {
      threadId,
      events: [...state.events],
      lastSequence: state.lastSequence,
      mode: state.mode,
      synchronized: state.synchronized,
    };
  }

  /** Buffer a live envelope. Caller must invoke flush after replay completes. */
  ingestLive(envelope: ThreadEventEnvelope): "applied" | "buffered" | "duplicate" | "gap" {
    if (!isThreadEventEnvelope(envelope)) {
      return "duplicate";
    }
    const state = this.stateOf(envelope.threadId);
    const incomingStream = streamIdOf(envelope);
    if (incomingStream && state.streamId && incomingStream !== state.streamId) {
      this.resetStream(state, incomingStream);
      state.liveBuffer.push(envelope);
      void this.sync(envelope.threadId);
      return "gap";
    }
    if (incomingStream && !state.streamId) {
      state.streamId = incomingStream;
    }
    if (state.replaying || state.needsSnapshot) {
      state.liveBuffer.push(envelope);
      if (state.replaying && envelope.sequence > state.lastSequence + 1) {
        state.pendingReplay = true;
      }
      if (!state.replaying) {
        void this.sync(envelope.threadId);
      }
      return "gap";
    }
    if (envelope.sequence <= state.lastSequence) {
      return "duplicate";
    }
    if (envelope.sequence > state.lastSequence + 1) {
      state.liveBuffer.push(envelope);
      void this.sync(envelope.threadId);
      return "gap";
    }
    this.insert(state, envelope);
    // A replay can finish before the missing live event reaches us.
    if (state.liveBuffer.length > 0) {
      this.flushBuffered(state);
    }
    return "applied";
  }

  /** Reconcile a thread from the gateway replay cursor. */
  async sync(threadId: string): Promise<ThreadStreamState | null> {
    const key = threadId.trim();
    if (!key) {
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
      const params: Record<string, unknown> =
        state.lastSequence > 0 && !state.needsSnapshot
          ? { threadId: key, afterSequence: state.lastSequence, ...(requestedStreamId ? { streamId: requestedStreamId } : {}) }
          : { threadId: key };
      const raw = await this.ports.rpc.request(this.ports.replayMethod ?? DEFAULT_REPLAY_METHOD, params);
      const result = parseReplayResult(raw, key);
      if (!result) {
        state.synchronized = false;
        return this.getState(key);
      }
      const responseStream = result.streamId ?? null;
      if (state.streamId !== requestedStreamId && responseStream !== state.streamId) {
        state.pendingReplay = true;
        return null;
      }
      if (responseStream && state.streamId && responseStream !== state.streamId) {
        this.resetStream(state, responseStream);
      } else if (responseStream && !state.streamId) {
        state.streamId = responseStream;
      }
      if (result.mode === "snapshot") {
        state.needsSnapshot = false;
        state.events = [];
        state.bySequence.clear();
        state.lastSequence = 0;
      }
      for (const envelope of result.events) {
        if (envelope.threadId !== key || envelope.sequence <= state.lastSequence) {
          continue;
        }
        this.insert(state, envelope);
      }
      if (result.lastSequence > state.lastSequence) {
        state.lastSequence = result.lastSequence;
      }
      state.mode = result.mode;
      state.synchronized = true;
      this.flushBuffered(state);
      return this.getState(key);
    } catch {
      state.synchronized = false;
      return null;
    } finally {
      state.replaying = false;
      if (state.pendingReplay) {
        state.pendingReplay = false;
        void this.sync(key);
      } else {
        const resolveIdle = state.resolveReplayIdle;
        state.replayIdle = null;
        state.resolveReplayIdle = null;
        resolveIdle?.();
      }
    }
  }

  /** Joins in-flight reconciliation and its coalesced trailing read without scheduling a request. */
  waitForReplayIdle(threadId: string): Promise<void> {
    const state = this.threads.get(threadId.trim());
    if (!state?.replaying) {
      return Promise.resolve();
    }
    state.replayIdle ??= new Promise<void>((resolve) => {
      state.resolveReplayIdle = resolve;
    });
    return state.replayIdle;
  }

  /** Flushes buffered live envelopes that are newer than the reconciliation cursor. */
  flushLive(threadId: string): ThreadStreamState {
    const state = this.stateOf(threadId);
    this.flushBuffered(state);
    return this.getState(threadId);
  }

  private flushBuffered(state: InternalThreadState): void {
    if (state.needsSnapshot) {
      return;
    }
    const buffered = state.liveBuffer.toSorted((a, b) => a.sequence - b.sequence);
    state.liveBuffer.length = 0;
    for (const envelope of buffered) {
      if (envelope.sequence <= state.lastSequence) {
        continue;
      }
      if (envelope.sequence > state.lastSequence + 1) {
        // Still disconnected from the cursor: re-buffer and retry on next sync.
        state.liveBuffer.push(envelope);
        continue;
      }
      this.insert(state, envelope);
    }
  }

  private resetStream(state: InternalThreadState, streamId: string): void {
    state.events = [];
    state.bySequence.clear();
    state.liveBuffer.length = 0;
    state.knownKinds.clear();
    state.lastSequence = 0;
    state.synchronized = false;
    state.streamId = streamId;
    state.needsSnapshot = true;
  }

  private insert(state: InternalThreadState, envelope: ThreadEventEnvelope): void {
    if (state.bySequence.has(envelope.sequence)) {
      return;
    }
    state.bySequence.set(envelope.sequence, envelope);
    state.events.push(envelope);
    state.events.sort((a, b) => a.sequence - b.sequence);
    const max = this.ports.maxRetainedEvents ?? DEFAULT_MAX_RETAINED_EVENTS;
    while (state.events.length > max) {
      const removed = state.events.shift();
      if (removed) {
        state.bySequence.delete(removed.sequence);
      }
    }
    state.lastSequence = Math.max(state.lastSequence, envelope.sequence);
    if (!state.knownKinds.has(envelope.kind)) {
      // Forward compatibility: unknown kinds are retained but never interpreted.
      state.knownKinds.add(envelope.kind);
    }
  }

  private stateOf(threadId: string): InternalThreadState {
    let state = this.threads.get(threadId);
    if (!state) {
      state = {
        bySequence: new Map(),
        events: [],
        lastSequence: 0,
        mode: null,
        synchronized: false,
        replaying: false,
        pendingReplay: false,
        replayIdle: null,
        resolveReplayIdle: null,
        liveBuffer: [],
        streamId: null,
        needsSnapshot: false,
        knownKinds: new Set(),
      };
      this.threads.set(threadId, state);
    }
    return state;
  }
}
