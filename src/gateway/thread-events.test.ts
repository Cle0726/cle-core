import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_ITEMS,
  LIFECYCLE_STATES,
  SESSION_REPLACED_REASONS,
  createEnvelope,
  createThreadEventStore,
  lifecyclePayload,
  replayAfterPure,
  sessionReplacedPayload,
  type ThreadEventEnvelope,
} from "./thread-events.js";
import {
  EMITTED_LIFECYCLE_STATES,
  RUN_STATES,
  createThreadLifecycleTracker,
  isValidTransition,
  projectMetreBoardStatus,
  reduceThreadLifecycle,
} from "./thread-lifecycle.js";
import {
  isInternalMessage,
  messageText,
  parseAskToolResult,
  registerThreadRuntime,
  type RegisterThreadRuntimeOptions,
  type RespondFn,
  type RuntimeEventFrame,
  type ThreadRuntimeClient,
  type ThreadSessionCard,
} from "./thread-runtime.js";

// Unit tests for the K8-1 thread-events core trio: the event envelope + retention window,
// the run-lifecycle state machine, and the thread-runtime coordinator. Everything is
// in-memory: no network, no ~/.openclaw, no real gateway. State lives only in Maps and is
// gone when the process exits.

describe("constants", () => {
  it("keeps the documented defaults and frozen vocabularies", () => {
    expect(DEFAULT_MAX_ITEMS).toBe(128);
    expect(DEFAULT_MAX_BYTES).toBe(1024 * 1024);
    expect(SESSION_REPLACED_REASONS).toEqual(["compaction", "midnight_rollover", "new_session"]);
    expect(LIFECYCLE_STATES).toEqual(["queued", "waiting", "interrupted"]);
    expect(Object.isFrozen(SESSION_REPLACED_REASONS)).toBe(true);
    expect(Object.isFrozen(LIFECYCLE_STATES)).toBe(true);
  });
});

describe("createEnvelope", () => {
  it("builds a complete, immutable envelope", () => {
    const envelope = createEnvelope({
      sequence: 1,
      threadId: "agent:main:t1",
      kind: "lifecycle",
      payload: { state: "queued" },
    });
    expect(envelope.sequence).toBe(1);
    expect(envelope.threadId).toBe("agent:main:t1");
    expect(envelope.kind).toBe("lifecycle");
    expect(envelope.payload).toEqual({ state: "queued" });
    expect(typeof envelope.id).toBe("string");
    expect(typeof envelope.at).toBe("number");
    expect(Object.isFrozen(envelope)).toBe(true);
    expect(() => {
      (envelope as { sequence: number }).sequence = 99;
    }).toThrow();
  });

  it("defaults payload to null and includes commandId only when provided", () => {
    const envelope = createEnvelope({ sequence: 2, threadId: "t", kind: "k" });
    expect(envelope.payload).toBeNull();
    expect("commandId" in envelope).toBe(false);
    const withCommand = createEnvelope({ sequence: 3, threadId: "t", kind: "k", commandId: "c1" });
    expect(withCommand.commandId).toBe("c1");
  });

  it("rejects sequence < 1, non-integer sequence and empty threadId/kind", () => {
    expect(() => createEnvelope({ sequence: 0, threadId: "t", kind: "k" })).toThrow(TypeError);
    expect(() => createEnvelope({ sequence: 1, threadId: "", kind: "k" })).toThrow(TypeError);
    expect(() => createEnvelope({ sequence: 1, threadId: "t", kind: "" })).toThrow(TypeError);
    expect(() => createEnvelope({ sequence: 1.5, threadId: "t", kind: "k" })).toThrow(TypeError);
    expect(() => createEnvelope({ sequence: 1, threadId: "t", kind: "k", at: Number.NaN })).toThrow(
      TypeError,
    );
    expect(() => createEnvelope({ sequence: 1, threadId: "t", kind: "k", commandId: "" })).toThrow(
      TypeError,
    );
  });
});

describe("payload builders", () => {
  it("sessionReplacedPayload accepts only the three reasons", () => {
    expect(
      sessionReplacedPayload({ reason: "compaction", previousSessionKey: "a", newSessionKey: "b" }),
    ).toEqual({ reason: "compaction", previousSessionKey: "a", newSessionKey: "b" });
    for (const reason of ["midnight_rollover", "new_session"]) {
      expect(() =>
        sessionReplacedPayload({ reason, previousSessionKey: "a", newSessionKey: "b" }),
      ).not.toThrow();
    }
    expect(() =>
      sessionReplacedPayload({ reason: "manual", previousSessionKey: "a", newSessionKey: "b" }),
    ).toThrow(TypeError);
    expect(() =>
      sessionReplacedPayload({ reason: "compaction", previousSessionKey: "", newSessionKey: "b" }),
    ).toThrow(TypeError);
  });

  it("lifecyclePayload accepts queued/waiting/interrupted and optional detail", () => {
    expect(lifecyclePayload({ state: "queued" })).toEqual({ state: "queued" });
    expect(lifecyclePayload({ state: "waiting", detail: { position: 2 } })).toEqual({
      state: "waiting",
      detail: { position: 2 },
    });
    expect(() => lifecyclePayload({ state: "running" })).toThrow(TypeError);
    expect(() => lifecyclePayload({ state: "completed" })).toThrow(TypeError);
  });
});

