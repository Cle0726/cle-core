import { describe, expect, it } from "vitest";
import { createContinuationWakeTracker } from "./continuation-wake.js";
import type { ThreadEventEnvelopeLike, ThreadEventStoreLike } from "./pending-requests.js";

// Pure-logic tests for the continuation-wake tracker: whether background work
// wakes the parent in active vs idle scenarios, that a wake fires only once,
// concurrent jobs on one thread, the unconditional cancellation event, and
// rejection of invalid input (empty threadId/jobId, double completion, unknown
// jobId). All state lives in in-memory maps; events are verified through a real
// in-memory event store (no mocked append). No network, no user-data directory,
// no real gateway.

type FakeEnvelope = ThreadEventEnvelopeLike & { payload: unknown };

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

  function replayAfter(threadId: string, afterSequence?: number) {
    const events = eventsFor(threadId).slice();
    if (afterSequence === undefined || afterSequence === null) {
      return { mode: "snapshot" as const, snapshotSequence: sequence, events, synchronized: true };
    }
    return {
      mode: "delta" as const,
      events: events.filter((event) => event.sequence > afterSequence),
      synchronized: true,
    };
  }

  const store: ThreadEventStoreLike & { replayAfter: typeof replayAfter } = { append, replayAfter };
  return store;
}

function makeTracker() {
  const store = createFakeThreadEventStore();
  const tracker = createContinuationWakeTracker(store);
  return { store, tracker };
}

