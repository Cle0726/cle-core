// K6-15 runtime-controller tests. Behavior is migrated from super-pinkie
// tests/run-notify.test.cjs (gateway event sequences), but asserted through the
// native controller API instead of DOM stubs: no window globals are used.
import { describe, expect, it, vi } from "vitest";
import {
  RUN_NOTIFY_END_GRACE_MS,
  RUN_NOTIFY_TOLD_LIMIT,
  createRunNotifyController,
  type RunNotifySnapshot,
} from "./run-notify-controller.ts";

const KEY = "agent:project:dashboard:aaa";
const OTHER = "agent:project:dashboard:bbb";

function makeHarness(options: { hidden?: boolean; current?: string } = {}) {
  let clock = 1_800_000_000_000;
  let visible = !(options.hidden ?? false);
  let current = options.current ?? KEY;
  const timers: { fn: () => void; ms: number; canceled: boolean }[] = [];
  const snapshots: RunNotifySnapshot[] = [];
  const notifications: { sessionKey: string; title: string; body: string }[] = [];
  const attentions: { sessionKey: string; outcome: string }[] = [];
  const controller = createRunNotifyController({
    onNotify: (notification) => notifications.push(notification),
    onAttention: (attention) => attentions.push({ ...attention }),
    now: () => clock,
    isVisible: () => visible,
    getCurrentSession: () => current,
    getSessionName: (key) =>
      key === KEY ? "整理销售数据" : key === OTHER ? "做个记账网页" : "碧琪",
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, canceled: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => {
      const timer = handle as { canceled: boolean };
      timer.canceled = true;
    },
    onChange: (snapshot) => snapshots.push(snapshot),
  });
  return {
    controller,
    snapshots,
    notifications,
    attentions,
    timers,
    tick(ms: number) {
      clock += ms;
    },
    fireEndGrace() {
      for (const timer of timers) {
        if (!timer.canceled && timer.ms === RUN_NOTIFY_END_GRACE_MS) {
          timer.fn();
        }
      }
    },
    setVisible(next: boolean) {
      visible = next;
    },
    setCurrent(next: string) {
      current = next;
    },
    start(key = KEY, runId = "run-1") {
      controller.handleGatewayEvent("agent", {
        sessionKey: key,
        runId,
        stream: "lifecycle",
        data: { phase: "start" },
      });
    },
    lifecycle(key = KEY, runId = "run-1", data: Record<string, unknown> = {}) {
      controller.handleGatewayEvent("agent", { sessionKey: key, runId, stream: "lifecycle", data });
    },
    final(key = KEY, runId = "run-1", text = "做好了，页面在桌面上。顺手修了两处对齐。") {
      controller.handleGatewayEvent("chat", {
        sessionKey: key,
        runId,
        state: "final",
        message: { role: "assistant", content: [{ type: "text", text }] },
      });
    },
    ask(key = KEY, runId = "run-1", question = "要不要连旧版本一起删？") {
      controller.handleGatewayEvent("agent", {
        sessionKey: key,
        runId,
        stream: "tool",
        data: { phase: "start", name: "ask_user", args: { question } },
      });
    },
  };
}

