import { describe, expect, it, vi } from "vitest";
import {
  CompareLiveController,
  createCompareLiveController,
  type CompareLiveRpcPort,
  type CompareResolvedDetail,
} from "./compare-live-controller.js";

type Handler = (params: Readonly<Record<string, unknown>> | undefined) => Promise<unknown> | unknown;

class FakeRpc implements CompareLiveRpcPort {
  readonly calls: Array<{ method: string; params: Readonly<Record<string, unknown>> | undefined }> = [];
  private readonly handlers = new Map<string, Handler>();

  setHandler(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  callsFor(method: string): Array<Readonly<Record<string, unknown>> | undefined> {
    return this.calls.filter((call) => call.method === method).map((call) => call.params);
  }

  async request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.calls.push({ method, params });
    const handler = this.handlers.get(method);
    if (!handler) {
      return {};
    }
    return handler(params);
  }
}

function createIdSequence(ids: readonly string[]): () => string {
  let index = 0;
  return () => {
    const id = ids[index] ?? `fallback-${index}`;
    index += 1;
    return id;
  };
}

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

const START_OPTIONS = {
  sessionKey: "session-1",
  prompt: "比较一下",
  sideA: { model: "model-a" },
  sideB: { model: "model-b" },
};

describe("CompareLiveController", () => {
  it("dispatches two concurrent chat.send calls with distinct models and idempotencyKeys", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });

    controller.startCompare(START_OPTIONS);
    await flush();

    const sendCalls = rpc.callsFor("chat.send");
    expect(sendCalls).toHaveLength(2);
    expect(sendCalls).toContainEqual(
      expect.objectContaining({ sessionKey: "session-1", model: "model-a", idempotencyKey: "compare-abc-a" }),
    );
    expect(sendCalls).toContainEqual(
      expect.objectContaining({ sessionKey: "session-1", model: "model-b", idempotencyKey: "compare-abc-b" }),
    );

    const snapshot = controller.getSnapshot();
    expect(snapshot.active).toBe(true);
    expect(snapshot.runIds.a).toBe("run-compare-abc-a");
    expect(snapshot.runIds.b).toBe("run-compare-abc-b");
    expect(snapshot.model?.sides[0].status).toBe("streaming");
    expect(snapshot.model?.sides[1].status).toBe("streaming");
  });

  it("streams concurrent deltas on both sides and reaches complete/canResolve via ingestChatEvent", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();

    controller.ingestChatEvent({ runId: "run-compare-abc-a", state: "delta", delta: "你" });
    controller.ingestChatEvent({ runId: "run-compare-abc-b", state: "delta", delta: "Hi" });
    controller.ingestChatEvent({ runId: "run-compare-abc-a", state: "delta", delta: "好" });
    controller.ingestChatEvent({ runId: "run-compare-abc-b", state: "delta", delta: " there" });

    let model = controller.getSnapshot().model;
    expect(model?.sides[0].text).toBe("你好");
    expect(model?.sides[1].text).toBe("Hi there");
    expect(model && (model.sides[0].status === "streaming" || model.sides[1].status === "streaming")).toBe(true);

    controller.ingestChatEvent({ runId: "run-compare-abc-a", state: "final", text: "你好世界" });
    controller.ingestChatEvent({ runId: "run-compare-abc-b", state: "final", text: "Hi there world" });

    model = controller.getSnapshot().model;
    expect(model?.sides[0]).toMatchObject({ status: "complete", text: "你好世界" });
    expect(model?.sides[1]).toMatchObject({ status: "complete", text: "Hi there world" });
    expect(model && model.resolution).toBeNull();

    expect(() => controller.resolve({ kind: "discard-both" })).not.toThrow();
  });

  it("supports cumulative snapshot-text deltas without duplication", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async () => ({ runId: "run-a" }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();
    const runIds = controller.getSnapshot().runIds;

    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "delta", text: "第一段" });
    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "delta", text: "第一段第二段" });

    const side = controller.getSnapshot().model?.sides[0];
    expect(side?.text).toBe("第一段第二段");
  });

  it("rejects startCompare when attachments are non-empty, in Chinese", () => {
    const rpc = new FakeRpc();
    const controller = createCompareLiveController({ rpc });
    expect(() =>
      controller.startCompare({ ...START_OPTIONS, attachments: [{ name: "a.png" }] }),
    ).toThrow("并排答模式下不支持携带附件");
    expect(controller.isActive()).toBe(false);
  });

  it("rejects starting a second compare session while one is still active", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async () => ({ runId: "run-x" }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();

    expect(() => controller.startCompare(START_OPTIONS)).toThrow();
  });

  it("rejects startCompare with missing, identical, or blank-prompt input", () => {
    const rpc = new FakeRpc();
    const controller = createCompareLiveController({ rpc });

    expect(() =>
      controller.startCompare({ ...START_OPTIONS, sideB: { model: "" } }),
    ).toThrow();
    expect(() =>
      controller.startCompare({ ...START_OPTIONS, sideA: { model: "same" }, sideB: { model: "same" } }),
    ).toThrow();
    expect(() => controller.startCompare({ ...START_OPTIONS, prompt: "   " })).toThrow();
    expect(controller.isActive()).toBe(false);
  });

  it("locks normal send and disallows attachments only while compare is active", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async () => ({ runId: "run-x" }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });

    expect(controller.isNormalSendLocked()).toBe(false);
    expect(controller.areAttachmentsAllowed()).toBe(true);

    controller.startCompare(START_OPTIONS);
    await flush();
    expect(controller.isNormalSendLocked()).toBe(true);
    expect(controller.areAttachmentsAllowed()).toBe(false);

    const runIds = controller.getSnapshot().runIds;
    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "final", text: "a" });
    controller.ingestChatEvent({ runId: runIds.b ?? "", state: "final", text: "b" });
    controller.resolve({ kind: "discard-both" });

    expect(controller.isNormalSendLocked()).toBe(false);
    expect(controller.areAttachmentsAllowed()).toBe(true);
  });

  it("abortSide stops only the targeted side's runId while the other side keeps streaming to complete, then resolves keep on the surviving side", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    rpc.setHandler("chat.abort", async () => ({ ok: true }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();
    const runIds = controller.getSnapshot().runIds;

    controller.abortSide("a");
    await flush();

    const abortCalls = rpc.callsFor("chat.abort");
    expect(abortCalls).toHaveLength(1);
    expect(abortCalls[0]).toEqual(expect.objectContaining({ sessionKey: "session-1", runId: runIds.a }));

    let model = controller.getSnapshot().model;
    expect(model?.sides[0].status).toBe("error");
    expect(model?.sides[0].errorMessage).toBe("已停止");
    expect(model?.sides[1].status).toBe("streaming");

    controller.ingestChatEvent({ runId: runIds.b ?? "", state: "delta", delta: "继续" });
    controller.ingestChatEvent({ runId: runIds.b ?? "", state: "final", text: "继续完成" });

    model = controller.getSnapshot().model;
    expect(model?.sides[1]).toMatchObject({ status: "complete", text: "继续完成" });

    expect(() => controller.resolve({ kind: "keep", sideId: "b" })).not.toThrow();
    expect(controller.getSnapshot().model?.resolution).toEqual({ kind: "keep", sideId: "b" });
  });

  it("abortSide ignores a duplicate call on an already-terminal side without a second chat.abort", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    rpc.setHandler("chat.abort", async () => ({ ok: true }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();

    controller.abortSide("a");
    await flush();
    controller.abortSide("a");
    await flush();

    expect(rpc.callsFor("chat.abort")).toHaveLength(1);
  });

  it("abortAll stops both sides independently via two chat.abort calls", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    rpc.setHandler("chat.abort", async () => ({ ok: true }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();
    const runIds = controller.getSnapshot().runIds;

    controller.abortAll();
    await flush();

    const abortCalls = rpc.callsFor("chat.abort");
    expect(abortCalls).toHaveLength(2);
    expect(abortCalls.map((call) => call?.runId)).toEqual(expect.arrayContaining([runIds.a, runIds.b]));
    const model = controller.getSnapshot().model;
    expect(model?.sides[0].status).toBe("error");
    expect(model?.sides[1].status).toBe("error");
  });

  it("resolve({kind:'keep'}) and resolve({kind:'discard-both'}) invoke onResolved and unlock normal sending", async () => {
    const onResolved = vi.fn<(detail: CompareResolvedDetail) => void>();
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = createCompareLiveController({ rpc, onResolved, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();
    const runIds = controller.getSnapshot().runIds;
    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "final", text: "a done" });
    controller.ingestChatEvent({ runId: runIds.b ?? "", state: "final", text: "b done" });

    controller.resolve({ kind: "keep", sideId: "a" });
    expect(onResolved).toHaveBeenCalledWith({
      resolution: { kind: "keep", sideId: "a" },
      keptSide: "a",
      sessionKey: "session-1",
    });
    expect(controller.isNormalSendLocked()).toBe(false);

    controller.reset();
    const controller2 = createCompareLiveController({ rpc, onResolved, createId: createIdSequence(["def"]) });
    controller2.startCompare(START_OPTIONS);
    await flush();
    const runIds2 = controller2.getSnapshot().runIds;
    controller2.ingestChatEvent({ runId: runIds2.a ?? "", state: "final", text: "a done" });
    controller2.ingestChatEvent({ runId: runIds2.b ?? "", state: "final", text: "b done" });
    controller2.resolve({ kind: "discard-both" });
    expect(onResolved).toHaveBeenCalledWith({
      resolution: { kind: "discard-both" },
      keptSide: null,
      sessionKey: "session-1",
    });
    expect(controller2.isNormalSendLocked()).toBe(false);
  });

  it("rejects resolve() while any side is still streaming", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();
    const runIds = controller.getSnapshot().runIds;

    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "final", text: "a done" });
    expect(() => controller.resolve({ kind: "keep", sideId: "a" })).toThrow();
    expect(() => controller.resolve({ kind: "discard-both" })).toThrow();
  });

  it("one side's immediately-rejected chat.send marks only that side 'error' and does not block the other side from completing", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => {
      if ((params?.model as string) === "model-a") {
        throw new Error("网关拒绝");
      }
      return { runId: `run-${params?.idempotencyKey}` };
    });
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();

    let model = controller.getSnapshot().model;
    expect(model?.sides[0]).toMatchObject({ status: "error", errorMessage: "网关拒绝" });
    expect(model?.sides[1].status).toBe("streaming");

    const runIds = controller.getSnapshot().runIds;
    controller.ingestChatEvent({ runId: runIds.b ?? "", state: "final", text: "b done" });
    model = controller.getSnapshot().model;
    expect(model?.sides[1]).toMatchObject({ status: "complete", text: "b done" });

    expect(() => controller.resolve({ kind: "keep", sideId: "b" })).not.toThrow();
  });

  it("ingestChatEvent handles 'error' state and ignores events for an unknown runId/session", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();
    const runIds = controller.getSnapshot().runIds;

    controller.ingestChatEvent({ runId: "not-a-real-run", state: "final", text: "ignored" });
    expect(controller.getSnapshot().model?.sides[0].text).toBe("");

    controller.ingestChatEvent({ runId: runIds.a ?? "", sessionKey: "other-session", state: "final", text: "x" });
    expect(controller.getSnapshot().model?.sides[0].text).toBe("");

    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "error", errorMessage: "模型超时" });
    const side = controller.getSnapshot().model?.sides[0];
    expect(side).toMatchObject({ status: "error", errorMessage: "模型超时" });
  });

  it("notifies subscribers on state changes and stops notifying after dispose", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = new CompareLiveController({ rpc, createId: () => "abc" });
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    controller.startCompare(START_OPTIONS);
    await flush();
    expect(listener).toHaveBeenCalled();

    const callsBeforeDispose = listener.mock.calls.length;
    controller.dispose();
    const runIds = controller.getSnapshot().runIds;
    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "final", text: "x" });
    expect(listener.mock.calls.length).toBe(callsBeforeDispose);

    unsubscribe();
  });

  it("reset() refuses while a side is still streaming, and clears after resolution so a new compare can start", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const controller = createCompareLiveController({ rpc, createId: () => "abc" });
    controller.startCompare(START_OPTIONS);
    await flush();

    expect(() => controller.reset()).toThrow();

    const runIds = controller.getSnapshot().runIds;
    controller.ingestChatEvent({ runId: runIds.a ?? "", state: "final", text: "a" });
    controller.ingestChatEvent({ runId: runIds.b ?? "", state: "final", text: "b" });
    controller.resolve({ kind: "discard-both" });
    controller.reset();

    expect(controller.getSnapshot().active).toBe(false);
    expect(controller.getSnapshot().model).toBeNull();
  });
});