describe("continuation-wake", () => {
  // --- constructor input validation ----------------------------------------

  it("rejects a store without an append method", () => {
    expect(() => createContinuationWakeTracker({} as unknown as ThreadEventStoreLike)).toThrow(
      TypeError,
    );
    expect(() => createContinuationWakeTracker(null as unknown as ThreadEventStoreLike)).toThrow(
      TypeError,
    );
    expect(() =>
      createContinuationWakeTracker(undefined as unknown as ThreadEventStoreLike),
    ).toThrow(TypeError);
  });

  // --- registerBackgroundWork ---------------------------------------------

  it("registerBackgroundWork returns a record with jobId/detail/startedAt", () => {
    const { tracker } = makeTracker();
    const record = tracker.registerBackgroundWork("thread-1", "job-1", { command: "npm test" });
    expect(record.jobId).toBe("job-1");
    expect(record.detail).toEqual({ command: "npm test" });
    expect(typeof record.startedAt).toBe("number");
  });

  it("rejects empty threadId/jobId on register", () => {
    const { tracker } = makeTracker();
    expect(() => tracker.registerBackgroundWork("", "job-1")).toThrow(TypeError);
    expect(() => tracker.registerBackgroundWork("thread-1", "")).toThrow(TypeError);
    expect(() => tracker.registerBackgroundWork(null as unknown as string, "job-1")).toThrow(
      TypeError,
    );
  });

  it("rejects re-registering the same jobId on the same thread (no silent overwrite)", () => {
    const { tracker } = makeTracker();
    tracker.registerBackgroundWork("thread-1", "job-1");
    expect(() => tracker.registerBackgroundWork("thread-1", "job-1")).toThrow(TypeError);
  });

  it("allows the same jobId on different threads independently", () => {
    const { tracker } = makeTracker();
    tracker.registerBackgroundWork("thread-1", "job-1");
    expect(() => tracker.registerBackgroundWork("thread-2", "job-1")).not.toThrow();
  });

  // --- markBackgroundWorkDone: parent active vs released idle -------------

  it("scenario 1: completing while the parent is still active does not wake", () => {
    const { store, tracker } = makeTracker();
    tracker.markThreadActive("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1", { command: "build" });
    const { record, woke, envelope } = tracker.markBackgroundWorkDone("thread-1", "job-1", {
      exitCode: 0,
    });
    expect(woke).toBe(false);
    expect(envelope).toBeNull();
    expect(record.jobId).toBe("job-1");
    expect(record.detail).toEqual({ exitCode: 0 });
    expect(typeof record.endedAt).toBe("number");
    // No event was written to the thread stream.
    const replay = store.replayAfter("thread-1", undefined);
    expect(replay.events).toHaveLength(0);
  });

  it("scenario 2: completing after the parent was released idle must wake", () => {
    const { store, tracker } = makeTracker();
    tracker.markThreadActive("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1", { command: "build" });
    tracker.markThreadIdle("thread-1"); // parent released as idle
    const { record, woke, envelope } = tracker.markBackgroundWorkDone("thread-1", "job-1", {
      exitCode: 0,
    });
    expect(woke).toBe(true);
    expect(envelope).not.toBeNull();
    expect(envelope?.kind).toBe("continuation_wake");
    expect(envelope?.threadId).toBe("thread-1");
    expect((envelope?.payload as { detail: unknown }).detail).toEqual({ exitCode: 0 });
    expect((envelope?.payload as { jobId: string }).jobId).toBe("job-1");
    expect(record.jobId).toBe("job-1");

    // The event really landed in the thread-event stream and is replayable.
    const replay = store.replayAfter("thread-1", undefined);
    expect(replay.mode).toBe("snapshot");
    expect(replay.events).toHaveLength(1);
    expect(replay.events[0].kind).toBe("continuation_wake");
  });

  it("scenario 3: a never-marked thread defaults to idle, so completion wakes", () => {
    const { tracker } = makeTracker();
    tracker.registerBackgroundWork("thread-1", "job-1");
    const { woke, envelope } = tracker.markBackgroundWorkDone("thread-1", "job-1");
    expect(woke).toBe(true);
    expect(envelope).not.toBeNull();
  });

  it("wakes only once: double completion is rejected, not re-woken", () => {
    const { tracker } = makeTracker();
    tracker.markThreadIdle("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1");
    tracker.markBackgroundWorkDone("thread-1", "job-1");
    expect(() => tracker.markBackgroundWorkDone("thread-1", "job-1")).toThrow(TypeError);
  });

  it("rejects completing an unregistered/unknown jobId", () => {
    const { tracker } = makeTracker();
    expect(() => tracker.markBackgroundWorkDone("thread-1", "does-not-exist")).toThrow(TypeError);
  });

  it("rejects empty threadId/jobId on markBackgroundWorkDone", () => {
    const { tracker } = makeTracker();
    tracker.registerBackgroundWork("thread-1", "job-1");
    expect(() => tracker.markBackgroundWorkDone("", "job-1")).toThrow(TypeError);
    expect(() => tracker.markBackgroundWorkDone("thread-1", "")).toThrow(TypeError);
  });

  // --- concurrent background jobs on one thread ---------------------------

  it("tracks concurrent jobs on one thread independently", () => {
    const { tracker } = makeTracker();
    tracker.markThreadIdle("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-a");
    tracker.registerBackgroundWork("thread-1", "job-b");
    tracker.registerBackgroundWork("thread-1", "job-c");

    expect(tracker.getPendingWork("thread-1").map((j) => j.jobId)).toEqual([
      "job-a",
      "job-b",
      "job-c",
    ]);

    const doneA = tracker.markBackgroundWorkDone("thread-1", "job-a");
    expect(doneA.woke).toBe(true);
    expect(tracker.getPendingWork("thread-1").map((j) => j.jobId)).toEqual(["job-b", "job-c"]);

    // job-a was removed on completion; completing it again is an unknown job.
    expect(() => tracker.markBackgroundWorkDone("thread-1", "job-a")).toThrow(TypeError);

    const doneB = tracker.markBackgroundWorkDone("thread-1", "job-b");
    expect(doneB.woke).toBe(true);
    expect(tracker.getPendingWork("thread-1").map((j) => j.jobId)).toEqual(["job-c"]);
  });

  it("getPendingWork returns an empty array for an unknown thread", () => {
    const { tracker } = makeTracker();
    expect(tracker.getPendingWork("never-seen")).toEqual([]);
  });

  it("rejects an empty threadId on getPendingWork", () => {
    const { tracker } = makeTracker();
    expect(() => tracker.getPendingWork("")).toThrow(TypeError);
  });

  // --- cancelBackgroundWork: unconditional event --------------------------

  it("cancelling emits continuation_cancelled even when the parent is active", () => {
    const { store, tracker } = makeTracker();
    tracker.markThreadActive("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1", { command: "long-running" });
    const { record, envelope } = tracker.cancelBackgroundWork("thread-1", "job-1", {
      reason: "killed",
    });
    expect(envelope).toBeTruthy();
    expect(envelope.kind).toBe("continuation_cancelled");
    expect((envelope.payload as { detail: unknown }).detail).toEqual({ reason: "killed" });
    expect(record.jobId).toBe("job-1");

    const replay = store.replayAfter("thread-1", undefined);
    expect(replay.events).toHaveLength(1);
    expect(replay.events[0].kind).toBe("continuation_cancelled");
  });

  it("cancelling also emits continuation_cancelled when the parent is idle", () => {
    const { tracker } = makeTracker();
    tracker.markThreadIdle("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1");
    const { envelope } = tracker.cancelBackgroundWork("thread-1", "job-1");
    expect(envelope).toBeTruthy();
    expect(envelope.kind).toBe("continuation_cancelled");
  });

  it("rejects cancelling an unregistered/unknown jobId", () => {
    const { tracker } = makeTracker();
    expect(() => tracker.cancelBackgroundWork("thread-1", "does-not-exist")).toThrow(TypeError);
  });

  it("rejects cancelling an already-completed job (record was removed)", () => {
    const { tracker } = makeTracker();
    tracker.registerBackgroundWork("thread-1", "job-1");
    tracker.markBackgroundWorkDone("thread-1", "job-1");
    expect(() => tracker.cancelBackgroundWork("thread-1", "job-1")).toThrow(TypeError);
  });

  it("rejects empty threadId/jobId on cancelBackgroundWork", () => {
    const { tracker } = makeTracker();
    tracker.registerBackgroundWork("thread-1", "job-1");
    expect(() => tracker.cancelBackgroundWork("", "job-1")).toThrow(TypeError);
    expect(() => tracker.cancelBackgroundWork("thread-1", "")).toThrow(TypeError);
  });

  // --- markThreadActive / markThreadIdle validation -----------------------

  it("rejects empty threadId on markThreadActive/markThreadIdle", () => {
    const { tracker } = makeTracker();
    expect(() => tracker.markThreadActive("")).toThrow(TypeError);
    expect(() => tracker.markThreadIdle("")).toThrow(TypeError);
  });

  it("toggling active then idle flips the wake behavior", () => {
    const { tracker } = makeTracker();
    tracker.markThreadActive("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1");
    expect(tracker.markBackgroundWorkDone("thread-1", "job-1").woke).toBe(false);

    tracker.markThreadIdle("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-2");
    expect(tracker.markBackgroundWorkDone("thread-1", "job-2").woke).toBe(true);
  });

  // --- snapshot -----------------------------------------------------------

  it("snapshot summarizes each thread's active flag and pending jobs", () => {
    const { tracker } = makeTracker();
    tracker.markThreadActive("thread-1");
    tracker.registerBackgroundWork("thread-1", "job-1");
    tracker.markThreadIdle("thread-2");
    tracker.registerBackgroundWork("thread-2", "job-2");
    tracker.registerBackgroundWork("thread-2", "job-3");

    const snap = tracker.snapshot();
    const byThread = Object.fromEntries(snap.map((entry) => [entry.threadId, entry]));

    expect(byThread["thread-1"].active).toBe(true);
    expect(byThread["thread-1"].pending.map((j) => j.jobId)).toEqual(["job-1"]);

    expect(byThread["thread-2"].active).toBe(false);
    expect(byThread["thread-2"].pending.map((j) => j.jobId)).toEqual(["job-2", "job-3"]);
  });

  it("snapshot omits never-seen threads (no empty filler records)", () => {
    const { tracker } = makeTracker();
    tracker.markThreadActive("thread-1");
    const snap = tracker.snapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0].threadId).toBe("thread-1");
  });
});