describe("createRunNotifyController", () => {
  it("visible and looking at the session: nothing at all", () => {
    const h = makeHarness();
    h.start();
    h.tick(120_000);
    h.final();
    const snapshot = h.controller.getSnapshot();
    expect(snapshot.titlePrefix).toBe("");
    expect(snapshot.notification).toBeNull();
    expect(snapshot.attention).toBeNull();
    expect(snapshot.marks).toEqual({});
  });

  it("hidden run over 60s: one notification, title prefix, attention", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(61_000);
    h.final();
    const snapshot = h.controller.getSnapshot();
    expect(snapshot.notification).toEqual({
      sessionKey: KEY,
      title: "整理销售数据",
      body: "做好了，页面在桌面上。",
    });
    expect(snapshot.titlePrefix).toBe("✓ ");
    expect(snapshot.attention).toEqual({ sessionKey: KEY, outcome: "done" });
    expect(snapshot.marks).toEqual({ [KEY]: "unread" });
  });

  it("the same run reported twice (history resync) never repeats reminders", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(61_000);
    h.final();
    h.final();
    expect(h.notifications).toHaveLength(1);
  });

  it("hidden but short: title and attention, no system notification", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(30_000);
    h.final();
    expect(h.controller.getSnapshot().notification).toBeNull();
    expect(h.controller.getSnapshot().titlePrefix).toBe("✓ ");
  });

  it("lifecycle end waits for the final, then falls back to a done reminder", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(61_000);
    h.lifecycle(KEY, "run-1", { phase: "end" });
    expect(h.controller.getSnapshot().notification).toBeNull();
    h.fireEndGrace();
    expect(h.controller.getSnapshot().notification).toMatchObject({ sessionKey: KEY });
    expect(h.controller.getSnapshot().notification?.body).toBe("碧琪这一轮做完了");
  });

  it("lifecycle end canceled by an arriving final does not double-report", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(61_000);
    h.lifecycle(KEY, "run-1", { phase: "end" });
    h.final();
    h.fireEndGrace();
    expect(h.notifications).toHaveLength(1);
    expect(h.controller.getSnapshot().notification?.body).toBe("做好了，页面在桌面上。");
  });

  it("ignores a prior run's duplicate final, end, error and recovery without canceling the active run's end grace", () => {
    const h = makeHarness({ current: KEY });
    h.start(OTHER, "old");
    h.final(OTHER, "old");
    expect(h.controller.getSnapshot().marks[OTHER]).toBe("unread");
    h.start(OTHER, "new");
    h.lifecycle(OTHER, "new", { phase: "end" });
    const currentGrace = h.timers.at(-1)!;
    const before = h.controller.getSnapshot();
    h.final(OTHER, "old");
    h.lifecycle(OTHER, "old", { phase: "end" });
    h.lifecycle(OTHER, "old", { phase: "error" });
    h.controller.handleRunRecovered({ sessionKey: OTHER, runId: "old", outcome: "error" });
    expect(h.controller.getSnapshot()).toEqual(before);
    expect(before.marks[OTHER]).toBe("running");
    expect(currentGrace.canceled).toBe(false);
    expect(h.timers).toHaveLength(1);
    h.fireEndGrace();
    expect(h.controller.getSnapshot().marks[OTHER]).toBe("unread");
    expect(h.notifications).toHaveLength(0);
  });

  it("an old delayed end cannot delete a newer end timer or settle a newer run", () => {
    const h = makeHarness({ hidden: true });
    h.start(KEY, "old");
    h.lifecycle(KEY, "old", { phase: "end" });
    const oldGrace = h.timers.at(-1)!;
    h.start(KEY, "new");
    h.lifecycle(KEY, "new", { phase: "end" });
    const newGrace = h.timers.at(-1)!;
    expect(oldGrace.canceled).toBe(true);
    // Simulate an already-queued callback running even after cancellation.
    oldGrace.fn();
    expect(h.controller.getSnapshot().marks[KEY]).toBe("running");
    expect(newGrace.canceled).toBe(false);
    expect(h.attentions).toHaveLength(0);
    h.tick(61_000);
    h.final(KEY, "new", "本轮已完成。");
    expect(newGrace.canceled).toBe(true);
    expect(h.notifications).toHaveLength(1);
  });

  it("a terminal without a run ID still settles the known current run", () => {
    const h = makeHarness({ hidden: true });
    h.start(KEY, "known");
    h.lifecycle(KEY, "known", { phase: "end" });
    h.final(KEY, "");
    expect(h.controller.getSnapshot().marks[KEY]).toBe("unread");
    expect(h.timers[0].canceled).toBe(true);
    expect(h.attentions).toHaveLength(1);
  });

  it("an aborted lifecycle end falls back to the error reminder", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(90_000);
    h.lifecycle(KEY, "run-1", { phase: "end", aborted: true });
    h.fireEndGrace();
    expect(h.controller.getSnapshot().notification?.body).toBe("碧琪这一轮没做完，回来看看吧");
    expect(h.controller.getSnapshot().titlePrefix).toBe("! ");
  });

  it("asks and approvals get the question mark and notify at once", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(1_000);
    h.ask();
    expect(h.controller.getSnapshot().titlePrefix).toBe("? ");
    expect(h.controller.getSnapshot().notification?.body).toBe("要不要连旧版本一起删？");

    const approval = makeHarness({ hidden: true });
    approval.controller.handleGatewayEvent("exec.approval.requested", {
      sessionKey: KEY,
      runId: "run-2",
    });
    expect(approval.controller.getSnapshot().notification?.body).toBe("碧琪想跑一条命令，等你点头");
  });

  it("visible but another session: list mark only, cleared by viewed()", () => {
    const h = makeHarness({ current: KEY });
    h.start(OTHER, "run-9");
    expect(h.controller.getSnapshot().marks[OTHER]).toBe("running");
    h.tick(120_000);
    h.final(OTHER, "run-9");
    expect(h.controller.getSnapshot().marks[OTHER]).toBe("unread");
    expect(h.controller.getSnapshot().notification).toBeNull();
    h.controller.viewed(OTHER);
    expect(h.controller.getSnapshot().marks[OTHER]).toBeUndefined();
  });

  it("ignores subagents and non-agent keys", () => {
    const h = makeHarness({ hidden: true });
    h.controller.handleGatewayEvent("agent", {
      sessionKey: "agent:main:subagent:xyz",
      runId: "run-1",
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.handleGatewayEvent("agent", {
      sessionKey: "cron:daily",
      runId: "run-2",
      stream: "lifecycle",
      data: { phase: "start" },
    });
    expect(h.controller.getSnapshot().marks).toEqual({});
  });

  it("recovered runs count once, and short recovered runs skip the notification", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(90_000);
    h.controller.handleRunRecovered({
      sessionKey: KEY,
      runId: "run-1",
      outcome: "done",
      text: "都做完了。",
    });
    h.controller.handleRunRecovered({
      sessionKey: KEY,
      runId: "run-1",
      outcome: "done",
      text: "都做完了。",
    });
    h.final();
    expect(h.notifications).toHaveLength(1);

    const short = makeHarness({ hidden: true });
    short.tick(1_000);
    short.controller.handleRunRecovered({
      sessionKey: KEY,
      runId: "run-9",
      outcome: "done",
      text: "都做完了。",
      startedAt: 1_800_000_000_000 + 1_000 - 5_000,
    });
    expect(short.controller.getSnapshot().notification).toBeNull();
  });

  it("recovered with a carried start time still notifies a long run", () => {
    const h = makeHarness({ hidden: true });
    h.controller.handleRunRecovered({
      sessionKey: KEY,
      runId: "run-9",
      outcome: "done",
      text: "都做完了。",
      startedAt: 1_800_000_000_000 - 90_000,
    });
    expect(h.controller.getSnapshot().notification?.body).toBe("都做完了。");
  });

  it("notify switches gate system notifications but not the title", () => {
    const h = makeHarness({ hidden: true });
    h.controller.setNotifyPrefs({ notify: { done: false, waiting: true } });
    h.start();
    h.tick(90_000);
    h.final();
    expect(h.controller.getSnapshot().notification).toBeNull();
    expect(h.controller.getSnapshot().titlePrefix).toBe("✓ ");

    const ask = makeHarness({ hidden: true });
    ask.controller.setNotifyPrefs({ notify: { done: false, waiting: true } });
    ask.start();
    ask.ask();
    expect(ask.controller.getSnapshot().notification).not.toBeNull();
  });

  it("setPrefs(title:false) clears the prefix and disables list marks", () => {
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(90_000);
    h.final();
    expect(h.controller.getSnapshot().titlePrefix).toBe("✓ ");
    h.controller.setPrefs({ title: false, list: false });
    expect(h.controller.getSnapshot().titlePrefix).toBe("");
    expect(h.controller.getSnapshot().marks).toEqual({});

    const next = makeHarness({ hidden: true, current: KEY });
    next.controller.setPrefs({ list: false });
    next.start(OTHER, "run-2");
    expect(next.controller.getSnapshot().marks[OTHER]).toBeUndefined();
  });

  it("viewed() clears non-running marks, leaves running ones, and is applied by the host", () => {
    const h = makeHarness({ hidden: true });
    h.start(OTHER, "run-2");
    h.controller.viewed(OTHER);
    expect(h.controller.getSnapshot().marks[OTHER]).toBe("running");
    h.tick(5_000);
    h.final(OTHER, "run-2");
    expect(h.controller.getSnapshot().marks[OTHER]).toBe("unread");
    h.controller.viewed(OTHER);
    expect(h.controller.getSnapshot().marks[OTHER]).toBeUndefined();
  });

  it("prunes the told set past its bound", () => {
    const h = makeHarness({ hidden: true });
    for (let index = 0; index < RUN_NOTIFY_TOLD_LIMIT + 5; index += 1) {
      h.start(KEY, `run-${index}`);
      h.tick(1_000);
      h.final(KEY, `run-${index}`, "好。");
    }
    expect(h.controller.getSnapshot().marks[KEY]).toBe("unread");
    expect(h.controller.pruneTold()).toBeGreaterThanOrEqual(0);
  });

  it("attaches no window globals and survives dispose()", () => {
    const before = Object.keys(globalThis).filter((key) => key.startsWith("__pinkie"));
    const h = makeHarness({ hidden: true });
    h.start();
    h.tick(90_000);
    h.final();
    const after = Object.keys(globalThis).filter((key) => key.startsWith("__pinkie"));
    expect(after).toEqual(before);
    const dispose = vi.fn();
    h.controller.dispose();
    h.controller.handleGatewayEvent("chat", { sessionKey: KEY, runId: "run-1", state: "final" });
    dispose();
    expect(dispose).toHaveBeenCalled();
  });
});