describe("compare abort acknowledgement ownership", () => {
  it.each(["previous acknowledged", "previous rejected", "current acknowledged"] as const)(
    "%s",
    async (scenario) => {
      const rpc = new FakeRpc();
      rpc.setHandler("chat.send", async (params) => ({ runId: "run-" + params?.idempotencyKey }));
      let complete!: (reply: unknown) => void;
      let fail!: (reason: Error) => void;
      const pending = new Promise((resolve, reject) => {
        complete = resolve;
        fail = reject;
      });
      rpc.setHandler("chat.abort", () => pending);
      const controller = createCompareLiveController({
        rpc,
        createId: createIdSequence(["old", "new"]),
      });
      controller.startCompare(START_OPTIONS);
      await flush();
      const before = controller.getSnapshot();
      controller.abortSide("a");
      expect(rpc.callsFor("chat.abort")).toEqual([
        { sessionKey: START_OPTIONS.sessionKey, runId: before.runIds.a },
      ]);

      if (scenario === "current acknowledged") {
        complete({ ok: true, aborted: true, runIds: [before.runIds.a] });
        await flush();
        expect(controller.getSnapshot().model?.sides.map((side) => side.status)).toEqual([
          "error",
          "streaming",
        ]);
        expect(controller.getSnapshot().model?.sides[0].errorMessage).toBe("已停止");
        return;
      }

      // The gateway broadcasts the terminal event before its ordinary ack; partial
      // persistence may delay that ack while the user resolves and starts again.
      controller.ingestChatEvent({
        sessionKey: START_OPTIONS.sessionKey,
        runId: before.runIds.a!,
        state: "aborted",
      });
      controller.ingestChatEvent({
        sessionKey: START_OPTIONS.sessionKey,
        runId: before.runIds.b!,
        state: "final",
      });
      controller.resolve({ kind: "discard-both" });
      controller.reset();
      controller.startCompare(START_OPTIONS); // Same thread key, new compare identity.
      await flush();
      const replacement = controller.getSnapshot();
      expect(replacement.runIds.a).not.toBe(before.runIds.a);
      expect(replacement.model?.sides.map((side) => side.status)).toEqual([
        "streaming",
        "streaming",
      ]);
      if (scenario === "previous rejected") {
        fail(new Error("fixture acknowledgement lost"));
      } else {
        complete({ ok: true, aborted: true, runIds: [before.runIds.a] });
      }
      await flush();
      expect(controller.getSnapshot()).toEqual(replacement);
      expect(rpc.callsFor("chat.abort")).toHaveLength(1);
    },
  );

  it("applies a current stop acknowledgement after both nested round snapshots change", async () => {
    const rpc = new FakeRpc();
    let announceA!: (reply: { runId: string }) => void;
    let acknowledgeStop!: (reply: { ok: true; aborted: true; runIds: string[] }) => void;
    const aRunId = "compare-current-a";
    const bRunId = "compare-current-b";
    rpc.setHandler("chat.send", (params) =>
      params?.idempotencyKey === aRunId
        ? new Promise<{ runId: string }>((resolve) => {
            announceA = resolve;
          })
        : { runId: bRunId },
    );
    rpc.setHandler(
      "chat.abort",
      () =>
        new Promise<{ ok: true; aborted: true; runIds: string[] }>((resolve) => {
          acknowledgeStop = resolve;
        }),
    );
    const controller = createCompareLiveController({ rpc, createId: () => "current" });
    controller.startCompare(START_OPTIONS);
    await flush();

    const before = controller.getSnapshot();
    expect(before.runIds).toEqual({ a: null, b: bRunId });
    controller.abortSide("a");
    // Stock chat.send uses the client's idempotency key as the run id.
    expect(rpc.callsFor("chat.abort")).toEqual([
      { sessionKey: START_OPTIONS.sessionKey, runId: aRunId },
    ]);

    controller.ingestChatEvent({
      sessionKey: START_OPTIONS.sessionKey,
      runId: bRunId,
      state: "final",
      text: "另一侧已经答完",
    });
    announceA({ runId: aRunId });
    await flush();
    const intervening = controller.getSnapshot();
    expect(intervening.model).not.toBe(before.model);
    expect(intervening.runIds).toEqual({ a: aRunId, b: bRunId });
    expect(intervening.model?.sides.map((side) => side.status)).toEqual(["streaming", "complete"]);

    acknowledgeStop({ ok: true, aborted: true, runIds: [aRunId] });
    await flush();
    const after = controller.getSnapshot();
    expect(after.runIds).toEqual(intervening.runIds);
    expect(after.model?.sides[0]).toMatchObject({ status: "error", errorMessage: "已停止" });
    expect(after.model?.sides[1]).toEqual(intervening.model?.sides[1]);
  });
});

