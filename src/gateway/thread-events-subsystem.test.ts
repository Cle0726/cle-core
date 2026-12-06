import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createThreadEventsSubsystem,
  getDefaultThreadEventsSubsystem,
  resetDefaultThreadEventsSubsystemForTests,
} from "./thread-events-subsystem.js";

type Subsystem = ReturnType<typeof createThreadEventsSubsystem>;
type ThreadListener = Parameters<Subsystem["subscribe"]>[0];

const projectionMock = vi.hoisted(() => ({
  watchThread: vi.fn(),
  createChildRequestProjection: vi.fn(),
}));

vi.mock("./child-requests.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  type WrappedProjection = {
    watchThread: (threadId: string) => () => void;
    [key: string]: unknown;
  };
  const createProjection = actual.createChildRequestProjection as (
    params: unknown,
  ) => WrappedProjection;
  return {
    ...actual,
    createChildRequestProjection: (params: unknown) => {
      const projection = createProjection(params);
      projectionMock.createChildRequestProjection(params);
      return {
        ...projection,
        watchThread: (threadId: string) => {
          projectionMock.watchThread(threadId);
          return projection.watchThread(threadId);
        },
      };
    },
  };
});

const runtimeMock = vi.hoisted(() => ({ registerThreadRuntime: vi.fn() }));

vi.mock("./thread-runtime.js", () => ({
  registerThreadRuntime: runtimeMock.registerThreadRuntime,
}));

type EnvelopeLike = {
  readonly id?: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly at: number;
  readonly payload: unknown;
  readonly commandId?: string;
};

type RuntimeOptions = Parameters<Subsystem["createRuntime"]>[1];
type RuntimeApi = Parameters<Subsystem["createRuntime"]>[0];

const NOW = 1_000;
const runtimeHandle = Symbol("runtime-handle") as unknown as ReturnType<Subsystem["createRuntime"]>;

function isEnvelopeLike(value: unknown): value is EnvelopeLike {
  return Boolean(value && typeof value === "object" && "sequence" in value && "kind" in value);
}

function envelopeOf(value: unknown): EnvelopeLike {
  if (!isEnvelopeLike(value)) {
    throw new TypeError("expected a thread event envelope");
  }
  return value;
}

function replayEnvelopes(result: unknown): EnvelopeLike[] {
  if (!result || typeof result !== "object") {
    return [];
  }
  const record = result as Record<string, unknown>;
  const arrays = Object.values(record).filter((value): value is unknown[] => Array.isArray(value));
  const preferred = arrays.find((rows) => rows.some(isEnvelopeLike));
  return (preferred ?? arrays[0] ?? []).filter(isEnvelopeLike);
}

function payloadText(envelope: EnvelopeLike): string {
  return JSON.stringify(envelope.payload) ?? "";
}

function createSubsystem(
  options: Parameters<typeof createThreadEventsSubsystem>[0] = {},
): Subsystem {
  return createThreadEventsSubsystem(options);
}

function addPending(subsystem: Subsystem, id: string, threadId: string, at: number = NOW): void {
  subsystem.pending.registerPending({ id, threadId, source: "exec_approval", at });
}

function registerThreeLevelTree(subsystem: Subsystem): void {
  subsystem.registerThread({ threadId: "parent" });
  subsystem.registerThread({
    threadId: "child",
    parentThreadId: "parent",
    title: "Child",
  });
  subsystem.registerThread({
    threadId: "grandchild",
    parentThreadId: "child",
    title: "Grandchild",
  });
}

beforeEach(() => {
  runtimeMock.registerThreadRuntime.mockReset();
  runtimeMock.registerThreadRuntime.mockReturnValue(runtimeHandle);
  projectionMock.watchThread.mockClear();
  projectionMock.createChildRequestProjection.mockClear();
  resetDefaultThreadEventsSubsystemForTests();
});

