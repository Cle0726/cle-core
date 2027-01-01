import { describe, expect, it, vi } from "vitest";
import { createRunStatusRuntime } from "./run-status-runtime.ts";

describe("run status runtime", () => {
  it("paints status transitions, not each raw token or unrelated gateway tick", async () => {
    const onChange = vi.fn();
    const runtime = createRunStatusRuntime({ request: async () => null, onChange });
    const sessionKey = "agent:main:live";
    await runtime.selectSession(sessionKey);
    onChange.mockClear();
    for (const stream of ["assistant", "thinking", "assistant"]) {
      for (let i = 0; i < 100; i++) {
        runtime.event({ event: "agent", payload: { sessionKey, stream, runId: "r" } });
        runtime.event({ event: "tick", payload: {} });
      }
    }
    expect(onChange).toHaveBeenCalledTimes(3);
    runtime.event({ event: "exec.approval.requested", payload: { sessionKey } });
    runtime.event({ event: "agent", payload: { sessionKey, stream: "assistant" } });
    expect(onChange).toHaveBeenCalledTimes(4);
    runtime.dispose();
  });

  it("keeps live status across tool bursts without a pane repaint per output fragment", async () => {
    const onChange = vi.fn();
    const runtime = createRunStatusRuntime({ request: async () => null, onChange });
    const sessionKey = "agent:main:one";
    await runtime.selectSession(sessionKey);
    onChange.mockClear();
    const tool = (phase: string, key = sessionKey) =>
      runtime.event({
        event: "agent",
        payload: { sessionKey: key, stream: "tool", runId: "r", data: { name: "exec", phase } },
      });
    tool("start");
    expect(onChange).toHaveBeenCalledOnce();
    onChange.mockClear();
    for (let i = 0; i < 50; i++) {
      tool("update");
    }
    tool("start", "agent:main:two");
    runtime.event({ event: "chat", payload: { sessionKey, state: "delta" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(runtime.backstage().status?.active).toBe(true);
    tool("result");
    expect(onChange).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it("uses gateway status and plan to describe the selected session", async () => {
    const request = vi.fn(async (method: string) =>
      method === "pinkie.run.status"
        ? { active: true }
        : {
            plan: {
              items: [
                { text: "一", status: "completed" },
                { text: "二", status: "in_progress" },
              ],
            },
          },
    );
    const runtime = createRunStatusRuntime({ request, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    expect(runtime.view(2000).text).toBe("在做第 2 步，共 2 步：二");
    expect(runtime.view(2000).actions.map((action) => action.id)).toEqual(["stop"]);
  });

  it("clears a removed plan but retains it if the plan request fails", async () => {
    let plan: unknown = {
      plan: {
        items: [
          { text: "准备", status: "completed" },
          { text: "旧计划", status: "in_progress" },
        ],
      },
    };
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.run.status") {
        return { active: true };
      }
      if (plan instanceof Error) {
        throw plan;
      }
      return plan;
    });
    const runtime = createRunStatusRuntime({ request, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    expect(runtime.view().text).toContain("旧计划");
    plan = new Error("unavailable");
    await runtime.refresh();
    expect(runtime.view().text).toContain("旧计划");
    plan = { plan: null };
    await runtime.refresh();
    expect(runtime.view().text).not.toContain("旧计划");
  });

  it("refreshes again when a status change occurs during an in-flight request", async () => {
    let finish!: (value: unknown) => void;
    let statusCalls = 0;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.run.status") {
        statusCalls += 1;
        if (statusCalls === 1) {
          return new Promise<unknown>((resolve) => {
            finish = resolve;
          });
        }
        return { active: true };
      }
      return { plan: null };
    });
    const runtime = createRunStatusRuntime({ request, onChange: () => {} });
    const first = runtime.selectSession("agent:main:one");
    const second = runtime.refresh();
    finish({ active: false });
    await Promise.all([first, second]);
    expect(statusCalls).toBe(2);
    expect(runtime.view().kind).toBe("plain");
  });

  it("accepts the legacy main alias without leaking events to a different selected session", async () => {
    const request = vi.fn(async () => null);
    const runtime = createRunStatusRuntime({ request, onChange: () => {} });
    await runtime.selectSession("main");
    expect(request).toHaveBeenCalledWith("pinkie.run.status", { sessionKey: "agent:main:main" });
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "main", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "main", stream: "assistant", data: { text: "fixture" } },
      },
      1200,
    );
    // Ordinary writing belongs to the process card, not a duplicate status bar.
    expect(runtime.view(1500).visible).toBe(false);
    expect(runtime.view(1500).text).toBe("碧琪在比划着回你…");
    expect(runtime.backstage(1500)).toMatchObject({
      key: "agent:main:main",
      status: { active: true },
    });
    await runtime.selectSession("agent:project:other");
    expect(runtime.view(1500).visible).toBe(false);
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "main", stream: "lifecycle", data: { phase: "end" } },
      },
      1600,
    );
    expect(runtime.view(2000).visible).toBe(false);
  });

  it("isolates sessions and ignores subagent and unrelated events", async () => {
    const runtime = createRunStatusRuntime({ request: async () => null, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "agent:main:two", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: "agent:main:one:subagent:x",
          stream: "lifecycle",
          data: { phase: "start" },
        },
      },
      1000,
    );
    expect(runtime.view(2000).visible).toBe(false);
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: "agent:main:one",
          stream: "tool",
          data: { phase: "start", name: "ask_user", args: { question: "确认？" } },
        },
      },
      1000,
    );
    expect(runtime.view(2000).text).toBe("确认？");
    await runtime.selectSession("agent:main:two");
    expect(runtime.view(2000).visible).toBe(false);
  });

  it("does not report an active run completed on disconnect", async () => {
    const runtime = createRunStatusRuntime({ request: async () => null, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "agent:main:one", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    runtime.connection(false);
    expect(runtime.view(2000).kind).toBe("offline");
    expect(runtime.view(2000).actions).toEqual([]);
  });

  it("counts each repeated disconnect notification as a new reconnect attempt", async () => {
    const runtime = createRunStatusRuntime({ request: async () => null, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "agent:main:one", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    await runtime.connection(false);
    expect(runtime.view(2000).text).toBe("连接断了，正在重连（第 1 次）");
    await runtime.connection(false);
    expect(runtime.view(2000).text).toBe("连接断了，正在重连（第 2 次）");
    await runtime.connection(false);
    expect(runtime.view(2000).text).toBe("连接断了，正在重连（第 3 次）");
  });

  it("preserves another session's live state until that session is selected", async () => {
    const runtime = createRunStatusRuntime({ request: async () => null, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: "agent:main:two",
          stream: "tool",
          data: { phase: "start", name: "ask_user", args: { question: "另一个会话？" } },
        },
      },
      1000,
    );
    expect(runtime.view(2000).visible).toBe(false);
    await runtime.selectSession("agent:main:two");
    expect(runtime.view(2000).text).toBe("另一个会话？");
  });

  it("reports recovery once only when the gateway confirms the run has finished", async () => {
    let active = true;
    const emit = vi.fn();
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.run.status") {
        return { active, runId: "run-1" };
      }
      if (method === "sessions.list") {
        return { sessions: [{ key: "agent:main:one", hasActiveRun: active }] };
      }
      if (method === "chat.history") {
        return { messages: [{ role: "assistant", content: "完成" }] };
      }
      return null;
    });
    const runtime = createRunStatusRuntime({ request, onChange: () => {}, emit });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: "agent:main:one",
          runId: "run-1",
          stream: "lifecycle",
          data: { phase: "start" },
        },
      },
      1000,
    );
    await runtime.connection(false);
    active = false;
    await runtime.connection(true);
    expect(emit).toHaveBeenCalledWith(
      "pinkie:run-recovered",
      expect.objectContaining({ sessionKey: "agent:main:one", runId: "run-1", text: "完成" }),
    );
    await runtime.connection(true);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("does not infer completion when both recovery requests fail", async () => {
    let failed = false;
    const emit = vi.fn();
    const runtime = createRunStatusRuntime({
      onChange: () => {},
      emit,
      request: async (method) => {
        if (failed) {
          throw new Error("offline");
        }
        return method === "pinkie.run.status" ? { active: true, runId: "r" } : null;
      },
    });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "agent:main:one", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    await runtime.connection(false);
    failed = true;
    await runtime.connection(true);
    expect(emit).not.toHaveBeenCalled();
  });

  it("uses the tool kind when describing an active command in metre mode", async () => {
    const runtime = createRunStatusRuntime({
      request: async () => null,
      onChange: () => {},
      metre: () => true,
    });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: "agent:main:one",
          stream: "tool",
          data: { phase: "start", name: "exec", args: { command: "cd app && pnpm install" } },
        },
      },
      1000,
    );
    expect(runtime.view(2000).text).toBe("正在安装");
  });

  it("asks with pinkie phrasing for an approval request outside metre mode", async () => {
    const runtime = createRunStatusRuntime({ request: async () => null, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "agent:main:one", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    runtime.event(
      { event: "exec.approval.requested", payload: { sessionKey: "agent:main:one" } },
      1000,
    );
    expect(runtime.view(2000).text).toBe("碧琪想跑一条命令，可以吗？");
  });

  it("asks with metre phrasing for an approval request in metre mode", async () => {
    const runtime = createRunStatusRuntime({
      request: async () => null,
      onChange: () => {},
      metre: () => true,
    });
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: { sessionKey: "agent:main:one", stream: "lifecycle", data: { phase: "start" } },
      },
      1000,
    );
    runtime.event(
      { event: "plugin.approval.requested", payload: { sessionKey: "agent:main:one" } },
      1000,
    );
    expect(runtime.view(2000).text).toBe("要跑一条命令，等你确认");
  });

  it("keeps a pending skip scoped to the session where it was clicked", async () => {
    let finishCancel!: () => void;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.reasoning.cancel") {
        return new Promise<void>((resolve) => {
          finishCancel = resolve;
        });
      }
      if (method === "pinkie.run.status") {
        return {
          active: true,
          review: { phase: "reviewing", requestId: "r" },
          selection: { workTier: "deep" },
        };
      }
      return null;
    });
    const runtime = createRunStatusRuntime({ request, onChange: () => {} });
    await runtime.selectSession("agent:main:one");
    const pending = runtime.skip();
    await runtime.selectSession("agent:main:two");
    finishCancel();
    await pending;
    expect(request).toHaveBeenCalledWith("pinkie.deepThink.disarm", {
      sessionKey: "agent:main:one",
    });
  });

  it("exposes a read-only backstage snapshot: connection and backend run state", async () => {
    const runtime = createRunStatusRuntime({
      request: async (method) => (method === "pinkie.run.status" ? { active: false } : null),
      onChange: () => {},
    });
    expect(runtime.backstage().status).toBeNull();
    await runtime.selectSession("agent:metre:one");
    expect(runtime.backstage()).toEqual({
      key: "agent:metre:one",
      conn: { online: true, attempt: 0 },
      status: { active: false },
    });
    runtime.event({
      event: "agent",
      payload: { sessionKey: "agent:metre:one", stream: "lifecycle", data: { phase: "start" } },
    });
    expect(runtime.backstage().status).toEqual({ active: true });
    await runtime.connection(false);
    expect(runtime.backstage().conn).toEqual({ online: false, attempt: 1 });
  });
});