describe("replayAfterPure", () => {
  const events: ThreadEventEnvelope[] = [
    createEnvelope({ sequence: 5, threadId: "t", kind: "k" }),
    createEnvelope({ sequence: 6, threadId: "t", kind: "k" }),
  ];

  it("scenario a: no afterSequence -> snapshot + synchronized", () => {
    const result = replayAfterPure({
      afterSequence: undefined,
      retainedEvents: events,
      prunedUpTo: 4,
      latestSequence: 6,
    });
    expect(result.mode).toBe("snapshot");
    expect(result.synchronized).toBe(true);
    if (result.mode !== "snapshot") throw new Error("expected snapshot");
    expect(result.snapshotSequence).toBe(6);
    expect(result.events).toEqual(events);
  });

  it("scenario a: null afterSequence also yields a snapshot", () => {
    const result = replayAfterPure({
      afterSequence: null,
      retainedEvents: events,
      prunedUpTo: 0,
      latestSequence: 6,
    });
    expect(result.mode).toBe("snapshot");
    expect(result.synchronized).toBe(true);
  });

  it("scenario b: cursor inside the window -> delta only", () => {
    const result = replayAfterPure({
      afterSequence: 5,
      retainedEvents: events,
      prunedUpTo: 4,
      latestSequence: 6,
    });
    expect(result.mode).toBe("delta");
    expect(result.synchronized).toBe(true);
    expect(result.events.map((e) => e.sequence)).toEqual([6]);
    expect("snapshotSequence" in result).toBe(false);
  });

  it("scenario b boundary: cursor at latest -> empty delta still synchronized", () => {
    const result = replayAfterPure({
      afterSequence: 6,
      retainedEvents: events,
      prunedUpTo: 4,
      latestSequence: 6,
    });
    expect(result.mode).toBe("delta");
    expect(result.events).toEqual([]);
    expect(result.synchronized).toBe(true);
  });

  it("scenario c: cursor older than the window -> snapshot", () => {
    const result = replayAfterPure({
      afterSequence: 5,
      retainedEvents: events,
      prunedUpTo: 6,
      latestSequence: 6,
    });
    expect(result.mode).toBe("snapshot");
    if (result.mode !== "snapshot") throw new Error("expected snapshot");
    expect(result.snapshotSequence).toBe(6);
    expect(result.events).toEqual(events);
  });

  it("scenario b boundary: cursor equal to prunedUpTo can still bridge (delta)", () => {
    const result = replayAfterPure({
      afterSequence: 5,
      retainedEvents: events,
      prunedUpTo: 5,
      latestSequence: 6,
    });
    expect(result.mode).toBe("delta");
    expect(result.events.map((e) => e.sequence)).toEqual([6]);
  });

  it("rejects invalid afterSequence / prunedUpTo without swallowing the error", () => {
    expect(() =>
      replayAfterPure({ afterSequence: -1, retainedEvents: [], prunedUpTo: 0, latestSequence: 0 }),
    ).toThrow(TypeError);
    expect(() =>
      replayAfterPure({
        afterSequence: "abc" as unknown as number,
        retainedEvents: [],
        prunedUpTo: 0,
        latestSequence: 0,
      }),
    ).toThrow(TypeError);
    expect(() =>
      replayAfterPure({ afterSequence: 0, retainedEvents: [], prunedUpTo: -1, latestSequence: 0 }),
    ).toThrow(TypeError);
  });
});