describe("compare events before chat.send settles", () => {
  it("stops matching the default run ID once the server assigns a different one", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", (params) => ({ runId: params?.model }));
    const controller = createCompareLiveController({ rpc, createId: () => "assigned" });
    controller.startCompare(START_OPTIONS);
    await flush();
    controller.ingestChatEvent({ runId: "compare-assigned-b", state: "final", text: "过期" });
    expect(controller.getSnapshot().model?.sides[1].status).toBe("streaming");
    controller.ingestChatEvent({ runId: "model-b", state: "final", text: "新回答" });
    expect(controller.getSnapshot().model?.sides[1].text).toBe("新回答");
  });

  it("routes an early final by the default run ID pending acknowledgement", async () => {
    const rpc = new FakeRpc();
    const controller = createCompareLiveController({ rpc, createId: () => "early" });
    controller.startCompare(START_OPTIONS);
    controller.ingestChatEvent({ runId: "compare-early-a", state: "final", text: "完成" });
    await flush();
    const model = controller.getSnapshot().model;
    expect(model?.sides[0]).toMatchObject({ status: "complete", text: "完成" });
    expect(model?.sides[1].status).toBe("streaming");
  });

  it("keeps a streamed final if the send acknowledgement later fails", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", (params) => {
      if (params?.model === "model-a") {
        throw new Error("late response failure");
      }
      return { runId: "b" };
    });
    const controller = createCompareLiveController({ rpc, createId: () => "late" });
    controller.startCompare(START_OPTIONS);
    controller.ingestChatEvent({ idempotencyKey: "compare-late-a", state: "final", text: "保留" });
    await flush();
    expect(controller.getSnapshot().model?.sides[0]).toMatchObject({ status: "complete", text: "保留" });
    controller.ingestChatEvent({ runId: "b", state: "final", text: "另一个回答" });
    expect(() => controller.resolve({ kind: "keep", sideId: "a" })).not.toThrow();
  });
});

