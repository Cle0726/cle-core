import { describe, expect, it } from "vitest";
import {
  SOURCES,
  createPendingRequest,
  createPendingRequestStore,
  type PendingRequestRecord,
  type ThreadEventEnvelopeLike,
  type ThreadEventStoreLike,
} from "./pending-requests.js";

// Pure-logic tests for the unified pending-requests state machine: all three
// sources, pre-existing approvals retrievable after the UI opens (the S6
// reproduction), resolved/expired/cancelled transitions, idempotent duplicate
// registration, rejected illegal transitions, and replay integration with a
// thread-event store. No network, no files, no user-data directory, no real
// gateway; all state lives in in-memory maps.

type FakeEnvelope = ThreadEventEnvelopeLike & { payload: unknown };

type FakeReplay = {
  mode: "snapshot" | "delta";
  events: FakeEnvelope[];
  synchronized: boolean;
  snapshotSequence?: number;
};

/**
 * Minimal in-memory stand-in for the thread-event store: a global sequence plus
 * per-thread retention, snapshot (no cursor) and delta (cursor) replay, and a
 * lastSequence stat. This keeps the module's duck-typed contract honest without
 * importing the thread-events module.
 */
function createFakeThreadEventStore() {
  let sequence = 0;
  const eventsByThread = new Map<string, FakeEnvelope[]>();

  function eventsFor(threadId: string): FakeEnvelope[] {
    let events = eventsByThread.get(threadId);
    if (!events) {
      events = [];
      eventsByThread.set(threadId, events);
    }
    return events;
  }

  function append(threadId: string, kind: string, payload: unknown): FakeEnvelope {
    sequence += 1;
    const envelope: FakeEnvelope = {
      id: `evt-${sequence}`,
      sequence,
      threadId,
      kind,
      at: Date.now(),
      payload,
    };
    eventsFor(threadId).push(envelope);
    return envelope;
  }

  function replayAfter(threadId: string, afterSequence?: number): FakeReplay {
    const events = eventsFor(threadId).slice();
    if (afterSequence === undefined || afterSequence === null) {
      return { mode: "snapshot", snapshotSequence: sequence, events, synchronized: true };
    }
    return {
      mode: "delta",
      events: events.filter((event) => event.sequence > afterSequence),
      synchronized: true,
    };
  }

  function stats(threadId: string) {
    const events = eventsFor(threadId);
    const last = events.length > 0 ? events[events.length - 1].sequence : 0;
    return { lastSequence: last };
  }

  const store: ThreadEventStoreLike & {
    replayAfter: typeof replayAfter;
    stats: typeof stats;
  } = { append, replayAfter, stats };
  return store;
}