type LegacyRunStatusTestState = {
  key: string;
  live: { active: boolean };
  status: { active?: boolean; runId?: string; review?: { phase: string } } | null;
  conn: { online: boolean; attempt: number };
  durations: Record<string, readonly number[] | undefined>;
};
type LegacyRunStatusTestApi = {
  readonly state: LegacyRunStatusTestState | null;
  refresh: () => Promise<void>;
};
const RUN_STATUS_KEY = "__pinkieRunStatus";
const runStatusWindow = window as Window & { [RUN_STATUS_KEY]?: LegacyRunStatusTestApi };

type NativeLegacyRunStatusTestApi = LegacyRunStatusTestApi & {
  render: (force?: boolean) => void;
  verifyAlive: (key?: string) => Promise<void>;
};
const nativeLegacyBridge = () => runStatusWindow[RUN_STATUS_KEY] as NativeLegacyRunStatusTestApi;
const bridgeSession = "agent:metre:one";
const startOldRun = (runtime: ReturnType<typeof createRunStatusRuntime>) =>
  runtime.event(
    {
      event: "agent",
      payload: {
        sessionKey: bridgeSession,
        runId: "run-a",
        stream: "lifecycle",
        data: { phase: "start" },
      },
    },
    Date.now() - 60_000,
  );