describe("thread registration and validation", () => {
  it("registerThread normalizes metadata and returns the registration row", () => {
    const subsystem = createSubsystem();
    const row = subsystem.registerThread({
      threadId: "t1",
      parentThreadId: "p1",
      title: 7 as unknown as string,
    });

    expect(row).toEqual({ threadId: "t1", parentThreadId: "p1", title: "7" });
    expect(subsystem.listThreads()).toEqual([row]);
  });

  it("listThreads returns shallow copies that cannot mutate the registry", () => {
    const subsystem = createSubsystem();
    subsystem.registerThread({ threadId: "t1", title: "original" });

    const rows = subsystem.listThreads();
    expect(rows).not.toBe(subsystem.listThreads());
    expect(rows).toEqual([{ threadId: "t1", title: "original" }]);

    const mutable = rows[0] as { title: string; parentThreadId?: string };
    mutable.title = "tampered";
    mutable.parentThreadId = "bad";

    expect(subsystem.listThreads()).toEqual([{ threadId: "t1", title: "original" }]);
  });

  it("duplicate registration refreshes metadata without attaching a second watcher", () => {
    const subsystem = createSubsystem();
    subsystem.registerThread({ threadId: "t1", parentThreadId: "p1", title: "first" });
    subsystem.registerThread({ threadId: "t1", parentThreadId: "p2", title: "second" });

    expect(subsystem.listThreads()).toEqual([
      { threadId: "t1", parentThreadId: "p2", title: "second" },
    ]);
    expect(projectionMock.watchThread).toHaveBeenCalledTimes(1);
    expect(projectionMock.watchThread).toHaveBeenCalledWith("t1");
  });

  it("unregisterThread reports false for unknown threads and true for registered ones", () => {
    const subsystem = createSubsystem();
    expect(subsystem.unregisterThread("missing")).toBe(false);

    subsystem.registerThread({ threadId: "t1" });
    expect(subsystem.unregisterThread("t1")).toBe(true);
    expect(subsystem.listThreads()).toEqual([]);
    expect(subsystem.unregisterThread("t1")).toBe(false);
  });

  it("registerThread rejects an empty or non-string threadId", () => {
    const subsystem = createSubsystem();
    expect(() => subsystem.registerThread({ threadId: "" })).toThrow(TypeError);
    expect(() => subsystem.registerThread({ threadId: null as unknown as string })).toThrow(
      TypeError,
    );
  });

  it("registerThread rejects an empty or non-string parentThreadId", () => {
    const subsystem = createSubsystem();
    expect(() => subsystem.registerThread({ threadId: "t1", parentThreadId: "" })).toThrow(
      TypeError,
    );
    expect(() =>
      subsystem.registerThread({
        threadId: "t1",
        parentThreadId: 1 as unknown as string,
      }),
    ).toThrow(TypeError);
  });

  it("unregisterThread rejects an empty threadId", () => {
    const subsystem = createSubsystem();
    expect(() => subsystem.unregisterThread("")).toThrow(TypeError);
    expect(() => subsystem.unregisterThread(undefined as unknown as string)).toThrow(TypeError);
  });

  it("closeThread rejects an empty threadId and an unsupported reason", () => {
    const subsystem = createSubsystem();
    subsystem.registerThread({ threadId: "t1" });
    expect(() => subsystem.closeThread("")).toThrow(TypeError);
    expect(() => subsystem.closeThread("t1", "renamed" as "deleted")).toThrow(TypeError);
  });
});