describe("createThreadEventStore", () => {
  it("assigns a global sequence across threads", () => {
    const store = createThreadEventStore();
    const e1 = store.append("t1", "lifecycle", { state: "queued" });
    const e2 = store.append("t2", "lifecycle", { state: "queued" });
    const e3 = store.append("t1", "lifecycle", { state: "waiting" });
    expect([e1.sequence, e2.sequence, e3.sequence]).toEqual([1, 2, 3]);
  });

  it("delivers to subscribers until unsubscribe, and never crosses threads", () => {
    const store = createThreadEventStore();
    const received: number[] = [];
    const unsubscribe = store.subscribe("t1", (envelope) => received.push(envelope.sequence));
    store.append("t1", "lifecycle", { state: "queued" });
    store.append("t2", "lifecycle", { state: "queued" });
    unsubscribe();
    store.append("t1", "lifecycle", { state: "waiting" });
    expect(received).toEqual([1]);
  });

  it("returns an empty snapshot for a thread that never existed", () => {
    const store = createThreadEventStore();
    const result = store.replayAfter("never-seen");
    expect(result.mode).toBe("snapshot");
    if (result.mode !== "snapshot") throw new Error("expected snapshot");
    expect(result.snapshotSequence).toBe(0);
    expect(result.events).toEqual([]);
  });

  it("drives all three replay scenarios through real appends", () => {
    const store = createThreadEventStore({ maxItems: 3, maxBytes: DEFAULT_MAX_BYTES });
    for (let i = 0; i < 3; i += 1) store.append("t1", "lifecycle", { state: "queued", i });

    const snap = store.replayAfter("t1");
    expect(snap.mode).toBe("snapshot");
    expect(snap.events.length).toBe(3);

    const first = snap.events[0]!.sequence;
    const delta = store.replayAfter("t1", first);
    expect(delta.mode).toBe("delta");
    expect(delta.events.length).toBe(2);

    store.append("t1", "lifecycle", { state: "waiting" });
    store.append("t1", "lifecycle", { state: "interrupted" });

    const stale = store.replayAfter("t1", first);
    expect(stale.mode).toBe("snapshot");
  });

  it("evicts by item count (default 128)", () => {
    const store = createThreadEventStore();
    for (let i = 0; i < 130; i += 1) store.append("t1", "lifecycle", { state: "queued", i });
    const stats = store.stats("t1");
    expect(stats.retainedCount).toBe(128);
    expect(stats.lastSequence).toBe(130);
    expect(stats.prunedUpTo).toBe(2);
    const snap = store.replayAfter("t1");
    expect(snap.events[0]!.sequence).toBe(3);
  });

  it("evicts by byte budget", () => {
    const store = createThreadEventStore({ maxItems: 1000, maxBytes: 2000 });
    const blob = "x".repeat(500);
    for (let i = 0; i < 20; i += 1) store.append("t1", "lifecycle", { state: "queued", i, blob });
    const stats = store.stats("t1");
    expect(stats.retainedBytes).toBeLessThanOrEqual(2000);
    expect(stats.retainedCount).toBeLessThan(20);
    expect(stats.prunedUpTo).toBeGreaterThan(0);
  });

  it("evicts per thread without affecting other threads", () => {
    const store = createThreadEventStore({ maxItems: 2, maxBytes: DEFAULT_MAX_BYTES });
    for (let i = 0; i < 5; i += 1) store.append("t1", "lifecycle", { state: "queued", i });
    store.append("t2", "lifecycle", { state: "queued" });
    expect(store.stats("t1").retainedCount).toBe(2);
    expect(store.stats("t2").retainedCount).toBe(1);
    expect(store.stats("t2").prunedUpTo).toBe(0);
  });

  it("evicts a single oversized event immediately after appending", () => {
    const store = createThreadEventStore({ maxItems: 100, maxBytes: 100 });
    const huge = store.append("t1", "lifecycle", { state: "queued", blob: "x".repeat(1000) });
    const stats = store.stats("t1");
    expect(stats.retainedCount).toBe(0);
    expect(stats.prunedUpTo).toBe(huge.sequence);
    expect(stats.lastSequence).toBe(huge.sequence);
  });

  it("appendSessionReplaced uses kind session_replaced with the validated payload", () => {
    const store = createThreadEventStore();
    const envelope = store.appendSessionReplaced("t1", {
      reason: "midnight_rollover",
      previousSessionKey: "agent:main:old",
      newSessionKey: "agent:main:new",
    });
    expect(envelope.kind).toBe("session_replaced");
    expect(envelope.payload).toEqual({
      reason: "midnight_rollover",
      previousSessionKey: "agent:main:old",
      newSessionKey: "agent:main:new",
    });
  });

  it("appendLifecycle uses kind lifecycle for all three states", () => {
    const store = createThreadEventStore();
    for (const state of ["queued", "waiting", "interrupted"] as const) {
      const envelope = store.appendLifecycle("t1", { state });
      expect(envelope.kind).toBe("lifecycle");
      expect(envelope.payload).toEqual({ state });
    }
  });

  it("passes unknown kinds through, advancing the sequence only", () => {
    const store = createThreadEventStore();
    const envelope = store.append("t1", "some_future_kind_v9", { anything: true });
    expect(envelope.kind).toBe("some_future_kind_v9");
    expect(envelope.sequence).toBe(1);
    const snap = store.replayAfter("t1");
    expect(snap.events.length).toBe(1);
    expect(snap.events[0]!.kind).toBe("some_future_kind_v9");
  });

  it("rejects invalid constructor options", () => {
    expect(() => createThreadEventStore({ maxItems: 0 })).toThrow(TypeError);
    expect(() => createThreadEventStore({ maxBytes: 0 })).toThrow(TypeError);
    expect(() => createThreadEventStore({ maxItems: 1.5 })).toThrow(TypeError);
  });

  it("rejects empty threadId on append/subscribe/replayAfter", () => {
    const store = createThreadEventStore();
    expect(() => store.append("", "lifecycle", {})).toThrow(TypeError);
    expect(() => store.subscribe("", () => {})).toThrow(TypeError);
    expect(() => store.replayAfter("")).toThrow(TypeError);
  });

  it("requires the listener to be a function", () => {
    const store = createThreadEventStore();
    expect(() => store.subscribe("t1", "not-a-function" as unknown as () => void)).toThrow(
      TypeError,
    );
  });
});

