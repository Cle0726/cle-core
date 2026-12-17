import { describe, expect, it, vi } from "vitest";
import {
  bindCompareLive,
  isCompareChatEventPayload,
  projectCompareLiveModel,
  type CompareLiveWireTarget,
} from "./compare-live-wire.js";
import type { CompareLiveRpcPort, CompareLiveSnapshot } from "./compare-live-controller.js";
import type { CompareModel } from "../state/compare-state.js";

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

/** Minimal fake `EventTarget`: records listeners by type so a test can both dispatch
 * synthetic events and assert on exactly what `dispose()` removed. */
class FakeTarget implements CompareLiveWireTarget {
  private readonly listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  dispatch(type: string, detail?: unknown): void {
    const set = this.listeners.get(type);
    if (!set) {
      return;
    }
    const event = detail === undefined ? new Event(type) : new CustomEvent(type, { detail });
    for (const listener of set) {
      listener(event);
    }
  }
}

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

const START_DETAIL = {
  sessionKey: "session-1",
  prompt: "比较一下",
  sideA: { model: "model-a" },
  sideB: { model: "model-b" },
};

const ACTIVE_MODEL: CompareModel = {
  sides: [
    { id: "a", label: "A", status: "streaming", text: "" },
    { id: "b", label: "B", status: "streaming", text: "" },
  ],
  resolution: null,
};

describe("projectCompareLiveModel", () => {
  it("maps an inactive snapshot to null model, inactive, and unlocked", () => {
    const snapshot: CompareLiveSnapshot = {
      active: false,
      normalSendLocked: false,
      attachmentsAllowed: true,
      sessionKey: null,
      model: null,
      runIds: { a: null, b: null },
    };
    expect(projectCompareLiveModel(snapshot)).toEqual({
      compareModel: null,
      compareActive: false,
      compareSendLocked: false,
    });
  });

  it("maps an active snapshot to its model, active, and locked", () => {
    const snapshot: CompareLiveSnapshot = {
      active: true,
      normalSendLocked: true,
      attachmentsAllowed: false,
      sessionKey: "session-1",
      model: ACTIVE_MODEL,
      runIds: { a: "run-a", b: "run-b" },
    };
    expect(projectCompareLiveModel(snapshot)).toEqual({
      compareModel: ACTIVE_MODEL,
      compareActive: true,
      compareSendLocked: true,
    });
  });
});

describe("isCompareChatEventPayload", () => {
  it("accepts an object with a valid state token and rejects everything else", () => {
    expect(isCompareChatEventPayload({ state: "delta" })).toBe(true);
    expect(isCompareChatEventPayload({ state: "final" })).toBe(true);
    expect(isCompareChatEventPayload({ state: "aborted" })).toBe(true);
    expect(isCompareChatEventPayload({ state: "error" })).toBe(true);
    expect(isCompareChatEventPayload({ state: "bogus" })).toBe(false);
    expect(isCompareChatEventPayload(null)).toBe(false);
    expect(isCompareChatEventPayload("delta")).toBe(false);
    expect(isCompareChatEventPayload([])).toBe(false);
    expect(isCompareChatEventPayload({})).toBe(false);
  });
});