describe("retired run-status render and liveness compatibility", () => {
  it("renders only the active pane, emits its view and makes no gateway request", async () => {
    let active = "a";
    const request = vi.fn(async () => null);
    const changeA = vi.fn();
    const changeB = vi.fn();
    const emitA = vi.fn();
    const emitB = vi.fn();
    const a = createRunStatusRuntime({
      request,
      onChange: changeA,
      emit: emitA,
      metre: () => true,
      isActive: () => active === "a",
    });
    const b = createRunStatusRuntime({
      request,
      onChange: changeB,
      emit: emitB,
      metre: () => true,
      isActive: () => active === "b",
    });
    try {
      await Promise.all([a.selectSession(bridgeSession), b.selectSession(bridgeSession)]);
      startOldRun(b);
      active = "b";
      request.mockClear();
      changeA.mockClear();
      changeB.mockClear();
      const bridge = nativeLegacyBridge();
      bridge.render(true);
      expect(changeA).not.toHaveBeenCalled();
      expect(changeB).toHaveBeenCalledTimes(1);
      expect(emitA).not.toHaveBeenCalled();
      expect(emitB).toHaveBeenCalledWith(
        "pinkie:run-view",
        expect.objectContaining({
          key: bridgeSession,
          live: expect.objectContaining({ active: true }),
        }),
      );
      expect(request).not.toHaveBeenCalled();
      b.dispose();
      bridge.render();
      expect(changeB).toHaveBeenCalledTimes(1);
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  it("coalesces an active session verification, requires the exact false evidence and never checks foreign or offline sessions", async () => {
    let finish!: (value: unknown) => void;
    const request = vi.fn(async (method: string) => {
      if (method === "sessions.list") {
        return new Promise<unknown>((resolve) => {
          finish = resolve;
        });
      }
      return method === "pinkie.run.status" ? { active: true, runId: "run-a" } : null;
    });
    const runtime = createRunStatusRuntime({ request, onChange: () => {}, isActive: () => true });
    try {
      await runtime.selectSession(bridgeSession);
      startOldRun(runtime);
      const bridge = nativeLegacyBridge();
      request.mockClear();
      await bridge.verifyAlive("agent:metre:another");
      expect(request).not.toHaveBeenCalled();
      const first = bridge.verifyAlive();
      const second = bridge.verifyAlive(bridgeSession);
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith("sessions.list", { agentId: "metre", limit: 200 });
      finish({
        sessions: [{ key: bridgeSession }, { key: "agent:metre:another", hasActiveRun: false }],
      });
      await Promise.all([first, second]);
      expect(bridge.state?.live.active).toBe(true);

      const actual = bridge.verifyAlive();
      finish({ sessions: [{ key: bridgeSession, hasActiveRun: false }] });
      await actual;
      expect(bridge.state?.live.active).toBe(false);
      expect(runtime.view().kind).toBe("interrupted");
      await runtime.connection(false);
      request.mockClear();
      await bridge.verifyAlive();
      expect(request).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it("does not let an obsolete verification overwrite a different run or an inactive/replaced owner", async () => {
    let finish!: (value: unknown) => void;
    let active = true;
    const request = vi.fn(async (method: string) => {
      if (method === "sessions.list") {
        return new Promise<unknown>((resolve) => {
          finish = resolve;
        });
      }
      return method === "pinkie.run.status" ? { active: true, runId: "run-a" } : null;
    });
    const change = vi.fn();
    const runtime = createRunStatusRuntime({ request, onChange: change, isActive: () => active });
    try {
      await runtime.selectSession(bridgeSession);
      startOldRun(runtime);
      const bridge = nativeLegacyBridge();
      const recent = bridge.verifyAlive();
      runtime.event({
        event: "agent",
        payload: {
          sessionKey: bridgeSession,
          runId: "run-b",
          stream: "lifecycle",
          data: { phase: "start" },
        },
      });
      change.mockClear();
      finish({ sessions: [{ key: bridgeSession, hasActiveRun: false }] });
      await recent;
      expect(bridge.state?.live.active).toBe(true);
      expect(change).not.toHaveBeenCalled();

      startOldRun(runtime);
      const oldOwner = bridge.verifyAlive();
      active = false;
      change.mockClear();
      finish({ sessions: [{ key: bridgeSession, hasActiveRun: false }] });
      await oldOwner;
      expect(change).not.toHaveBeenCalled();
      active = true;
      expect(bridge.state?.live.active).toBe(true);

      const oldSession = bridge.verifyAlive();
      await runtime.selectSession("agent:metre:next");
      change.mockClear();
      finish({ sessions: [{ key: bridgeSession, hasActiveRun: false }] });
      await oldSession;
      expect(change).not.toHaveBeenCalled();
      expect(bridge.state?.key).toBe("agent:metre:next");

      await runtime.selectSession(bridgeSession);
      startOldRun(runtime);
      const displaced = bridge.verifyAlive();
      const replacement = { state: null, refresh: vi.fn(async () => {}) };
      runStatusWindow[RUN_STATUS_KEY] = replacement;
      change.mockClear();
      finish({ sessions: [{ key: bridgeSession, hasActiveRun: false }] });
      await displaced;
      expect(change).not.toHaveBeenCalled();
      expect(runtime.view().kind).not.toBe("interrupted");
      expect(runStatusWindow[RUN_STATUS_KEY]).toBe(replacement);
      request.mockClear();
      bridge.render();
      await bridge.verifyAlive();
      expect(request).not.toHaveBeenCalled();
      expect(change).not.toHaveBeenCalled();

      runtime.dispose();
      request.mockClear();
      bridge.render();
      await bridge.verifyAlive();
      expect(request).not.toHaveBeenCalled();
      expect(change).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
      delete runStatusWindow[RUN_STATUS_KEY];
    }
  });
});

describe("legacy run-status read-only bridge", () => {
  it("supports the screenshot driver's duration assignment and reset without sharing snapshots or persisting writes", async () => {
    const T0 = 1_800_000_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(T0);
    const storage = {
      getItem: vi.fn(() => '{"review":[60000,60000,60000]}'),
      setItem: vi.fn(),
    } as unknown as Storage;
    const runtime = createRunStatusRuntime({
      request: async (method) =>
        method === "pinkie.run.status" ? { active: true, review: { phase: "reviewing" } } : null,
      onChange: () => {},
      isActive: () => true,
      storage,
    });
    try {
      await runtime.selectSession(bridgeSession);
      expect(runtime.view(T0)).toMatchObject({ kind: "review", slow: false });
      const bridge = nativeLegacyBridge();
      const before = bridge.state!;
      // Exact direct-reader operations from run-status-shots.js lines 46 and 69.
      const d = bridge.state!.durations;
      const sample = [200, 200, 200];
      d.review = sample;
      sample[0] = 60_000;
      await bridge.refresh();
      expect(bridge.state!.durations.review).toEqual([200, 200, 200]);
      expect(before.durations.review).toEqual([60_000, 60_000, 60_000]);
      expect(runtime.view(T0 + 601)).toMatchObject({ kind: "review", tone: "slow", slow: true });
      expect(Object.isFrozen(bridge.state)).toBe(true);
      expect(Object.isFrozen(bridge.state!.live)).toBe(true);
      expect(Object.isFrozen(bridge.state!.durations.review)).toBe(true);
      for (const key of Object.keys(d)) {
        delete d[key];
      }
      expect(bridge.state!.durations).toEqual({});
      expect(runtime.view(T0 + 601)).toMatchObject({ kind: "review", slow: false });
      expect(storage.setItem).not.toHaveBeenCalled();

      // A captured handle can't change a subsequent session or another pane.
      await runtime.selectSession("agent:metre:new-session");
      expect(Reflect.set(d, "review", [10, 10, 10])).toBe(false);
      expect(bridge.state!.durations.review).toEqual([60_000, 60_000, 60_000]);
      expect(Reflect.set(bridge.state!.durations, "__proto__", [1])).toBe(false);
      expect(Reflect.set(bridge.state!.durations, "review", ["bad"])).toBe(false);
    } finally {
      runtime.dispose();
      now.mockRestore();
    }
  });

  it("does not persist synthetic history on a subsequent measured phase transition", async () => {
    const T0 = 1_800_000_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(T0);
    const setItem = vi.fn();
    const storage = {
      getItem: () => '{"review":[60000,60000,60000]}',
      setItem,
    } as unknown as Storage;
    let reviewing = true;
    const runtime = createRunStatusRuntime({
      request: async (method) =>
        method === "pinkie.run.status"
          ? { active: true, review: { phase: reviewing ? "reviewing" : "idle" } }
          : null,
      onChange: () => {},
      isActive: () => true,
      storage,
    });
    try {
      await runtime.selectSession(bridgeSession);
      expect(runtime.view(T0).kind).toBe("review");
      const bridge = nativeLegacyBridge();
      bridge.state!.durations.review = [200, 200, 200];
      reviewing = false;
      await bridge.refresh();
      expect(runtime.view(T0 + 2001).kind).not.toBe("review");
      expect(setItem).toHaveBeenCalledExactlyOnceWith(
        "pinkie:run-status:durations:v1",
        '{"review":[60000,60000,60000,2001]}',
      );
      expect(bridge.state!.durations.review).toEqual([200, 200, 200, 2001]);
    } finally {
      runtime.dispose();
      now.mockRestore();
    }
  });

  it("publishes the pure model API for retired-script readers without changing the live runtime", async () => {
    const request = vi.fn(async () => null);
    const runtime = createRunStatusRuntime({ request, onChange: () => {}, isActive: () => true });
    try {
      await runtime.selectSession("agent:metre:one");
      request.mockClear();
      const bridge = runStatusWindow[RUN_STATUS_KEY]! as LegacyRunStatusTestApi & {
        describe: typeof import("./run-status-describe.ts").describeRunStatus;
        layoutFor: typeof import("./run-status-describe.ts").layoutFor;
        median: typeof import("./run-status-describe.ts").median;
        recordDuration: typeof import("./run-status-describe.ts").recordDuration;
        duration: typeof import("./run-status-describe.ts").duration;
        packOffline: typeof import("./run-status-describe.ts").packOffline;
        unpackOffline: typeof import("./run-status-describe.ts").unpackOffline;
        PHRASE: typeof import("./run-status-describe.ts").PHRASE;
        TOOL_PHRASE: typeof import("./run-status-describe.ts").TOOL_PHRASE;
      };
      const before = bridge.state;
      const durations = { review: [60_000, 120_000] };
      expect(bridge.layoutFor(519)).toBe("dot");
      expect(bridge.layoutFor(520)).toBe("bar");
      expect(bridge.median([0, 60_000, 120_000, 180_000, Number.NaN])).toBe(120_000);
      expect(bridge.recordDuration(durations, "review", 180_000)).toEqual({
        review: [60_000, 120_000, 180_000],
      });
      expect(durations).toEqual({ review: [60_000, 120_000] });
      expect(bridge.duration(75_000)).toBe("1 分 15 秒");
      const now = 1_800_000_000_000;
      expect(
        bridge.describe({
          now,
          metre: true,
          live: { active: true, state: "working", tool: "create", startedAt: now - 75_000 },
        }),
      ).toMatchObject({ visible: true, text: "正在创建", meta: "已用 1 分 15 秒" });
      expect(
        bridge.describe({
          now,
          live: { active: true, state: "thinking" },
        }),
      ).toMatchObject({ visible: false });
      const snapshot = { key: "agent:metre:one", runId: "run-a", startedAt: now - 1000 };
      expect(bridge.unpackOffline(bridge.packOffline(snapshot, now), now + 1000)).toEqual(snapshot);
      expect(bridge.PHRASE.asking).toBe("碧琪在等你点头…");
      expect(bridge.TOOL_PHRASE.create).toBe("碧琪在创建文件…");
      expect(Object.isFrozen(bridge.PHRASE)).toBe(true);
      expect(Object.isFrozen(bridge.TOOL_PHRASE)).toBe(true);
      expect(bridge.state).toEqual(before);
      expect(request).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it("publishes the current connection, raw status and live snapshot without leaking mutable state", async () => {
    const request = vi.fn(async (method: string) =>
      method === "pinkie.run.status"
        ? { active: false, runId: "run-a", review: { phase: "idle" } }
        : { plan: null },
    );
    const runtime = createRunStatusRuntime({ request, onChange: () => {}, isActive: () => true });
    try {
      await runtime.selectSession("agent:metre:one");
      const bridge = runStatusWindow[RUN_STATUS_KEY]!;
      expect(bridge).toBeDefined();
      expect(bridge.state).toMatchObject({
        key: "agent:metre:one",
        conn: { online: true, attempt: 0 },
        status: { active: false, runId: "run-a" },
        live: { active: false },
      });
      const detached = bridge.state!;
      expect(Reflect.set(detached.status!.review!, "phase", "changed")).toBe(false);
      expect(Reflect.set(detached.live, "active", true)).toBe(false);
      expect(bridge.state!.status!.review!.phase).toBe("idle");
      runtime.event({
        event: "agent",
        payload: { sessionKey: "agent:metre:one", stream: "lifecycle", data: { phase: "start" } },
      });
      // The legacy consumer independently combines known backend status with live activity.
      expect(bridge.state).toMatchObject({ status: { active: false }, live: { active: true } });
      expect(detached.live.active).toBe(false);
      await runtime.connection(false);
      await runtime.connection(false);
      expect(bridge.state?.conn).toEqual({ online: false, attempt: 2 });
      request.mockClear();
      await bridge.refresh();
      expect(request).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
    expect(runStatusWindow[RUN_STATUS_KEY]).toBeUndefined();
  });

  it("recursively freezes detached workflow arrays and live asks without freezing the gateway payload", async () => {
    const status = {
      active: true,
      review: { phase: "reviewing" },
      missing: ["原缺口"],
      workflow: { stages: [{ label: "旧阶段", used: false }] },
    };
    const runtime = createRunStatusRuntime({
      request: async (method) => (method === "pinkie.run.status" ? status : null),
      onChange: () => {},
      isActive: () => true,
    });
    try {
      await runtime.selectSession(bridgeSession);
      runtime.event(
        { event: "exec.approval.requested", payload: { sessionKey: bridgeSession } },
        1000,
      );
      const snapshot = nativeLegacyBridge().state as {
        status: typeof status;
        live: { ask: { text: string } };
      };
      expect(Object.isFrozen(snapshot.status.workflow.stages)).toBe(true);
      expect(Object.isFrozen(snapshot.status.workflow.stages[0])).toBe(true);
      expect(Object.isFrozen(snapshot.status.missing)).toBe(true);
      expect(Object.isFrozen(snapshot.live.ask)).toBe(true);
      expect(Reflect.set(snapshot.status.workflow.stages[0], "label", "污染")).toBe(false);
      expect(Reflect.set(snapshot.status.missing, "0", "污染")).toBe(false);
      expect(Reflect.set(snapshot.live.ask, "text", "污染")).toBe(false);
      expect(Object.isFrozen(status.workflow.stages[0])).toBe(false);
      status.workflow.stages[0].label = "新阶段";
      expect(snapshot.status.workflow.stages[0].label).toBe("旧阶段");
      expect(nativeLegacyBridge().state).toMatchObject({
        status: { missing: ["原缺口"], workflow: { stages: [{ label: "新阶段" }] } },
        live: { ask: { text: "碧琪想跑一条命令，可以吗？" } },
      });
    } finally {
      runtime.dispose();
    }
  });

  it("selects the active runtime even when two panes have the same session key", async () => {
    let active = "a";
    const requestA = vi.fn(async (method: string) =>
      method === "pinkie.run.status" ? { active: false, runId: "a" } : null,
    );
    const requestB = vi.fn(async (method: string) =>
      method === "pinkie.run.status" ? { active: true, runId: "b" } : null,
    );
    const a = createRunStatusRuntime({
      request: requestA,
      onChange: () => {},
      isActive: () => active === "a",
    });
    const b = createRunStatusRuntime({
      request: requestB,
      onChange: () => {},
      isActive: () => active === "b",
    });
    try {
      await a.selectSession("agent:metre:one");
      const bridge = runStatusWindow[RUN_STATUS_KEY]!;
      expect(bridge).toBeDefined();
      await b.selectSession("agent:metre:one");
      expect(runStatusWindow[RUN_STATUS_KEY]).toBe(bridge);
      expect(bridge.state?.status?.runId).toBe("a");
      const aDurations = bridge.state!.durations;
      aDurations.review = [200, 200, 200];
      active = "b";
      expect(bridge.state?.status?.runId).toBe("b");
      expect(Reflect.set(aDurations, "review", [1, 1, 1])).toBe(false);
      expect(Reflect.deleteProperty(aDurations, "review")).toBe(false);
      expect(bridge.state!.durations).toEqual({});
      requestA.mockClear();
      requestB.mockClear();
      await bridge.refresh();
      expect(requestA).not.toHaveBeenCalled();
      expect(requestB).toHaveBeenCalledWith("pinkie.run.status", { sessionKey: "agent:metre:one" });
      a.dispose();
      expect(runStatusWindow[RUN_STATUS_KEY]).toBe(bridge);
      expect(bridge.state?.status?.runId).toBe("b");
      b.dispose();
      expect(runStatusWindow[RUN_STATUS_KEY]).toBeUndefined();
      // A retained reference is inert once the active owner is disposed.
      requestB.mockClear();
      await bridge.refresh();
      expect(requestB).not.toHaveBeenCalled();
      expect(bridge.state).toBeNull();
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  it("does not replace or delete a legacy-owned global", async () => {
    const legacy: LegacyRunStatusTestApi = { state: null, refresh: vi.fn(async () => {}) };
    runStatusWindow[RUN_STATUS_KEY] = legacy;
    const runtime = createRunStatusRuntime({
      request: async () => null,
      onChange: () => {},
      isActive: () => true,
    });
    try {
      await runtime.selectSession("agent:metre:one");
      expect(runStatusWindow[RUN_STATUS_KEY]).toBe(legacy);
      runtime.dispose();
      expect(runStatusWindow[RUN_STATUS_KEY]).toBe(legacy);
    } finally {
      runtime.dispose();
      delete runStatusWindow[RUN_STATUS_KEY];
    }
  });

  it("does not act through a replaced native bridge or dispose another owner's value", async () => {
    const request = vi.fn(async () => null);
    const runtime = createRunStatusRuntime({ request, onChange: () => {}, isActive: () => true });
    const legacy: LegacyRunStatusTestApi = { state: null, refresh: vi.fn(async () => {}) };
    try {
      await runtime.selectSession("agent:metre:one");
      const bridge = runStatusWindow[RUN_STATUS_KEY]!;
      runStatusWindow[RUN_STATUS_KEY] = legacy;
      request.mockClear();
      expect(bridge.state).toBeNull();
      await bridge.refresh();
      expect(request).not.toHaveBeenCalled();
      runtime.dispose();
      expect(runStatusWindow[RUN_STATUS_KEY]).toBe(legacy);
    } finally {
      runtime.dispose();
      delete runStatusWindow[RUN_STATUS_KEY];
    }
  });

  it("shares a pending status refresh with all legacy readers instead of requesting again", async () => {
    let finish!: (value: unknown) => void;
    let statusCalls = 0;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.run.status") {
        statusCalls += 1;
        return new Promise<unknown>((resolve) => {
          finish = resolve;
        });
      }
      return { plan: null };
    });
    const runtime = createRunStatusRuntime({ request, onChange: () => {}, isActive: () => true });
    try {
      const first = runtime.selectSession("agent:metre:one");
      const bridge = runStatusWindow[RUN_STATUS_KEY]!;
      expect(bridge).toBeDefined();
      expect(bridge.state?.status).toBeNull();
      const second = bridge.refresh();
      const third = bridge.refresh();
      finish({ active: true });
      await Promise.all([first, second, third]);
      expect(statusCalls).toBe(1);
      expect(bridge.state?.status?.active).toBe(true);
    } finally {
      runtime.dispose();
    }
  });
});

it("publishes only active Metre composer clearance and cleans owned layout", async () => {
  const root = document.documentElement;
  root.dataset.laolaoMode = "metre";
  // Match the actual pane selector, but avoid upgrading into the real Lit
  // ChatPane when another suite registered it in the shared jsdom worker.
  const pane = document.createElementNS("urn:run-status-test", "openclaw-chat-pane") as Element & {
    active: boolean;
  };
  pane.active = true;
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  const rect = { top: window.innerHeight - 258, width: 650 } as DOMRect;
  vi.spyOn(input, "getBoundingClientRect").mockReturnValue(rect);
  pane.append(input);
  document.body.append(pane);
  const runtime = createRunStatusRuntime({
    request: async (method) => (method === "pinkie.run.status" ? { active: true } : null),
    onChange: () => {},
    metre: () => true,
    isActive: () => pane.active,
  });
  try {
    await runtime.selectSession("agent:metre:one");
    runtime.view();
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    expect(root.style.getPropertyValue("--metre-run-space")).toBe("336px");
    expect(root.classList.contains("pk-run-on")).toBe(true);
    rect.width = 390;
    window.dispatchEvent(new Event("resize"));
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    expect(root.classList.contains("pk-run-on")).toBe(false);
    root.dataset.laolaoMode = "chat";
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(root.style.getPropertyValue("--metre-run-space")).toBe("");
    expect(root.classList.contains("pk-run-on")).toBe(false);
  } finally {
    runtime.dispose();
    pane.remove();
    delete root.dataset.laolaoMode;
    root.style.removeProperty("--metre-run-space");
    root.classList.remove("pk-run-on");
  }
});

it("remeasures the real engine anchor and yields to a replacement legacy owner", async () => {
  const root = document.documentElement;
  root.dataset.laolaoMode = "metre";
  root.dataset.pkEngine = "on";
  // Match the actual pane selector, but avoid upgrading into the real Lit
  // ChatPane when another suite registered it in the shared jsdom worker.
  const pane = document.createElementNS("urn:run-status-test", "openclaw-chat-pane") as Element & {
    active: boolean;
  };
  pane.active = true;
  const engine = document.createElement("div");
  engine.className = "pk-eng-input";
  vi.spyOn(engine, "getBoundingClientRect").mockReturnValue({
    top: window.innerHeight - 160,
    width: 600,
  } as DOMRect);
  pane.append(engine);
  document.body.append(pane);
  const runtime = createRunStatusRuntime({
    request: async (method) => (method === "pinkie.run.status" ? { active: true } : null),
    onChange: () => {},
    metre: () => true,
    isActive: () => pane.active,
  });
  const host = window as Window & { __pinkieRunStatus?: unknown };
  try {
    await runtime.selectSession("agent:metre:one");
    runtime.view();
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    expect(root.style.getPropertyValue("--metre-run-space")).toBe("238px");
    const legacy = { state: null, refresh: async () => {} };
    host["__pinkieRunStatus"] = legacy;
    root.style.setProperty("--metre-run-space", "444px");
    runtime.dispose();
    expect(root.style.getPropertyValue("--metre-run-space")).toBe("444px");
    expect(host["__pinkieRunStatus"]).toBe(legacy);
  } finally {
    runtime.dispose();
    pane.remove();
    delete root.dataset.laolaoMode;
    delete root.dataset.pkEngine;
    delete host["__pinkieRunStatus"];
    root.style.removeProperty("--metre-run-space");
    root.classList.remove("pk-run-on");
  }
});

it("leaves active session polling to a complete desktop owner, keeping explicit reads and other panes", async () => {
  const request = vi.fn(async () => ({ active: true }));
  let active = true;
  vi.stubGlobal("__pinkieRunStatus", {
    state: {},
    describe: vi.fn(),
    layoutFor: vi.fn(),
    refresh: vi.fn(),
    render: vi.fn(),
    verifyAlive: vi.fn(),
  });
  const runtime = createRunStatusRuntime({ request, onChange: () => {}, isActive: () => active });
  try {
    await runtime.selectSession("agent:main:one");
    expect(request).not.toHaveBeenCalled();
    await runtime.refresh();
    expect(request).toHaveBeenCalledTimes(2);
    runtime.tick(Date.now() + 4000);
    expect(request).toHaveBeenCalledTimes(2);
    active = false;
    await runtime.selectSession("agent:main:two");
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    runtime.dispose();
    vi.unstubAllGlobals();
  }
});
