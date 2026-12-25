// K6-15 host adapter tests: store convergence, one-shot delivery, title.
import { describe, expect, it, vi } from "vitest";
import type { ApplicationGateway } from "../../app/gateway.ts";
import { decideRunNotifyOwner, type RunNotifyGlobalTarget } from "./run-notify-global.ts";
import {
  applyRunNotifyTitle,
  createRunNotifyStore,
  createRunNotifyPageLifetime,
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

describe("page-lifetime run delivery", () => {
  it("announces distinct runs with the same reply once each", () => {
    let clock = 1000000;
    const deliver = vi.fn();
    const nudge = vi.fn();
    const host = startRunNotifyHost(createRunNotifyStore(), {
      now: () => clock,
      isVisible: () => false,
      deliver,
      nudge,
    });
    try {
      for (const runId of ["first", "second"]) {
        host.handleGatewayEvent("agent", {
          sessionKey: KEY,
          runId,
          stream: "lifecycle",
          data: { phase: "start" },
        });
        clock += 61000;
        const final = { sessionKey: KEY, runId, state: "final", message: { content: "same" } };
        host.handleGatewayEvent("chat", final);
        host.handleGatewayEvent("chat", final);
      }
      expect(deliver).toHaveBeenCalledTimes(2);
      expect(nudge).toHaveBeenCalledTimes(2);
    } finally {
      host.dispose();
    }
  });

  it("does not revive an already viewed terminal after navigation", () => {
    let current = KEY;
    const store = createRunNotifyStore();
    const nudge = vi.fn();
    const host = startRunNotifyHost(store, {
      isVisible: () => true,
      getCurrentSession: () => current,
      nudge,
    });
    try {
      host.handleGatewayEvent("agent", {
        sessionKey: KEY,
        runId: "viewed",
        stream: "lifecycle",
        data: { phase: "start" },
      });
      const final = { sessionKey: KEY, runId: "viewed", state: "final" };
      host.handleGatewayEvent("chat", final);
      expect(store.snapshot().marks[KEY]).toBeUndefined();
      current = "";
      host.handleGatewayEvent("chat", final);
      expect(store.snapshot().marks[KEY]).toBeUndefined();
      expect(nudge).not.toHaveBeenCalled();
    } finally {
      host.dispose();
    }
  });
});

describe("page owner", () => {
  it("settles a 91s recovered run on cold Settings before any chat pane, once", () => {
    const target = new EventTarget() as EventTarget & RunNotifyGlobalTarget;
    target.document = document;
    const doc = new EventTarget() as EventTarget & Pick<Document, "hidden">;
    Object.defineProperty(doc, "hidden", { value: true });
    const store = createRunNotifyStore();
    const lifetime = createRunNotifyPageLifetime(store, target, doc);
    const offEvents = vi.fn();
    const gateway = {
      connection: { gatewayUrl: "mock", token: "", password: "" },
      subscribe: vi.fn(() => () => {}),
      subscribeEvents: vi.fn(() => offEvents),
    };
    const deliver = vi.fn();
    const now = 1_000_000;
    const options = { gateway, deliver, nudge: vi.fn(), now: () => now };
    const stop = lifetime.start(options);
    const detail = {
      sessionKey: KEY,
      runId: "offline",
      outcome: "done",
      text: "好啦",
      startedAt: now - 91_000,
    };
    const recover = () => target.dispatchEvent(new CustomEvent("pinkie:run-recovered", { detail }));
    try {
      expect(gateway.subscribeEvents).not.toHaveBeenCalled();
      decideRunNotifyOwner(target);
      expect(gateway.subscribeEvents).toHaveBeenCalledOnce();
      recover();
      expect(applyRunNotifyTitle("Super Pinkie", store.snapshot().titlePrefix)).toBe(
        "✓ Super Pinkie",
      );
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(deliver.mock.calls[0]?.[0]?.sessionKey).toBe(KEY);
      const pane = lifetime.attach(options, {
        currentSession: () => KEY,
        active: () => true,
        checkAsk: vi.fn(),
      });
      expect(pane).not.toBeNull();
      recover();
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(gateway.subscribeEvents).toHaveBeenCalledOnce();
      pane?.detach();
    } finally {
      stop();
      lifetime.dispose();
    }
    expect(offEvents).toHaveBeenCalledOnce();
  });

  it("does not subscribe behind a retained legacy owner", () => {
    const target = new EventTarget() as EventTarget & RunNotifyGlobalTarget;
    target["__pinkieRunNotify"] = {};
    decideRunNotifyOwner(target);
    const lifetime = createRunNotifyPageLifetime(createRunNotifyStore(), target, document);
    const gateway = {
      connection: { gatewayUrl: "mock", token: "", password: "" },
      subscribe: vi.fn(() => () => {}),
      subscribeEvents: vi.fn(() => () => {}),
    };
    const stop = lifetime.start({ gateway });
    try {
      expect(
        lifetime.attach(
          { gateway },
          { currentSession: () => KEY, active: () => true, checkAsk: vi.fn() },
        ),
      ).toBeNull();
      expect(gateway.subscribeEvents).not.toHaveBeenCalled();
    } finally {
      stop();
      lifetime.dispose();
    }
  });

  it("keeps one subscription during route changes, distinct unread runs, and cleans replacement", () => {
    const target = new EventTarget() as EventTarget & RunNotifyGlobalTarget;
    target.document = document;
    decideRunNotifyOwner(target);
    const doc = new EventTarget() as EventTarget & Pick<Document, "hidden">;
    Object.defineProperty(doc, "hidden", { value: false });
    const store = createRunNotifyStore();
    const lifetime = createRunNotifyPageLifetime(store, target, doc);
    const subscriptions = new Set<Parameters<ApplicationGateway["subscribeEvents"]>[0]>();
    const gateway = {
      connection: { gatewayUrl: "mock", token: "", password: "" },
      subscribe: vi.fn(() => () => {}),
      subscribeEvents: vi.fn((handler: Parameters<ApplicationGateway["subscribeEvents"]>[0]) => {
        subscriptions.add(handler);
        return () => {
          subscriptions.delete(handler);
        };
      }),
    };
    let clock = 1000000;
    const deliver = vi.fn();
    const nudge = vi.fn();
    const pane = { currentSession: () => KEY, active: () => true, checkAsk: vi.fn() };
    const options = { gateway, now: () => clock, deliver, nudge };
    const feed = (event: string, payload: unknown) =>
      subscriptions.forEach((fn) => fn({ event, payload } as Parameters<typeof fn>[0]));
    try {
      const first = lifetime.attach(options, pane)!;
      const second = lifetime.attach(options, pane)!;
      expect(subscriptions.size).toBe(1);
      feed("agent", {
        sessionKey: KEY,
        runId: "one",
        stream: "lifecycle",
        data: { phase: "start" },
      });
      expect(store.snapshot().marks[KEY]).toBe("running");
      first.detach();
      second.detach();
      clock += 61000;
      feed("chat", { sessionKey: KEY, runId: "one", state: "final" });
      expect(store.snapshot().marks[KEY]).toBe("unread");
      const third = lifetime.attach(options, pane)!;
      expect(store.snapshot().marks[KEY]).toBeUndefined();
      expect(gateway.subscribeEvents).toHaveBeenCalledTimes(1);
      third.detach();
      feed("chat", { sessionKey: KEY, runId: "one", state: "final" });
      expect(store.snapshot().marks[KEY]).toBeUndefined();
      feed("agent", {
        sessionKey: KEY,
        runId: "two",
        stream: "lifecycle",
        data: { phase: "start" },
      });
      expect(store.snapshot().marks[KEY]).toBe("running");
      const replacementUnsubscribe = vi.fn();
      const replacement = {
        ...gateway,
        subscribeEvents: vi.fn(() => replacementUnsubscribe),
      };
      lifetime.attach({ ...options, gateway: replacement }, pane);
      expect(subscriptions.size).toBe(0);
      expect(store.snapshot().marks).toEqual({});
      expect(replacement.subscribeEvents).toHaveBeenCalledOnce();
      lifetime.dispose();
      expect(replacementUnsubscribe).toHaveBeenCalledOnce();
    } finally {
      lifetime.dispose();
    }
    expect(subscriptions.size).toBe(0);
  });
});