describe("unified broadcast hook", () => {
  it("onEvent fires exactly once for append", () => {
    const onEvent = vi.fn();
    const subsystem = createSubsystem({ onEvent });
    const envelope = subsystem.events.append("t1", "custom", { n: 1 }, { at: 10 });

    expect(envelope).toMatchObject({
      threadId: "t1",
      kind: "custom",
      payload: { n: 1 },
      at: 10,
    });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(envelope);
  });

  it("onEvent fires exactly once for appendSessionReplaced", () => {
    const onEvent = vi.fn();
    const subsystem = createSubsystem({ onEvent });
    const envelope = subsystem.events.appendSessionReplaced(
      "t1",
      {
        reason: "compaction",
        previousSessionKey: "old-key",
        newSessionKey: "new-key",
      },
      { at: 11 },
    );

    expect(envelope.kind).toBe("session_replaced");
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(envelope);
  });

  it("onEvent fires exactly once for appendLifecycle", () => {
    const onEvent = vi.fn();
    const subsystem = createSubsystem({ onEvent });
    const envelope = subsystem.events.appendLifecycle("t1", { state: "interrupted" }, { at: 12 });

    expect(envelope.kind).toBe("lifecycle");
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(envelope);
  });

  it("subscribe receives all three append paths in order exactly once", () => {
    const subsystem = createSubsystem();
    const seen: EnvelopeLike[] = [];
    const unsubscribe = subsystem.subscribe((envelope) => {
      seen.push(envelopeOf(envelope));
    });

    const first = subsystem.events.append("t1", "custom", { n: 1 });
    const second = subsystem.events.appendSessionReplaced("t1", {
      reason: "new_session",
      previousSessionKey: "old-key",
      newSessionKey: "new-key",
    });
    const third = subsystem.events.appendLifecycle("t1", { state: "waiting" });
    unsubscribe();

    expect(seen).toEqual([first, second, third]);
    expect(seen.map((envelope) => envelope.sequence)).toEqual([
      first.sequence,
      second.sequence,
      third.sequence,
    ]);
  });

  it("unsubscribe removes only the listener that requested it", () => {
    const subsystem = createSubsystem();
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = subsystem.subscribe(first);
    subsystem.subscribe(second);

    unsubscribeFirst();
    subsystem.events.append("t1", "custom", { n: 1 });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("subscribe rejects non-function listeners", () => {
    const subsystem = createSubsystem();
    expect(() => subsystem.subscribe(null as unknown as ThreadListener)).toThrow(TypeError);
    expect(() => subsystem.subscribe(42 as unknown as ThreadListener)).toThrow(TypeError);
  });

  it("a throwing onEvent is swallowed without affecting the append or subscribers", () => {
    const onEvent = vi.fn(() => {
      throw new Error("onEvent failed");
    });
    const subsystem = createSubsystem({ onEvent });
    const subscriber = vi.fn();
    subsystem.subscribe(subscriber);

    const envelope = subsystem.events.append("t1", "custom", { ok: true });

    expect(envelope.payload).toEqual({ ok: true });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(subscriber).toHaveBeenCalledWith(envelope);
  });

  it("a throwing subscriber is swallowed and later subscribers still receive the event", () => {
    const subsystem = createSubsystem();
    const broken = vi.fn(() => {
      throw new Error("listener failed");
    });
    const healthy = vi.fn();
    subsystem.subscribe(broken);
    subsystem.subscribe(healthy);

    const envelope = subsystem.events.append("t1", "custom", { ok: true });

    expect(broken).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledWith(envelope);
    expect(envelope.kind).toBe("custom");
  });

  it("onEvent and subscribers are each notified once per append", () => {
    const onEvent = vi.fn();
    const subsystem = createSubsystem({ onEvent });
    const first = vi.fn();
    const second = vi.fn();
    subsystem.subscribe(first);
    subsystem.subscribe(second);

    const envelope = subsystem.events.append("t1", "custom", { n: 1 });

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(envelope);
    expect(first).toHaveBeenCalledWith(envelope);
    expect(second).toHaveBeenCalledWith(envelope);
  });
});

describe("parent / child / grandchild approvals", () => {
  it("a child approval is projected live into the parent view", () => {
    const subsystem = createSubsystem();
    subsystem.registerThread({ threadId: "parent" });
    subsystem.registerThread({
      threadId: "child",
      parentThreadId: "parent",
      title: "Child",
    });
    addPending(subsystem, "p1", "child", NOW);

    const rows = subsystem.childRequests.list("parent", NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "p1",
      threadId: "child",
      childThreadId: "child",
      childTitle: "Child",
      state: "pending",
    });
  });

  it("a grandchild approval bubbles to the grandparent and reflects later state changes", () => {
    const subsystem = createSubsystem();
    registerThreeLevelTree(subsystem);
    addPending(subsystem, "g1", "grandchild", NOW);

    expect(subsystem.childRequests.list("parent", NOW).map((row) => row.id)).toEqual(["g1"]);

    subsystem.pending.cancel("g1", { at: NOW + 1 });
    expect(subsystem.childRequests.list("parent", NOW + 1)).toEqual([]);
    expect(subsystem.pending.get("g1")?.state).toBe("cancelled");
  });

  it("resolving or cancelling from the parent view mutates the underlying request", () => {
    const subsystem = createSubsystem();
    registerThreeLevelTree(subsystem);
    addPending(subsystem, "c1", "child", NOW);
    addPending(subsystem, "g1", "grandchild", NOW);

    const resolved = subsystem.childRequests.resolve("parent", "c1", {
      resolution: "approved",
      at: NOW + 1,
    });
    const cancelled = subsystem.childRequests.cancel("parent", "g1", { at: NOW + 2 });

    expect(subsystem.pending.get("c1")).toEqual(resolved);
    expect(subsystem.pending.get("g1")).toEqual(cancelled);
    expect(resolved.state).toBe("resolved");
    expect(cancelled.state).toBe("cancelled");
    expect(subsystem.childRequests.list("parent", NOW + 2)).toEqual([]);
  });

  it("refreshing a child registration moves its approvals to the new parent immediately", () => {
    const subsystem = createSubsystem();
    subsystem.registerThread({ threadId: "old-parent" });
    subsystem.registerThread({ threadId: "new-parent" });
    subsystem.registerThread({ threadId: "child", parentThreadId: "old-parent" });
    addPending(subsystem, "p1", "child", NOW);

    expect(subsystem.childRequests.list("old-parent", NOW).map((row) => row.id)).toEqual(["p1"]);

    subsystem.registerThread({ threadId: "child", parentThreadId: "new-parent" });

    expect(subsystem.childRequests.list("old-parent", NOW)).toEqual([]);
    expect(subsystem.childRequests.list("new-parent", NOW).map((row) => row.id)).toEqual(["p1"]);
  });

  it("closeThread with deleted cancels the thread and every descendant approval", () => {
    const subsystem = createSubsystem();
    registerThreeLevelTree(subsystem);
    subsystem.registerThread({ threadId: "unrelated" });
    addPending(subsystem, "p1", "parent", NOW);
    addPending(subsystem, "c1", "child", NOW);
    addPending(subsystem, "g1", "grandchild", NOW);
    addPending(subsystem, "u1", "unrelated", NOW);

    const cancelled = subsystem.closeThread("parent", "deleted", NOW + 10);

    expect(cancelled.map((row) => row.id).toSorted()).toEqual(["c1", "g1", "p1"]);
    expect(cancelled.every((row) => row.state === "cancelled")).toBe(true);
    expect(subsystem.pending.get("p1")?.state).toBe("cancelled");
    expect(subsystem.pending.get("c1")?.state).toBe("cancelled");
    expect(subsystem.pending.get("g1")?.state).toBe("cancelled");
    expect(subsystem.pending.get("u1")?.state).toBe("pending");
  });

  it("closeThread with archived cancels the subtree at the supplied time", () => {
    const subsystem = createSubsystem();
    registerThreeLevelTree(subsystem);
    addPending(subsystem, "p1", "parent", NOW);
    addPending(subsystem, "c1", "child", NOW);

    const cancelled = subsystem.closeThread("parent", "archived", 5_000);

    expect(cancelled.map((row) => row.id).toSorted()).toEqual(["c1", "p1"]);
    expect(cancelled.every((row) => row.resolvedAt === 5_000)).toBe(true);
    expect(subsystem.childRequests.list("parent", 5_000)).toEqual([]);
  });

  it("unregisterThread cascades cancellation of this thread's and descendants' approvals", () => {
    const subsystem = createSubsystem();
    registerThreeLevelTree(subsystem);
    addPending(subsystem, "p1", "parent", NOW);
    addPending(subsystem, "c1", "child", NOW);
    addPending(subsystem, "g1", "grandchild", NOW);

    expect(subsystem.unregisterThread("parent")).toBe(true);

    for (const id of ["p1", "c1", "g1"]) {
      expect(subsystem.pending.get(id)?.state).toBe("cancelled");
    }
    expect(subsystem.childRequests.list("parent", NOW + 1)).toEqual([]);
    expect(subsystem.pending.listPending("child", NOW + 1)).toEqual([]);
    expect(subsystem.pending.listPending("grandchild", NOW + 1)).toEqual([]);
  });

  it("unregisterThread leaves approvals in sibling subtrees pending", () => {
    const subsystem = createSubsystem();
    subsystem.registerThread({ threadId: "a-parent" });
    subsystem.registerThread({ threadId: "a-child", parentThreadId: "a-parent" });
    subsystem.registerThread({ threadId: "b-parent" });
    subsystem.registerThread({ threadId: "b-child", parentThreadId: "b-parent" });
    addPending(subsystem, "a1", "a-child", NOW);
    addPending(subsystem, "b1", "b-child", NOW);

    subsystem.unregisterThread("a-parent");

    expect(subsystem.pending.get("a1")?.state).toBe("cancelled");
    expect(subsystem.pending.get("b1")?.state).toBe("pending");
    expect(subsystem.childRequests.list("b-parent", NOW).map((row) => row.id)).toEqual(["b1"]);
  });

  it("an interrupted lifecycle event cancels the registered subtree through the watcher", () => {
    const subsystem = createSubsystem();
    registerThreeLevelTree(subsystem);
    addPending(subsystem, "c1", "child", NOW);
    addPending(subsystem, "g1", "grandchild", NOW);

    subsystem.events.appendLifecycle("parent", { state: "interrupted" }, { at: NOW + 1 });

    expect(subsystem.pending.get("c1")?.state).toBe("cancelled");
    expect(subsystem.pending.get("g1")?.state).toBe("cancelled");
    expect(subsystem.childRequests.list("parent", NOW + 1)).toEqual([]);
  });
});

describe("reconnect replay and retention window", () => {
  it("replayAfter without an afterSequence returns a synchronized snapshot", () => {
    const subsystem = createSubsystem();
    const first = subsystem.events.append("t1", "custom", { n: 1 });
    const second = subsystem.events.append("t1", "custom", { n: 2 });

    const replay = subsystem.events.replayAfter("t1");

    expect((replay as { mode?: unknown }).mode).toBe("snapshot");
    expect((replay as { synchronized?: unknown }).synchronized).toBe(true);
    expect(replayEnvelopes(replay).map((envelope) => envelope.sequence)).toEqual([
      first.sequence,
      second.sequence,
    ]);
  });

  it("replayAfter inside the window returns only the delta", () => {
    const subsystem = createSubsystem();
    const first = subsystem.events.append("t1", "custom", { n: 1 });
    const second = subsystem.events.append("t1", "custom", { n: 2 });
    const third = subsystem.events.appendSessionReplaced("t1", {
      reason: "compaction",
      previousSessionKey: "old-key",
      newSessionKey: "new-key",
    });

    const replay = subsystem.events.replayAfter("t1", first.sequence);

    expect((replay as { mode?: unknown }).mode).toBe("delta");
    expect(replayEnvelopes(replay).map((envelope) => envelope.sequence)).toEqual([
      second.sequence,
      third.sequence,
    ]);
  });

  it("replayAfter at the newest sequence returns an empty delta", () => {
    const subsystem = createSubsystem();
    subsystem.events.append("t1", "custom", { n: 1 });
    const last = subsystem.events.append("t1", "custom", { n: 2 });

    const replay = subsystem.events.replayAfter("t1", last.sequence);

    expect((replay as { mode?: unknown }).mode).toBe("delta");
    expect(replayEnvelopes(replay)).toEqual([]);
  });

  it("an afterSequence trimmed by maxItems degrades to a synchronized snapshot", () => {
    const subsystem = createSubsystem({ maxItems: 2 });
    const first = subsystem.events.append("t1", "custom", { n: 1 });
    subsystem.events.append("t1", "custom", { n: 2 });
    const third = subsystem.events.append("t1", "custom", { n: 3 });
    const fourth = subsystem.events.append("t1", "custom", { n: 4 });

    const replay = subsystem.events.replayAfter("t1", first.sequence);

    expect((replay as { mode?: unknown }).mode).toBe("snapshot");
    expect((replay as { synchronized?: unknown }).synchronized).toBe(true);
    expect(replayEnvelopes(replay).map((envelope) => envelope.sequence)).toEqual([
      third.sequence,
      fourth.sequence,
    ]);
  });

  it("an afterSequence trimmed by maxBytes degrades to a synchronized snapshot", () => {
    const subsystem = createSubsystem({ maxBytes: 80 });
    const first = subsystem.events.append("t1", "custom", "x".repeat(200));
    subsystem.events.append("t1", "custom", "y".repeat(200));
    subsystem.events.append("t1", "custom", "z".repeat(200));

    const replay = subsystem.events.replayAfter("t1", first.sequence);
    const rows = replayEnvelopes(replay);

    expect((replay as { mode?: unknown }).mode).toBe("snapshot");
    expect((replay as { synchronized?: unknown }).synchronized).toBe(true);
    expect(rows.length).toBeLessThan(3);
    expect(rows.map((envelope) => envelope.sequence)).not.toContain(first.sequence);
  });
});

describe("three-source session replacement", () => {
  it.each(["compaction", "midnight_rollover", "new_session"] as const)(
    "appendSessionReplaced records and broadcasts %s through one envelope",
    (reason) => {
      const onEvent = vi.fn();
      const subsystem = createSubsystem({ onEvent });
      const subscribers = vi.fn();
      subsystem.subscribe(subscribers);

      const envelope = subsystem.events.appendSessionReplaced(
        "t1",
        {
          reason,
          previousSessionKey: `old-${reason}`,
          newSessionKey: `new-${reason}`,
        },
        { at: NOW },
      );

      expect(envelope.kind).toBe("session_replaced");
      expect(envelope.threadId).toBe("t1");
      expect(payloadText(envelope)).toContain(reason);
      expect(onEvent).toHaveBeenCalledTimes(1);
      expect(onEvent).toHaveBeenCalledWith(envelope);
      expect(subscribers).toHaveBeenCalledTimes(1);
      expect(subscribers).toHaveBeenCalledWith(envelope);
    },
  );
});

describe("background continuation wake", () => {
  it("completed background work on an idle parent emits continuation_wake on the shared log", () => {
    const onEvent = vi.fn();
    const subsystem = createSubsystem({ onEvent });
    const seen: EnvelopeLike[] = [];
    subsystem.subscribe((envelope) => {
      seen.push(envelopeOf(envelope));
    });

    subsystem.continuation.registerBackgroundWork("parent", "job-1", { ticket: 1 });
    const result = subsystem.continuation.markBackgroundWorkDone("parent", "job-1");

    expect(result.woke).toBe(true);
    expect(result.envelope).not.toBeNull();
    expect(result.envelope?.kind).toBe("continuation_wake");
    expect(seen.map((envelope) => envelope.kind)).toContain("continuation_wake");
    expect(onEvent).toHaveBeenCalledWith(result.envelope);
  });

  it("completed background work on an active parent does not emit a wake event", () => {
    const subsystem = createSubsystem();
    const seen: EnvelopeLike[] = [];
    subsystem.subscribe((envelope) => {
      seen.push(envelopeOf(envelope));
    });

    subsystem.continuation.markThreadActive("parent");
    subsystem.continuation.registerBackgroundWork("parent", "job-2");
    const result = subsystem.continuation.markBackgroundWorkDone("parent", "job-2");

    expect(result.woke).toBe(false);
    expect(result.envelope).toBeNull();
    expect(seen).toEqual([]);
  });

  it("continuation_wake envelopes are replayable from the same event log", () => {
    const subsystem = createSubsystem();
    subsystem.continuation.registerBackgroundWork("parent", "job-3", { detail: "done" });
    const result = subsystem.continuation.markBackgroundWorkDone("parent", "job-3");
    const wake = envelopeOf(result.envelope);

    const replay = subsystem.events.replayAfter("parent", wake.sequence - 1);

    expect((replay as { mode?: unknown }).mode).toBe("delta");
    expect(replayEnvelopes(replay).map((envelope) => envelope.sequence)).toContain(wake.sequence);
    expect(replayEnvelopes(replay).map((envelope) => envelope.kind)).toContain("continuation_wake");
  });

  it("cancelling background work emits continuation_cancelled through the broadcast hook", () => {
    const onEvent = vi.fn();
    const subsystem = createSubsystem({ onEvent });
    subsystem.continuation.registerBackgroundWork("parent", "job-4");

    const result = subsystem.continuation.cancelBackgroundWork("parent", "job-4");

    expect(result.envelope.kind).toBe("continuation_cancelled");
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(result.envelope);
  });
});

describe("runtime delegation and default instance", () => {
  it("createRuntime delegates to registerThreadRuntime with the shared stores", () => {
    const subsystem = createSubsystem();
    const api = { marker: "api" } as unknown as RuntimeApi;
    const options = { marker: "options" } as unknown as RuntimeOptions;

    const handle = subsystem.createRuntime(api, options);

    expect(handle).toBe(runtimeHandle);
    expect(runtimeMock.registerThreadRuntime).toHaveBeenCalledTimes(1);
    expect(runtimeMock.registerThreadRuntime).toHaveBeenCalledWith(
      api,
      expect.objectContaining({
        events: subsystem.events,
        lifecycle: subsystem.lifecycle,
        pending: subsystem.pending,
        marker: "options",
      }),
    );
  });

  it("getDefaultThreadEventsSubsystem lazily creates and caches one subsystem", () => {
    const first = getDefaultThreadEventsSubsystem();
    const second = getDefaultThreadEventsSubsystem();

    expect(first).toBe(second);
    expect(first.listThreads()).toEqual([]);
    first.registerThread({ threadId: "t1" });
    expect(getDefaultThreadEventsSubsystem()).toBe(first);
    expect(getDefaultThreadEventsSubsystem().listThreads()).toEqual([{ threadId: "t1" }]);
  });

  it("resetDefaultThreadEventsSubsystemForTests drops the cached instance", () => {
    const first = getDefaultThreadEventsSubsystem();
    first.registerThread({ threadId: "t1" });

    resetDefaultThreadEventsSubsystemForTests();
    const second = getDefaultThreadEventsSubsystem();

    expect(second).not.toBe(first);
    expect(second.listThreads()).toEqual([]);
  });

  it("resetDefaultThreadEventsSubsystemForTests is safe before the first access", () => {
    resetDefaultThreadEventsSubsystemForTests();
    const subsystem = getDefaultThreadEventsSubsystem();

    expect(subsystem.listThreads()).toEqual([]);
    expect(subsystem.pending.listPending("t1")).toEqual([]);
  });
});
