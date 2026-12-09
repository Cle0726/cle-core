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

describe("run-notify host: K6-15b injection parity", () => {
  const startEvent = {
    sessionKey: KEY,
    runId: "run-1",
    stream: "lifecycle",
    data: { phase: "start" },
  };

  it("pulses a running session's mark on progress, throttled and short-lived", () => {
    let clock = 1_000_000;
    const timers: Array<() => void> = [];
    const store = createRunNotifyStore({
      setTimeout: (fn) => {
        timers.push(fn);
        return timers.length;
      },
    });
    const listener = vi.fn();
    store.subscribe(listener);
    const host = startRunNotifyHost(store, {
      isVisible: () => true,
      getCurrentSession: () => "",
      now: () => clock,
      nudge: vi.fn(),
    });
    host.handleGatewayEvent("agent", startEvent);
    expect(store.beats().size).toBe(0); // lifecycle events never pulse
    host.handleGatewayEvent("agent", { sessionKey: KEY, runId: "run-1", stream: "assistant" });
    expect(store.beats().has(KEY)).toBe(true);
    clock += 500;
    host.handleGatewayEvent("agent", { sessionKey: KEY, runId: "run-1", stream: "tool" });
    expect(timers).toHaveLength(1); // throttled: within 2 s
    timers.shift()?.();
    expect(store.beats().size).toBe(0);
    clock += 2_000;
    host.handleGatewayEvent("session.tool", { sessionKey: KEY, runId: "run-1", stream: "tool" });
    expect(store.beats().has(KEY)).toBe(true);
    expect(listener).toHaveBeenCalled();
    host.dispose();
  });

  it("never pulses a session that is not running", () => {
    const store = createRunNotifyStore({ setTimeout: () => 0 });
    expect(store.beat(KEY, 1)).toBe(false);
    expect(store.beats().size).toBe(0);
  });

  it("nudges the window with the run's outcome", () => {
    const nudged = vi.fn();
    const host = startRunNotifyHost(createRunNotifyStore(), {
      isVisible: () => false,
      getCurrentSession: () => "",
      deliver: vi.fn(),
      nudge: nudged,
    });
    host.handleGatewayEvent("agent", startEvent);
    host.handleGatewayEvent("agent", {
      sessionKey: KEY,
      runId: "run-1",
      stream: "lifecycle",
      data: { phase: "error" },
    });
    expect(nudged).toHaveBeenCalledWith("error");
    host.dispose();
  });

  it("opens the session when its web notification is clicked", () => {
    const created: Array<{
      title: string;
      click?: () => void;
      close: ReturnType<typeof vi.fn>;
    }> = [];
    class FakeNotification {
      static permission = "granted";
      close = vi.fn();
      constructor(title: string) {
        created.push({ title, close: this.close });
      }
      addEventListener(type: string, listener: () => void) {
        if (type === "click") {
          created[created.length - 1].click = listener;
        }
      }
    }
    vi.stubGlobal("Notification", FakeNotification);
    try {
      let clock = 1_000_000;
      const openSession = vi.fn();
      const host = startRunNotifyHost(createRunNotifyStore(), {
        isVisible: () => false,
        getCurrentSession: () => "",
        getSessionName: () => "整理销售数据",
        now: () => clock,
        nudge: vi.fn(),
        openSession,
      });
      host.handleGatewayEvent("agent", startEvent);
      clock += 61_000;
      host.handleGatewayEvent("chat", {
        sessionKey: KEY,
        runId: "run-1",
        state: "final",
        message: { content: "做好了。" },
      });
      expect(created).toHaveLength(1);
      expect(created[0].title).toBe("整理销售数据");
      created[0].click?.();
      expect(openSession).toHaveBeenCalledWith(KEY);
      expect(created[0].close).toHaveBeenCalledTimes(1);
      host.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
