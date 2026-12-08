/* @vitest-environment jsdom */
// K6: native wiring of `laolao-queue-steer.js` (no document listeners, no globals).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNativeQueueSteer,
  isLegacyQueueSteerInstalled,
  lazyQueueRecoveryBridge,
  notifyQueueSteer,
} from "./queue-steer-native.ts";

function makePane(state: Record<string, unknown>) {
  const pane = document.createElement("div") as HTMLElement & {
    state: Record<string, unknown>;
    requestUpdate: () => void;
  };
  pane.state = { sessionKey: "agent:main:main", chatQueue: [], ...state };
  pane.requestUpdate = vi.fn();
  return pane;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("queue-steer native wiring", () => {
  it("detects the legacy injection", () => {
    expect(isLegacyQueueSteerInstalled({})).toBe(false);
    expect(isLegacyQueueSteerInstalled({ __laolaoQueueSteer: { steerQueued() {} } })).toBe(true);
  });

  it("exposes the toggle view for included sessions and toggles it", () => {
    const notify = vi.fn();
    const pane = makePane({ chatRunId: "run-1" });
    const native = createNativeQueueSteer(pane, { scope: { __laolaoToast: notify } });
    expect(native.view()?.mode).toBe("steer");
    native.view()?.onToggle();
    expect(native.view()?.mode).toBe("queue");
    expect(pane.requestUpdate).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("已切换为本轮结束后发送。");
  });

  it("stands down for non-included sessions and while the legacy injection runs", () => {
    const metre = createNativeQueueSteer(makePane({ sessionKey: "agent:metre:main" }), {
      scope: {},
    });
    expect(metre.view()).toBeNull();
    expect(metre.steer("q1")).toBe(false);

    const legacyScope = { __laolaoQueueSteer: {} };
    const legacy = createNativeQueueSteer(makePane({ chatRunId: "run-1" }), {
      scope: legacyScope,
    });
    expect(legacy.view()).toBeNull();
    expect(legacy.steer("q1")).toBe(false);
  });

  it("steers the busy send's queue item in steer mode, not in queue mode", async () => {
    vi.useFakeTimers();
    const steer = vi.fn(async () => ({ status: "ok" }));
    const pane = makePane({ chatRunId: "run-1", steerQueuedChatMessage: steer });
    const native = createNativeQueueSteer(pane, { scope: {} });

    native.beforeSend("follow up");
    pane.state.chatQueue = [{ id: "a", text: "follow up", sendAttempts: 0 }];
    await vi.advanceTimersByTimeAsync(0);
    expect(steer).toHaveBeenCalledWith("a");

    native.view()?.onToggle();
    native.beforeSend("later");
    pane.state.chatQueue = [{ id: "b", text: "later", sendAttempts: 0 }];
    await vi.advanceTimersByTimeAsync(1000);
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it("routes the row Steer button through the controller", async () => {
    const steer = vi.fn(async () => ({ status: "accepted" }));
    const pane = makePane({
      chatRunId: "run-1",
      chatQueue: [{ id: "q1", text: "x", sendAttempts: 0 }],
      steerQueuedChatMessage: steer,
    });
    const native = createNativeQueueSteer(pane, { scope: {} });
    expect(native.steer("q1")).toBe(true);
    await vi.waitFor(() => expect(steer).toHaveBeenCalledWith("q1"));
  });

  it("resolves the recovery bridge at call time", async () => {
    const scope: Record<string, unknown> = {};
    const bridge = lazyQueueRecoveryBridge(scope);
    expect(bridge.isDelivered?.({ id: "a" }, [])).toBe(false);
    expect(await bridge.pruneDelivered?.(document.createElement("div"))).toEqual([]);
    const prune = vi.fn(async () => ["a"]);
    scope["__laolaoQueueRecovery"] = { isDelivered: () => true, pruneDelivered: prune };
    expect(bridge.isDelivered?.({ id: "a" }, [])).toBe(true);
    expect(await bridge.pruneDelivered?.(document.createElement("div"))).toEqual(["a"]);
  });

  it("notifies through __laolaoToast, else the laolao:toast event", () => {
    const toast = vi.fn();
    notifyQueueSteer("a", { __laolaoToast: toast });
    expect(toast).toHaveBeenCalledWith("a");

    const target = new EventTarget();
    const heard = vi.fn();
    target.addEventListener("laolao:toast", (event) =>
      heard((event as CustomEvent<{ message: string }>).detail.message),
    );
    notifyQueueSteer("b", target);
    expect(heard).toHaveBeenCalledWith("b");
  });
});
