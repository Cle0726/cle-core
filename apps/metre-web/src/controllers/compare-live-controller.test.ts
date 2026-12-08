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