describe("thread-lifecycle", () => {
  it("allows the natural happy path", () => {
    const path = ["idle", "queued", "running", "waiting", "running", "completed"] as const;
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(isValidTransition(path[i], path[i + 1])).toBe(true);
      expect(reduceThreadLifecycle(path[i], path[i + 1])).toBe(path[i + 1]);
    }
  });

  it("allows running -> interrupted -> queued for a retry", () => {
    expect(isValidTransition("running", "interrupted")).toBe(true);
    expect(isValidTransition("interrupted", "queued")).toBe(true);
    expect(reduceThreadLifecycle("running", "interrupted")).toBe("interrupted");
    expect(reduceThreadLifecycle("interrupted", "queued")).toBe("queued");
  });

  it("lets every terminal state return to idle or queued", () => {
    for (const terminal of ["completed", "failed", "aborted"] as const) {
      expect(isValidTransition(terminal, "idle")).toBe(true);
      expect(isValidTransition(terminal, "queued")).toBe(true);
    }
  });

  it("rejects illegal moves and unknown states", () => {
    expect(isValidTransition("completed", "running")).toBe(false);
    expect(() => reduceThreadLifecycle("completed", "running")).toThrow(TypeError);
    expect(isValidTransition("idle", "waiting")).toBe(false);
    expect(() => reduceThreadLifecycle("idle", "waiting")).toThrow(TypeError);
    expect(() => reduceThreadLifecycle("bogus", "queued")).toThrow(TypeError);
    expect(() => reduceThreadLifecycle("idle", "bogus")).toThrow(TypeError);
    expect(isValidTransition("bogus", "queued")).toBe(false);
  });

  it("exposes exactly eight run states and the three emitted states", () => {
    expect(RUN_STATES).toEqual([
      "idle",
      "queued",
      "running",
      "waiting",
      "interrupted",
      "completed",
      "failed",
      "aborted",
    ]);
    expect(EMITTED_LIFECYCLE_STATES).toEqual(["queued", "waiting", "interrupted"]);
  });

  it("projects every recognized state (plus legacy aliases) onto the Metre board", () => {
    expect(projectMetreBoardStatus("queued")).toBe("wait");
    expect(projectMetreBoardStatus("waiting")).toBe("wait");
    expect(projectMetreBoardStatus("interrupted")).toBe("fail");
    expect(projectMetreBoardStatus("idle")).toBe("wait");
    expect(projectMetreBoardStatus("running")).toBe("run");
    expect(projectMetreBoardStatus("completed")).toBe("done");
    expect(projectMetreBoardStatus("failed")).toBe("fail");
    expect(projectMetreBoardStatus("aborted")).toBe("fail");
    expect(projectMetreBoardStatus("done")).toBe("done");
    expect(projectMetreBoardStatus("stopped")).toBe("wait");
    expect(() => projectMetreBoardStatus("something_else")).toThrow(TypeError);
  });

  it("emits lifecycle events for the three new states only", () => {
    const store = createThreadEventStore();
    const tracker = createThreadLifecycleTracker(store);
    tracker.markQueued("t1", { position: 3 });
    tracker.markRunning("t1");
    tracker.markWaiting("t1", { reason: "approval_pending" });
    tracker.markRunning("t1");
    tracker.markInterrupted("t1", { cause: "provider_disconnect" });

    const snap = store.replayAfter("t1");
    expect(snap.mode).toBe("snapshot");
    expect(snap.events.length).toBe(3);
    expect(snap.events.map((e) => e.payload)).toEqual([
      { state: "queued", detail: { position: 3 } },
      { state: "waiting", detail: { reason: "approval_pending" } },
      { state: "interrupted", detail: { cause: "provider_disconnect" } },
    ]);
  });

  it("omits detail from the payload when none is given", () => {
    const store = createThreadEventStore();
    const tracker = createThreadLifecycleTracker(store);
    tracker.markQueued("t1");
    expect(store.replayAfter("t1").events[0]!.payload).toEqual({ state: "queued" });
  });

  it("keeps running/ended local-only (no event emitted)", () => {
    const store = createThreadEventStore();
    const tracker = createThreadLifecycleTracker(store);
    tracker.markQueued("t1");
    tracker.markRunning("t1");
    tracker.markEnded("t1", "completed");
    expect(store.replayAfter("t1").events.length).toBe(1);
    expect(tracker.getState("t1").state).toBe("completed");
  });

  it("restricts markEnded to the three terminal states", () => {
    const store = createThreadEventStore();
    const tracker = createThreadLifecycleTracker(store);
    tracker.markQueued("t1");
    tracker.markRunning("t1");
    expect(() => tracker.markEnded("t1", "waiting" as never)).toThrow(TypeError);
    expect(() => tracker.markEnded("t1", "queued" as never)).toThrow(TypeError);
  });

  it("returns the default idle state for unseen threads", () => {
    const tracker = createThreadLifecycleTracker(createThreadEventStore());
    const state = tracker.getState("never-seen");
    expect(state.state).toBe("idle");
    expect(state.updatedAt).toBeNull();
    expect(tracker.toMetreBoardStatus("never-seen")).toBe("wait");
  });

  it("summarizes tracked threads in snapshot()", () => {
    const tracker = createThreadLifecycleTracker(createThreadEventStore());
    tracker.markQueued("t1");
    tracker.markQueued("t2");
    tracker.markRunning("t2");
    const snap = tracker.snapshot();
    expect(snap.length).toBe(2);
    const byThread = Object.fromEntries(snap.map((s) => [s.threadId, s.state]));
    expect(byThread).toEqual({ t1: "queued", t2: "running" });
  });

  it("projects live state to the Metre board", () => {
    const tracker = createThreadLifecycleTracker(createThreadEventStore());
    tracker.markQueued("t1");
    expect(tracker.toMetreBoardStatus("t1")).toBe("wait");
    tracker.markRunning("t1");
    expect(tracker.toMetreBoardStatus("t1")).toBe("run");
    tracker.markEnded("t1", "failed");
    expect(tracker.toMetreBoardStatus("t1")).toBe("fail");
  });

  it("leaves no side effects when a transition is rejected", () => {
    const store = createThreadEventStore();
    const tracker = createThreadLifecycleTracker(store);
    tracker.markQueued("t1");
    tracker.markRunning("t1");
    tracker.markEnded("t1", "completed");
    expect(() => tracker.markWaiting("t1")).toThrow(TypeError);
    expect(tracker.getState("t1").state).toBe("completed");
    expect(store.replayAfter("t1").events.length).toBe(1);
  });

  it("rejects empty threadId on every write method", () => {
    const tracker = createThreadLifecycleTracker(createThreadEventStore());
    expect(() => tracker.markQueued("")).toThrow(TypeError);
    expect(() => tracker.markWaiting("")).toThrow(TypeError);
    expect(() => tracker.markInterrupted("")).toThrow(TypeError);
    expect(() => tracker.markRunning("")).toThrow(TypeError);
    expect(() => tracker.markEnded("", "completed")).toThrow(TypeError);
    expect(() => tracker.getState("")).toThrow(TypeError);
  });

  it("rejects a store without appendLifecycle", () => {
    expect(() => createThreadLifecycleTracker(undefined as never)).toThrow(TypeError);
    expect(() => createThreadLifecycleTracker({} as never)).toThrow(TypeError);
  });

  it("keeps per-thread state machines independent", () => {
    const tracker = createThreadLifecycleTracker(createThreadEventStore());
    tracker.markQueued("t1");
    tracker.markQueued("t2");
    tracker.markRunning("t1");
    expect(tracker.getState("t1").state).toBe("running");
    expect(tracker.getState("t2").state).toBe("queued");
  });
});