describe("bindCompareLive", () => {
  it("starts two concurrent chat.send calls, locks normal sends, and notifies onChange on metre-compare-start", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const target = new FakeTarget();
    const onChange = vi.fn();
    const handle = bindCompareLive({ target, rpc, onChange, createId: () => "abc" });

    target.dispatch("metre-compare-start", START_DETAIL);
    await flush();

    const sendCalls = rpc.callsFor("chat.send");
    expect(sendCalls).toHaveLength(2);
    expect(sendCalls).toContainEqual(
      expect.objectContaining({ sessionKey: "session-1", model: "model-a", idempotencyKey: "compare-abc-a" }),
    );
    expect(sendCalls).toContainEqual(
      expect.objectContaining({ sessionKey: "session-1", model: "model-b", idempotencyKey: "compare-abc-b" }),
    );
    expect(onChange).toHaveBeenCalled();
    expect(handle.getModelFields().compareSendLocked).toBe(true);
    expect(handle.getModelFields().compareActive).toBe(true);
  });

  it("ignores a malformed metre-compare-start detail with zero RPC calls", () => {
    const rpc = new FakeRpc();
    const target = new FakeTarget();
    const handle = bindCompareLive({ target, rpc, onChange: vi.fn() });

    target.dispatch("metre-compare-start", { sessionKey: "session-1" });
    target.dispatch("metre-compare-start", null);

    expect(rpc.calls).toHaveLength(0);
    expect(handle.getModelFields().compareActive).toBe(false);
  });

  it("streams delta/final chat events into the matching side via ingestGatewayEvent and ignores non-chat/malformed events", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const target = new FakeTarget();
    const handle = bindCompareLive({ target, rpc, onChange: vi.fn(), createId: () => "abc" });

    target.dispatch("metre-compare-start", START_DETAIL);
    await flush();

    // Ignored: wrong event name, and malformed/missing state.
    handle.ingestGatewayEvent({ event: "other", payload: { runId: "run-compare-abc-a", state: "delta", delta: "x" } });
    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-a", state: "bogus" } });
    handle.ingestGatewayEvent({ event: "chat", payload: null });

    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-a", state: "delta", delta: "你" } });
    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-b", state: "delta", delta: "Hi" } });
    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-a", state: "final", text: "你好" } });
    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-b", state: "final", text: "Hi there" } });

    const model = handle.getModelFields().compareModel;
    expect(model?.sides[0]).toEqual(expect.objectContaining({ id: "a", status: "complete", text: "你好" }));
    expect(model?.sides[1]).toEqual(expect.objectContaining({ id: "b", status: "complete", text: "Hi there" }));
  });

  it("resolves, unlocks normal sends, and invokes onResolved once both sides complete and compare-resolved is dispatched", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const target = new FakeTarget();
    const onResolved = vi.fn();
    const handle = bindCompareLive({ target, rpc, onChange: vi.fn(), onResolved, createId: () => "abc" });

    target.dispatch("metre-compare-start", START_DETAIL);
    await flush();
    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-a", state: "final", text: "A" } });
    handle.ingestGatewayEvent({ event: "chat", payload: { runId: "run-compare-abc-b", state: "final", text: "B" } });

    target.dispatch("compare-resolved", { resolution: { kind: "keep", sideId: "a" } });

    expect(onResolved).toHaveBeenCalledWith(
      expect.objectContaining({ resolution: { kind: "keep", sideId: "a" }, keptSide: "a", sessionKey: "session-1" }),
    );
    expect(handle.getModelFields().compareSendLocked).toBe(false);
    expect(handle.getModelFields().compareModel?.resolution).toEqual({ kind: "keep", sideId: "a" });
  });

  it("aborts the named side via metre-compare-abort, aborts both on an empty detail, and metre-compare-reset clears compareModel back to null", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    rpc.setHandler("chat.abort", async () => ({}));
    const target = new FakeTarget();
    const handle = bindCompareLive({ target, rpc, onChange: vi.fn(), createId: () => "abc" });

    target.dispatch("metre-compare-start", START_DETAIL);
    await flush();

    target.dispatch("metre-compare-abort", { sideId: "a" });
    await flush();
    expect(rpc.callsFor("chat.abort")).toHaveLength(1);
    expect(handle.getModelFields().compareModel?.sides[0]).toEqual(expect.objectContaining({ id: "a", status: "error" }));

    target.dispatch("metre-compare-abort", {});
    await flush();
    // Side "a" is already terminal (no-op); side "b" was still streaming, so exactly one more abort call lands.
    expect(rpc.callsFor("chat.abort")).toHaveLength(2);
    expect(handle.getModelFields().compareModel?.sides[1]).toEqual(expect.objectContaining({ id: "b", status: "error" }));

    target.dispatch("metre-compare-reset");
    expect(handle.getModelFields().compareModel).toBeNull();
    expect(handle.getModelFields().compareActive).toBe(false);
  });

  it("dispose() removes all four listeners and stops notifying onChange", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("chat.send", async (params) => ({ runId: `run-${params?.idempotencyKey}` }));
    const target = new FakeTarget();
    const onChange = vi.fn();
    const handle = bindCompareLive({ target, rpc, onChange, createId: () => "abc" });

    expect(target.listenerCount("compare-resolved")).toBe(1);
    expect(target.listenerCount("metre-compare-start")).toBe(1);
    expect(target.listenerCount("metre-compare-abort")).toBe(1);
    expect(target.listenerCount("metre-compare-reset")).toBe(1);

    handle.dispose();

    expect(target.listenerCount("compare-resolved")).toBe(0);
    expect(target.listenerCount("metre-compare-start")).toBe(0);
    expect(target.listenerCount("metre-compare-abort")).toBe(0);
    expect(target.listenerCount("metre-compare-reset")).toBe(0);

    onChange.mockClear();
    target.dispatch("metre-compare-start", START_DETAIL);
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });
});

it("does not turn an invalid side into a request to abort both answers", async () => {
  const rpc = new FakeRpc();
  rpc.setHandler("chat.send", async (params) => ({ runId: params?.idempotencyKey }));
  rpc.setHandler("chat.abort", async () => ({}));
  const target = new FakeTarget();
  const handle = bindCompareLive({ target, rpc, onChange: vi.fn(), createId: () => "abc" });
  target.dispatch("metre-compare-start", START_DETAIL);
  await flush();
  for (const sideId of ["c", "", null, undefined]) {
    target.dispatch("metre-compare-abort", { sideId });
  }
  await flush();
  expect(rpc.callsFor("chat.abort")).toHaveLength(0);
  expect(handle.getModelFields().compareModel?.sides.map((side) => side.status))
    .toEqual(["streaming", "streaming"]);
  handle.dispose();
});