describe("pending-requests", () => {
  it("creates a complete, frozen record for every source", () => {
    for (const source of SOURCES) {
      const record = createPendingRequest({
        id: `${source}-1`,
        threadId: "agent:main:t1",
        source,
        at: 1000,
        payload: { x: 1 },
      });
      expect(record.id).toBe(`${source}-1`);
      expect(record.threadId).toBe("agent:main:t1");
      expect(record.source).toBe(source);
      expect(record.state).toBe("pending");
      expect(record.createdAt).toBe(1000);
      expect(record.expiresAt).toBeNull();
      expect(record.payload).toEqual({ x: 1 });
      expect(record.resolvedAt).toBeNull();
      expect(record.resolution).toBeNull();
      expect(() => {
        (record as { state: string }).state = "resolved";
      }).toThrow(/Cannot assign/);
    }
    expect(SOURCES).toEqual(["exec_approval", "session_action_approval", "user_question"]);
  });

  it("rejects an invalid source and empty id/threadId", () => {
    expect(() => createPendingRequest({ id: "a", threadId: "t", source: "bogus" })).toThrow(
      TypeError,
    );
    expect(() => createPendingRequest({ id: "", threadId: "t", source: "user_question" })).toThrow(
      TypeError,
    );
    expect(() => createPendingRequest({ id: "a", threadId: "", source: "user_question" })).toThrow(
      TypeError,
    );
    expect(() =>
      createPendingRequest({
        id: "a",
        threadId: "t",
        source: "user_question",
        expiresAt: "soon" as unknown as number,
      }),
    ).toThrow(TypeError);
  });

  it("registers all three sources and exposes them in the pending snapshot", () => {
    const store = createPendingRequestStore({ now: () => 5000 });
    const approvalA = store.registerPending({
      id: "approval-1",
      threadId: "agent:main:t1",
      source: "exec_approval",
      payload: { command: "ls" },
    });
    const approvalB = store.registerPending({
      id: "approval-2",
      threadId: "agent:main:t1",
      source: "session_action_approval",
      payload: { action: "write" },
    });
    const question = store.registerPending({
      id: "question-1",
      threadId: "agent:main:t1",
      source: "user_question",
      payload: { prompt: "proceed?" },
    });
    expect(approvalA.state).toBe("pending");
    expect(approvalB.state).toBe("pending");
    expect(question.state).toBe("pending");
    const snapshot = store.listPending("agent:main:t1");
    expect(snapshot.map((r) => r.id)).toEqual(["approval-1", "approval-2", "question-1"]);
    expect(store.listPending("agent:main:other")).toHaveLength(0);
  });

  it("S6: an approval already pending before the UI opened is still retrievable", () => {
    const store = createPendingRequestStore({ now: () => 9000 });
    // Simulate an approval that has been waiting 5s before the UI opened.
    store.registerPending({
      id: "preexisting-approval",
      threadId: "agent:main:t1",
      source: "exec_approval",
      at: 4000,
      payload: { command: "rm -rf tmp" },
    });
    // The UI opens and asks for a snapshot with no cursor.
    const snapshot = store.listPending("agent:main:t1", 9000);
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0].id).toBe("preexisting-approval");
    expect(snapshot[0].createdAt).toBe(4000);
    expect(snapshot[0].state).toBe("pending");
  });

  it("resolves/cancels, and transitioned records leave the pending snapshot", () => {
    const store = createPendingRequestStore({ now: () => 1000 });
    store.registerPending({ id: "a", threadId: "t1", source: "exec_approval" });
    store.registerPending({ id: "b", threadId: "t1", source: "user_question" });
    const resolved = store.resolve("a", { resolution: "approved", at: 1500 });
    expect(resolved.state).toBe("resolved");
    expect(resolved.resolvedAt).toBe(1500);
    expect(resolved.resolution).toBe("approved");
    const cancelled = store.cancel("b", { at: 1600 });
    expect(cancelled.state).toBe("cancelled");
    expect(cancelled.resolvedAt).toBe(1600);
    expect(cancelled.resolution).toBeNull();
    expect(store.listPending("t1", 2000)).toEqual([]);
    expect(store.get("a")?.state).toBe("resolved");
    expect(store.get("b")?.state).toBe("cancelled");
  });

  it("sweeps expired requests, leaves not-yet-due and deadline-less ones alone", () => {
    const store = createPendingRequestStore({ now: () => 0 });
    store.registerPending({
      id: "expiring",
      threadId: "t1",
      source: "user_question",
      at: 0,
      expiresAt: 1000,
    });
    store.registerPending({
      id: "not-yet",
      threadId: "t1",
      source: "user_question",
      at: 0,
      expiresAt: 5000,
    });
    store.registerPending({ id: "no-deadline", threadId: "t1", source: "user_question", at: 0 });
    const expired = store.sweepExpired(2000);
    expect(expired.map((r) => r.id)).toEqual(["expiring"]);
    expect(store.get("expiring")?.state).toBe("expired");
    expect(store.get("expiring")?.resolvedAt).toBe(2000);
    expect(store.get("not-yet")?.state).toBe("pending");
    expect(store.get("no-deadline")?.state).toBe("pending");
    // Expired items never appear in the snapshot (listPending sweeps first).
    expect(store.listPending("t1", 2000).map((r) => r.id)).toEqual(["not-yet", "no-deadline"]);
    // A second sweep does not re-expire already-expired records.
    expect(store.sweepExpired(3000)).toEqual([]);
  });

  it("treats duplicate registration as idempotent, and rejects conflicting details", () => {
    const store = createPendingRequestStore({ now: () => 1000 });
    const first = store.registerPending({
      id: "dup",
      threadId: "t1",
      source: "exec_approval",
      payload: { n: 1 },
    });
    const second = store.registerPending({
      id: "dup",
      threadId: "t1",
      source: "exec_approval",
      payload: { n: 2 },
    });
    expect(second).toBe(first);
    expect(second.payload).toEqual({ n: 1 });
    expect(() =>
      store.registerPending({ id: "dup", threadId: "t2", source: "exec_approval" }),
    ).toThrow(RangeError);
    expect(() =>
      store.registerPending({ id: "dup", threadId: "t1", source: "user_question" }),
    ).toThrow(RangeError);
  });

  it("rejects illegal transitions: terminal records cannot move, missing ids error", () => {
    const store = createPendingRequestStore({ now: () => 1000 });
    store.registerPending({ id: "r", threadId: "t1", source: "exec_approval" });
    store.resolve("r");
    expect(() => store.resolve("r")).toThrow(RangeError);
    expect(() => store.cancel("r")).toThrow(RangeError);

    store.registerPending({ id: "c", threadId: "t1", source: "exec_approval" });
    store.cancel("c");
    expect(() => store.resolve("c")).toThrow(RangeError);
    expect(() => store.cancel("c")).toThrow(RangeError);

    store.registerPending({ id: "e", threadId: "t1", source: "exec_approval", expiresAt: 500 });
    store.sweepExpired(600);
    expect(() => store.resolve("e")).toThrow(RangeError);
    expect(() => store.cancel("e")).toThrow(RangeError);

    expect(() => store.resolve("missing")).toThrow(RangeError);
    expect(() => store.cancel("missing")).toThrow(RangeError);
  });

  it("emits a pending_request per registration/transition, replayable by a late client", () => {
    const threadEventStore = createFakeThreadEventStore();
    const store = createPendingRequestStore({ threadEventStore, now: () => 10_000 });

    // Simulate "already pending before open": registered earlier than now.
    store.registerPending({
      id: "early-approval",
      threadId: "agent:main:t1",
      source: "exec_approval",
      at: 1000,
      payload: { command: "echo hi" },
    });
    store.registerPending({
      id: "early-question",
      threadId: "agent:main:t1",
      source: "user_question",
      at: 2000,
      payload: { prompt: "ok?" },
    });

    // A new UI client subscribing with no cursor receives a snapshot that already
    // contains both waiting requests.
    const snapshot = threadEventStore.replayAfter("agent:main:t1");
    expect(snapshot.mode).toBe("snapshot");
    expect(snapshot.synchronized).toBe(true);
    const kinds = snapshot.events.map((e) => e.kind);
    expect(kinds.every((k) => k === "pending_request")).toBe(true);
    const ids = snapshot.events.map((e) => (e.payload as PendingRequestRecord).id);
    expect(ids).toEqual(["early-approval", "early-question"]);
    expect(
      snapshot.events.every((e) => (e.payload as PendingRequestRecord).state === "pending"),
    ).toBe(true);

    // A client that consumed the snapshot follows deltas from its last sequence.
    const afterSnapshot = snapshot.snapshotSequence;
    const resolved = store.resolve("early-approval", { resolution: "approved", at: 11_000 });
    expect(resolved.state).toBe("resolved");
    const delta = threadEventStore.replayAfter("agent:main:t1", afterSnapshot);
    expect(delta.mode).toBe("delta");
    expect(delta.events).toHaveLength(1);
    expect((delta.events[0].payload as PendingRequestRecord).id).toBe("early-approval");
    expect((delta.events[0].payload as PendingRequestRecord).state).toBe("resolved");
    expect((delta.events[0].payload as PendingRequestRecord).resolution).toBe("approved");

    // Duplicate registration emits no event: replay gains nothing.
    const beforeStats = threadEventStore.stats("agent:main:t1");
    store.registerPending({
      id: "early-question",
      threadId: "agent:main:t1",
      source: "user_question",
      at: 2000,
      payload: { prompt: "ok?" },
    });
    const afterStats = threadEventStore.stats("agent:main:t1");
    expect(afterStats.lastSequence).toBe(beforeStats.lastSequence);
  });

  it("works standalone without a thread-event store (optional dependency)", () => {
    const store = createPendingRequestStore();
    const record = store.registerPending({ id: "solo", threadId: "t1", source: "exec_approval" });
    expect(record.state).toBe("pending");
    const resolved = store.resolve("solo");
    expect(resolved.state).toBe("resolved");
    expect(typeof resolved.resolvedAt).toBe("number");
  });
});
