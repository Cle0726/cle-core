// K6-15 host adapter tests: store convergence, one-shot delivery, title.
import { describe, expect, it, vi } from "vitest";
import {
  applyRunNotifyTitle,
  createRunNotifyStore,
  startRunNotifyHost,
} from "./run-notify-host.ts";

const KEY = "agent:project:dashboard:aaa";

describe("run-notify store", () => {
  it("starts empty and publishes marks + title prefix to subscribers", () => {
    const store = createRunNotifyStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.snapshot()).toEqual({ marks: {}, titlePrefix: "" });
    store.publish({
      marks: { [KEY]: "unread" },
      titlePrefix: "✓ ",
      attention: null,
      notification: null,
    });
    expect(store.snapshot()).toEqual({ marks: { [KEY]: "unread" }, titlePrefix: "✓ " });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.publish({
      marks: { [KEY]: "attention" },
      titlePrefix: "! ",
      attention: null,
      notification: null,
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("drops marks whose value is undefined and skips no-op publishes", () => {
    const store = createRunNotifyStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.publish({
      marks: { [KEY]: undefined as never },
      titlePrefix: "",
      attention: null,
      notification: null,
    });
    expect(store.snapshot().marks).toEqual({});
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("startRunNotifyHost", () => {
  it("feeds gateway events through the controller into the store", () => {
    const store = createRunNotifyStore();
    const delivered = vi.fn();
    const nudged = vi.fn();
    const host = startRunNotifyHost(store, {
      isVisible: () => false,
      getCurrentSession: () => KEY,
      getSessionName: () => "整理销售数据",
      deliver: delivered,
      nudge: nudged,
    });
    host.controller.handleGatewayEvent("agent", {
      sessionKey: KEY,
      runId: "run-1",
      stream: "lifecycle",
      data: { phase: "start" },
    });
    expect(store.snapshot().marks[KEY]).toBe("running");
    host.controller.handleGatewayEvent("chat", {
      sessionKey: KEY,
      runId: "run-1",
      state: "final",
      message: { content: "做好了。" },
    });
    expect(store.snapshot().titlePrefix).toBe("✓ ");
    expect(delivered).toHaveBeenCalledTimes(0); // short run: no system notification
    expect(nudged).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  it("delivers exactly one system notification for a long hidden run", () => {
    let clock = 1_000_000;
    const store = createRunNotifyStore();
    const delivered = vi.fn();
    const host = startRunNotifyHost(store, {
      isVisible: () => false,
      getCurrentSession: () => "",
      getSessionName: () => "整理销售数据",
      now: () => clock,
      deliver: delivered,
      nudge: vi.fn(),
    });
    host.controller.handleGatewayEvent("agent", {
      sessionKey: KEY,
      runId: "run-1",
      stream: "lifecycle",
      data: { phase: "start" },
    });
    clock += 61_000;
    host.controller.handleGatewayEvent("chat", {
      sessionKey: KEY,
      runId: "run-1",
      state: "final",
      message: { content: "做好了。" },
    });
    host.controller.handleGatewayEvent("chat", {
      sessionKey: KEY,
      runId: "run-1",
      state: "final",
      message: { content: "做好了。" },
    });
    expect(delivered).toHaveBeenCalledTimes(1);
    expect(delivered).toHaveBeenCalledWith({
      sessionKey: KEY,
      title: "整理销售数据",
      body: "做好了。",
    });
    host.dispose();
  });
});

describe("applyRunNotifyTitle", () => {
  it("adds and strips the exact injection prefixes", () => {
    expect(applyRunNotifyTitle("碧琪", "✓ ")).toBe("✓ 碧琪");
    expect(applyRunNotifyTitle("✓ 碧琪", "! ")).toBe("! 碧琪");
    expect(applyRunNotifyTitle("? 碧琪", "")).toBe("碧琪");
  });
});