it("keeps receiving the side's answer when the gateway found no run to abort", async () => {
  const rpc = new FakeRpc();
  rpc.setHandler("chat.send", async (params) => ({ runId: params?.idempotencyKey }));
  rpc.setHandler("chat.abort", async () => ({ ok: true, aborted: false, runIds: [] }));
  const controller = createCompareLiveController({ rpc, createId: () => "abc" });
  controller.startCompare(START_OPTIONS);
  await flush();

  controller.abortSide("a");
  await flush();
  expect(controller.getSnapshot().model?.sides[0].status).toBe("streaming");
  controller.ingestChatEvent({ runId: "compare-abc-a", state: "final", text: "完成" });
  expect(controller.getSnapshot().model?.sides[0]).toMatchObject({ status: "complete", text: "完成" });
});

it("coalesces a pending stop per side and permits retry after a failed stop", async () => {
  const rpc = new FakeRpc();
  rpc.setHandler("chat.send", async (params) => ({ runId: params?.idempotencyKey }));
  let fail!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { fail = reject; });
  rpc.setHandler("chat.abort", (params) =>
    params?.runId === "compare-abc-a" ? pending : Promise.resolve({ ok: true }),
  );
  const controller = createCompareLiveController({ rpc, createId: () => "abc" });
  controller.startCompare(START_OPTIONS);
  await flush();
  controller.abortSide("a");
  controller.abortAll();
  await flush();
  expect(rpc.callsFor("chat.abort").map((call) => call?.runId))
    .toEqual(["compare-abc-a", "compare-abc-b"]);
  fail(new Error("offline"));
  await flush();
  rpc.setHandler("chat.abort", async () => ({ ok: true }));
  controller.abortSide("a");
  await flush();
  expect(rpc.callsFor("chat.abort")).toHaveLength(3);
  expect(controller.getSnapshot().model?.sides[0].status).toBe("error");
});

it("rejects stale starts after disposal without sending either prompt", () => {
  const rpc = new FakeRpc();
  const controller = new CompareLiveController({ rpc });
  controller.dispose();
  expect(() => controller.startCompare(START_OPTIONS)).toThrow(/已销毁/);
  expect(rpc.calls).toHaveLength(0);
});

it("releases the active session on disposal so stale controls cannot abort runs", async () => {
  const rpc = new FakeRpc();
  rpc.setHandler("chat.send", async (params) => ({ runId: params?.idempotencyKey }));
  const controller = new CompareLiveController({ rpc, createId: () => "old" });
  controller.startCompare(START_OPTIONS);
  await flush();
  controller.dispose();
  controller.abortAll();
  expect(rpc.callsFor("chat.abort")).toHaveLength(0);
  expect(controller.getSnapshot().model).toBeNull();
});
