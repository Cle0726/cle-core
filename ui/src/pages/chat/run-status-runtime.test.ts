import { describe, expect, it, vi } from "vitest";
import { createRunStatusRuntime } from "./run-status-runtime.ts";

describe("run status runtime", () => {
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