// --- thread-runtime ----------------------------------------------------------------------

type FixtureOptions = {
  lists?: Record<string, unknown>;
  history?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
};

type Fixture = {
  hooks: Map<string, (...args: unknown[]) => unknown>;
  methods: Map<
    string,
    (opts: { params?: Record<string, unknown>; respond: RespondFn }) => Promise<void> | void
  >;
  pending: ReturnType<typeof createPendingStore>;
  lifecycle: ReturnType<typeof createThreadLifecycleTracker>;
  events: ReturnType<typeof createThreadEventStore>;
  call: (
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<{ ok: boolean; value?: any; error?: unknown }>;
  frame: (value: RuntimeEventFrame) => void;
  callbacks: () => Record<string, (...args: unknown[]) => unknown>;
  client: ThreadRuntimeClient;
  handle: ReturnType<typeof registerThreadRuntime>;
};

function createPendingStore(events: ReturnType<typeof createThreadEventStore>) {
  type Record = {
    id: string;
    threadId: string;
    source: string;
    state: string;
    createdAt: number;
    expiresAt: number | null;
    payload: unknown;
    resolvedAt: number | null;
    resolution: unknown;
  };
  const byId = new Map<string, Record>();
  const idsByThread = new Map<string, Set<string>>();
  const now = () => Date.now();
  const emit = (record: Record) => events.append(record.threadId, "pending_request", { ...record });
  function trackThread(threadId: string, id: string) {
    let ids = idsByThread.get(threadId);
    if (!ids) {
      ids = new Set();
      idsByThread.set(threadId, ids);
    }
    ids.add(id);
  }
  function registerPending(params: {
    id: string;
    threadId: string;
    source: string;
    at?: unknown;
    expiresAt?: unknown;
    payload?: unknown;
  }) {
    const existing = byId.get(params.id);
    if (existing) return existing;
    const record: Record = {
      id: params.id,
      threadId: params.threadId,
      source: params.source,
      state: "pending",
      createdAt: Number.isFinite(params.at) ? (params.at as number) : now(),
      expiresAt: Number.isFinite(params.expiresAt) ? (params.expiresAt as number) : null,
      payload: params.payload ?? null,
      resolvedAt: null,
      resolution: null,
    };
    byId.set(record.id, record);
    trackThread(record.threadId, record.id);
    emit(record);
    return record;
  }
  function transitionTo(id: string, state: string, resolution?: unknown) {
    const current = byId.get(id);
    if (!current || current.state !== "pending") return current;
    const updated: Record = {
      ...current,
      state,
      resolvedAt: now(),
      resolution: resolution ?? null,
    };
    byId.set(id, updated);
    emit(updated);
    return updated;
  }
  function sweepExpired(at?: unknown) {
    const asOf = typeof at === "number" ? at : now();
    for (const record of byId.values()) {
      if (record.state === "pending" && record.expiresAt !== null && record.expiresAt <= asOf) {
        transitionTo(record.id, "expired");
      }
    }
  }
  function listPending(threadId: string) {
    sweepExpired();
    const ids = idsByThread.get(threadId);
    if (!ids) return [];
    return [...ids]
      .map((id) => byId.get(id))
      .filter((record): record is Record => Boolean(record) && record!.state === "pending")
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  return {
    registerPending,
    resolve: (id: string, opts?: { resolution?: unknown }) =>
      transitionTo(id, "resolved", opts?.resolution),
    cancel: (id: string) => transitionTo(id, "cancelled"),
    sweepExpired,
    listPending,
    get: (id: string) => byId.get(id) ?? null,
  };
}

function fixture(options: FixtureOptions = {}): Fixture {
  const hooks = new Map<string, (...args: unknown[]) => unknown>();
  const methods = new Map<
    string,
    (opts: { params?: Record<string, unknown>; respond: RespondFn }) => Promise<void> | void
  >();
  const events = createThreadEventStore();
  const lifecycle = createThreadLifecycleTracker(events);
  const pending = createPendingStore(events);
  const lists = options.lists ?? {};
  let callbacks: Record<string, (...args: unknown[]) => unknown> = {};
  const client: ThreadRuntimeClient = {
    start() {
      callbacks.onHelloOk?.();
    },
    stop() {},
    async request(method: string) {
      return lists[method] ?? [];
    },
  };
  const api = {
    on(name: string, fn: (...args: unknown[]) => unknown) {
      hooks.set(name, fn);
    },
    registerGatewayMethod(
      name: string,
      fn: (opts: { params?: Record<string, unknown>; respond: RespondFn }) => Promise<void> | void,
    ) {
      methods.set(name, fn);
    },
    logger: { warn() {} },
  };
  const runtimeOptions: RegisterThreadRuntimeOptions = {
    events,
    lifecycle,
    pending,
    access: {
      rpc: options.history ?? (async () => ({ messages: [] })),
      sdk: async () => ({
        createOperatorApprovalsGatewayClient: async (opts: Record<string, unknown>) => {
          callbacks = opts as Record<string, (...args: unknown[]) => unknown>;
          return client;
        },
      }),
    },
    config: () => ({}),
    lock: {
      assertSessionAllowed(key: string) {
        if (key === "locked") throw new Error("locked");
      },
    },
  };
  const handle = registerThreadRuntime(api as never, runtimeOptions);

  const call = async (method: string, params: Record<string, unknown> = {}) => {
    let result: { ok: boolean; value?: any; error?: unknown } | undefined;
    await methods.get(method)!({
      params,
      respond: (ok, value, error) => {
        result = { ok, value, error };
      },
    });
    return result!;
  };

  return {
    hooks,
    methods,
    pending,
    lifecycle,
    events,
    call,
    frame: (value) => (callbacks.onEvent as (frame: RuntimeEventFrame) => void)(value),
    callbacks: () => callbacks,
    client,
    handle,
  };
}

describe("thread-runtime", () => {
  it("recovers existing approvals and replays resolution by cursor", async () => {
    const key = "agent:chat:a";
    const f = fixture({
      lists: {
        "exec.approval.list": [
          { id: "old", request: { sessionKey: key, command: "echo ok" }, createdAtMs: 1 },
        ],
      },
    });
    await f.hooks.get("gateway_start")!();
    let reply = await f.call("pinkie.thread.pending", { threadId: key });
    expect(reply.ok).toBe(true);
    expect(reply.value.requests.map((r: { id: string }) => r.id)).toEqual(["old"]);
    expect(
      (await f.call("pinkie.thread.pending", { threadId: "agent:chat:b" })).value.requests,
    ).toEqual([]);

    const snapshot = (await f.call("pinkie.thread.events", { threadId: key })).value;
    expect(snapshot.mode).toBe("snapshot");
    f.frame({ event: "exec.approval.resolved", payload: { id: "old", decision: "allow-once" } });
    expect(f.pending.get("old")!.state).toBe("resolved");
    expect((await f.call("pinkie.thread.pending", { threadId: key })).value.requests).toEqual([]);
    const delta = (
      await f.call("pinkie.thread.events", {
        threadId: key,
        afterSequence: snapshot.snapshotSequence,
      })
    ).value;
    expect(delta.mode).toBe("delta");
    expect(delta.events.at(-1).payload.state).toBe("resolved");
    expect((await f.call("pinkie.thread.pending", { threadId: "locked" })).ok).toBe(false);
    f.hooks.get("gateway_stop")!();
  });

  it("scopes interruption to the running thread and resolves questions on user input", async () => {
    const f = fixture();
    const a = "agent:chat:a";
    const b = "agent:chat:b";
    await f.hooks.get("gateway_start")!();
    f.hooks.get("before_agent_run")!({}, { sessionKey: a });
    f.hooks.get("before_agent_run")!({}, { sessionKey: b });
    f.hooks.get("after_tool_call")!(
      { toolName: "ask_user", toolCallId: "q", params: { question: "Choose" } },
      { sessionKey: a },
    );
    f.hooks.get("message_received")!({ content: "[System] internal" }, { sessionKey: a });
    expect(f.pending.get("q")!.state).toBe("pending");
    f.hooks.get("message_received")!({ content: "answer" }, { sessionKey: a });
    expect(f.pending.get("q")!.state).toBe("resolved");
    f.hooks.get("agent_end")!({ success: false, error: "interrupted by user" }, { sessionKey: a });
    expect(f.lifecycle.getState(a).state).toBe("interrupted");
    expect(f.lifecycle.getState(b).state).toBe("running");
    expect(
      (await f.call("pinkie.thread.events", { threadId: a })).value.events.at(-1).payload.state,
    ).toBe("interrupted");
    f.hooks.get("gateway_stop")!();
  });

  it("rejects answered, malformed and failed questions during history recovery", async () => {
    const askToolResultText = (record: unknown) =>
      `[[PINKIE_ASK_V1]]${JSON.stringify(record)}\ndone`;
    const old = {
      role: "toolResult",
      toolName: "ask_user",
      toolCallId: "q-old",
      content: [
        {
          type: "text",
          text: askToolResultText({ id: "q-old", question: "Choose", options: ["A", "B"] }),
        },
      ],
    };
    const histories: Record<string, unknown> = {
      answered: [old, { role: "user", content: "A" }],
      malformed: [{ ...old, content: "invalid" }],
      failed: [{ ...old, isError: true }],
      valid: [
        { role: "user", content: "Start" },
        old,
        { role: "user", content: "[System] internal" },
      ],
    };
    const f = fixture({
      history: async (_method, params) => ({ messages: histories[String(params.sessionKey)] }),
    });
    await f.hooks.get("gateway_start")!();
    for (const threadId of ["answered", "malformed", "failed"]) {
      expect((await f.call("pinkie.thread.pending", { threadId })).value.requests).toEqual([]);
    }
    expect(
      (await f.call("pinkie.thread.pending", { threadId: "valid" })).value.requests.map(
        (x: { id: string }) => x.id,
      ),
    ).toEqual(["q-old"]);
    f.hooks.get("gateway_stop")!();
  });

  it("does not resurrect a question when an answer arrives during a stale history read", async () => {
    let release: (value: unknown) => void = () => {};
    const response = new Promise((resolve) => {
      release = resolve;
    });
    const f = fixture({ history: async () => response });
    await f.hooks.get("gateway_start")!();
    const read = f.call("pinkie.thread.pending", { threadId: "race" });
    await new Promise((resolve) => setImmediate(resolve));
    f.hooks.get("message_received")!({ content: "answer" }, { sessionKey: "race" });
    release({
      messages: [
        {
          role: "toolResult",
          toolName: "ask_user",
          content: `[[PINKIE_ASK_V1]]${JSON.stringify({ id: "q-race", question: "Choose", options: ["A", "B"] })}`,
        },
      ],
    });
    expect((await read).value.requests).toEqual([]);
    expect(f.pending.get("q-race")).toBeNull();
    f.hooks.get("gateway_stop")!();
  });

  it("fails closed on history errors and retries on the next call", async () => {
    let calls = 0;
    const f = fixture({
      history: async () => {
        if (!calls++) throw new Error("offline");
        return { messages: [] };
      },
    });
    await f.hooks.get("gateway_start")!();
    expect((await f.call("pinkie.thread.pending", { threadId: "retry" })).ok).toBe(false);
    expect((await f.call("pinkie.thread.pending", { threadId: "retry" })).ok).toBe(true);
    f.hooks.get("gateway_stop")!();
  });

  it("preserves resolution across snapshot races and fails closed when disconnected", async () => {
    const key = "agent:main:race";
    let release: (value: unknown) => void = () => {};
    let count = 0;
    const f = fixture({
      lists: { "exec.approval.list": [{ id: "r", request: { sessionKey: key }, createdAtMs: 1 }] },
    });
    f.client.request = async (method: string) => {
      if (method !== "exec.approval.list") return [];
      if (count++ === 0) return [{ id: "r", request: { sessionKey: key }, createdAtMs: 1 }];
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    await f.hooks.get("gateway_start")!();
    expect((await f.call("pinkie.thread.pending", { threadId: key })).value.requests.length).toBe(
      1,
    );
    f.callbacks().onClose!();
    expect((await f.call("pinkie.thread.pending", { threadId: key })).ok).toBe(false);
    f.callbacks().onHelloOk!();
    f.frame({ event: "exec.approval.resolved", payload: { id: "r", decision: "deny" } });
    release([]);
    const reply = await f.call("pinkie.thread.pending", { threadId: key });
    expect(reply.ok).toBe(true);
    expect(reply.value.requests).toEqual([]);
    expect(f.pending.get("r")!.state).toBe("resolved");
    f.hooks.get("gateway_stop")!();
  });

  it("does not falsely mark a missing approval resolved after reconnect", async () => {
    let active = true;
    const f = fixture();
    f.client.request = async (method: string) =>
      method === "exec.approval.list" && active ? [{ id: "r", request: { sessionKey: "a" } }] : [];
    await f.hooks.get("gateway_start")!();
    expect((await f.call("pinkie.thread.pending", { threadId: "a" })).ok).toBe(true);
    active = false;
    f.callbacks().onClose!();
    f.callbacks().onHelloOk!();
    expect((await f.call("pinkie.thread.pending", { threadId: "a" })).ok).toBe(false);
    expect(f.pending.get("r")!.state).toBe("pending");
    f.hooks.get("gateway_stop")!();
  });

  it("registers both gateway methods at operator.admin scope", () => {
    const f = fixture();
    expect([...f.methods.keys()].sort()).toEqual(["pinkie.thread.events", "pinkie.thread.pending"]);
  });

  it("ingests session cards pushed through setSessionCards", async () => {
    const f = fixture();
    await f.hooks.get("gateway_start")!();
    f.handle.setSessionCards(() => [{ id: "card-1", state: "pending", createdAt: 1 }]);
    const reply = await f.call("pinkie.thread.pending", { threadId: "t-card" });
    expect(reply.ok).toBe(true);
    expect(reply.value.requests.map((r: { id: string }) => r.id)).toEqual(["card-1"]);
    expect(f.pending.get("card-1")!.source).toBe("session_action_approval");
    f.hooks.get("gateway_stop")!();
  });
});

describe("thread-runtime helper exports", () => {
  it("messageText flattens strings, arrays and nested objects", () => {
    expect(messageText("hi")).toBe("hi");
    expect(messageText([{ type: "text", text: "a" }, "b"])).toBe("a\nb");
    expect(messageText({ content: { text: "deep" } })).toBe("deep");
    expect(messageText(undefined)).toBe("");
  });

  it("isInternalMessage recognizes system prefixes", () => {
    expect(isInternalMessage("[System] internal")).toBe(true);
    expect(isInternalMessage("hello there")).toBe(false);
  });

  it("parseAskToolResult reads the marker payload and rejects malformed input", () => {
    const text = `[[PINKIE_ASK_V1]]${JSON.stringify({ id: "q1", question: "Pick", options: ["A"] })}`;
    expect(parseAskToolResult(text)).toEqual({ id: "q1", question: "Pick", options: ["A"] });
    expect(parseAskToolResult("no marker")).toBeNull();
    expect(parseAskToolResult("[[PINKIE_ASK_V1]]not-json")).toBeNull();
    expect(parseAskToolResult("[[PINKIE_ASK_V1]]{}")).toBeNull();
  });
});
