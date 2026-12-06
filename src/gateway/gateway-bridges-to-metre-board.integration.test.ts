/**
 * K8-3 ↔ K8-4 full-chain backend integration test.
 *
 * Wires the real thread-events subsystem + chat/gateway broadcast bridges + metre-board
 * RPC handlers together. No mocks of subsystem/projection/handlers and no external
 * processes, sockets or filesystem access are involved.
 */
import { describe, expect, it } from "vitest";
import {
  projectMetreBoardFromEvents,
  type BoardVoiceView,
  type MetreBoardSnapshot,
  type ProjectMetreBoardInput,
} from "./metre-board-projection.js";
import { createMetreBoardHandlers } from "./server-methods/metre-board.js";
import { createThreadEventsHandlers } from "./server-methods/thread-events.js";
import type { GatewayRequestHandlers, RespondFn } from "./server-methods/types.js";
import { createChatThreadEventsBridge } from "./thread-events-chat-bridge.js";
import { createGatewayThreadEventsBridge } from "./thread-events-gateway-bridge.js";
import {
  createThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "./thread-events-subsystem.js";
import type { ThreadEventEnvelope } from "./thread-events.js";

type Reply = { ok: boolean; payload?: unknown; error?: unknown };
type ReplayPayload = {
  threadId: string;
  events: ThreadEventEnvelope[];
  lastSequence: number;
};

type Harness = {
  subsystem: ThreadEventsSubsystem;
  chat: ReturnType<typeof createChatThreadEventsBridge>;
  gateway: ReturnType<typeof createGatewayThreadEventsBridge>;
  board: GatewayRequestHandlers;
  events: GatewayRequestHandlers;
};

function collect(handlers: GatewayRequestHandlers, method: string, params: unknown = {}): Reply[] {
  const replies: Reply[] = [];
  const respond: RespondFn = (ok, payload, error) => {
    replies.push({
      ok,
      ...(payload !== undefined ? { payload } : {}),
      ...(error ? { error } : {}),
    });
  };
  const handler = handlers[method];
  if (!handler) {
    throw new Error(`missing handler: ${method}`);
  }
  handler({ params, respond } as never);
  expect(replies).toHaveLength(1);
  expect(replies[0].ok).toBe(true);
  return replies;
}

function snapshot(harness: Harness, params: unknown = {}): MetreBoardSnapshot {
  return collect(harness.board, "metre.board.snapshot", params)[0].payload as MetreBoardSnapshot;
}

function replay(harness: Harness, threadId: string): ThreadEventEnvelope[] {
  const payload = collect(harness.events, "thread.events.replay", { threadId })[0]
    .payload as ReplayPayload;
  expect(payload.threadId).toBe(threadId);
  return payload.events;
}

function externalVoices(harness: Harness): readonly BoardVoiceView[] {
  const payload = collect(harness.board, "metre.board.externalVoices")[0].payload as {
    voices: readonly BoardVoiceView[];
  };
  return payload.voices;
}

/** Only the event stream, without typed pending records: proves a pure replay works. */
function replayedBoard(harness: Harness, threadIds: readonly string[]): MetreBoardSnapshot {
  const events = threadIds.flatMap((threadId) => replay(harness, threadId));
  return projectMetreBoardFromEvents({ events } as ProjectMetreBoardInput);
}

function createHarness(): Harness {
  const subsystem = createThreadEventsSubsystem({ now: () => 1_700_000_000_000 });
  return {
    subsystem,
    chat: createChatThreadEventsBridge(subsystem),
    gateway: createGatewayThreadEventsBridge(subsystem),
    board: createMetreBoardHandlers(subsystem),
    events: createThreadEventsHandlers(subsystem),
  };
}

describe("chat / gateway 广播 → metre-board 全链路后端集成", () => {
  it("chat delta → final：运行中 mark=run，结束后 status/endedAt/errors 与 replay 一致", () => {
    const harness = createHarness();
    const threadId = "agent:main:main";
    harness.chat.handleChatEvent({ sessionKey: threadId, runId: "run-1", state: "delta" });

    const running = snapshot(harness).voices;
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({
      threadId,
      mark: "run",
      endedAt: null,
    });
    expect(snapshot(harness).errors).toEqual([]);
    expect(replay(harness, threadId).map((event) => event.kind)).toEqual(["run.started"]);

    harness.chat.handleChatEvent({ sessionKey: threadId, runId: "run-1", state: "final" });
    const board = snapshot(harness);
    expect(board.voices[0]).toMatchObject({
      threadId,
      mark: "run",
      status: "final",
      endedAt: expect.any(Number),
    });
    expect(board.errors).toEqual([]);
    expect(replay(harness, threadId).map((event) => event.kind)).toEqual([
      "run.started",
      "run.completed",
    ]);
  });

  it("chat aborted 无错误、独立 thread 的 error 记入 errors 且 mark=fail", () => {
    const harness = createHarness();
    const abortedThread = "agent:main:aborted";
    harness.chat.handleChatEvent({ sessionKey: abortedThread, runId: "run-a", state: "delta" });
    harness.chat.handleChatEvent({
      sessionKey: abortedThread,
      runId: "run-a",
      state: "aborted",
      stopReason: "cancelled",
    });
    const aborted = snapshot(harness, { threadIds: [abortedThread] });
    expect(aborted.voices[0]).toMatchObject({
      threadId: abortedThread,
      mark: "run",
      status: "aborted",
      endedAt: expect.any(Number),
    });
    expect(aborted.errors).toEqual([]);
    expect(replay(harness, abortedThread).map((event) => event.kind)).toEqual([
      "run.started",
      "run.aborted",
    ]);

    const failedThread = "agent:main:failed";
    harness.chat.handleChatEvent({ sessionKey: failedThread, runId: "run-e", state: "delta" });
    harness.chat.handleChatEvent({
      sessionKey: failedThread,
      runId: "run-e",
      state: "error",
      errorMessage: "模型调用失败",
      errorKind: "model",
    });
    const failed = snapshot(harness, { threadIds: [failedThread] });
    expect(failed.voices[0]).toMatchObject({
      threadId: failedThread,
      mark: "fail",
      status: "error",
    });
    expect(failed.errors).toHaveLength(1);
    expect(failed.errors[0].kind).toBe("run.failed");
  });

  it("gateway agent 流：lifecycle/assistant/tool/patch/error 汇入声部与 changes/errors", () => {
    const harness = createHarness();
    const threadId = "agent:main:main";
    const lifecycleThreadId = "agent:main:lifecycle";
    const failedThreadId = "agent:main:tool-fail";
    const broadcast = (stream: string, data: Record<string, unknown>, sessionKey = threadId) =>
      harness.gateway.handleBroadcast("agent", {
        sessionKey,
        runId: "run-agent",
        stream,
        data,
      });

    broadcast("lifecycle", { phase: "start" });
    broadcast("thinking", { text: "thinking" });
    broadcast("item", { text: "item" });
    broadcast("command_output", { text: "output" });
    broadcast("assistant", { text: "reply" });
    broadcast("patch", { path: "src/a.ts", added: 3, removed: 1 });
    broadcast("patch", { diff: "--- a/src/b.ts\n+++ b/src/b.ts\n@@ -0,0 +1,2 @@\n+a\n+b" });
    broadcast(
      "tool",
      { name: "exec", phase: "result", isError: true, error: "exit 1" },
      failedThreadId,
    );
    broadcast("error", { error: "模型失败" }, failedThreadId);
    // 明确的基础设施超时错误不进入业务错误列表。
    broadcast("error", { error: "gateway timeout", category: "infra" }, failedThreadId);
    broadcast("lifecycle", { phase: "end" });
    // 等待 → 错误 → 结束 的生命周期相位在独立线程验证（wait 优先级高于 fail）。
    broadcast("lifecycle", { phase: "start" }, lifecycleThreadId);
    broadcast("lifecycle", { phase: "waiting" }, lifecycleThreadId);
    broadcast("lifecycle", { phase: "error" }, lifecycleThreadId);
    broadcast("lifecycle", { phase: "end" }, lifecycleThreadId);

    const board = snapshot(harness);
    expect(board.voices.find((voice) => voice.threadId === failedThreadId)).toMatchObject({
      threadId: failedThreadId,
      mark: "fail",
    });
    expect(board.voices.find((voice) => voice.threadId === lifecycleThreadId)).toMatchObject({
      mark: "wait",
    });
    expect(board.changes).toEqual([
      { threadId, path: "src/a.ts", added: 3, removed: 1, at: expect.any(Number) },
      { threadId, path: "src/b.ts", added: 2, removed: 0, at: expect.any(Number) },
    ]);
    expect(
      board.errors
        .filter((error) => error.threadId === failedThreadId)
        .map((error) => error.reason),
    ).toEqual(["exit 1", "模型失败"]);
    expect(board.measures.map((measure) => measure.label)).toEqual(
      expect.arrayContaining(["派发", "等待", "错误", "文件变更", "结束"]),
    );

    const kinds = replay(harness, threadId).map((event) => event.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        "agent_lifecycle",
        "agent_thinking",
        "agent_item",
        "command_output.delta",
        "assistant_message",
        "agent_patch",
      ]),
    );
    expect(replay(harness, failedThreadId).map((event) => event.kind)).toEqual([
      "tool_call",
      "agent_error",
      "agent_error",
    ]);
    const phases = replay(harness, lifecycleThreadId)
      .filter((event) => event.kind === "agent_lifecycle")
      .map((event) => (event.payload as { data: { phase: string } }).data.phase);
    expect(phases).toEqual(["start", "waiting", "error", "end"]);
    expect(externalVoices(harness)).toEqual([]);
  });

  it("approval 往返：pending 有摘要而 pendingCount=0，resolve 后快照与纯回放均归零", () => {
    const harness = createHarness();
    const threadId = "agent:main:approval";
    harness.subsystem.registerThread({ threadId });
    harness.gateway.handleBroadcast("exec.approval.requested", {
      id: "exec-1",
      request: { sessionKey: threadId, command: "pnpm test" },
    });
    harness.gateway.handleBroadcast("plugin.approval.requested", {
      id: "plugin-1",
      request: { sessionKey: threadId, toolName: "sessions.compact" },
    });

    const before = snapshot(harness);
    expect(before.pending.map((pending) => [pending.id, pending.source, pending.summary])).toEqual([
      ["exec-1", "approval", "pnpm test"],
      ["plugin-1", "approval", "sessions.compact"],
    ]);
    expect(collect(harness.board, "metre.board.pendingCount")[0].payload).toEqual({ count: 0 });

    const audit = replay(harness, threadId).filter((event) => event.kind === "pending_request");
    expect(audit).toHaveLength(2);
    expect(audit.map((event) => (event.payload as { id: string }).id)).toEqual([
      "exec-1",
      "plugin-1",
    ]);

    harness.gateway.handleBroadcast("exec.approval.resolved", { id: "exec-1", decision: "allow" });
    harness.gateway.handleBroadcast("plugin.approval.resolved", {
      id: "plugin-1",
      decision: "allow",
    });

    expect(snapshot(harness).pending).toEqual([]);
    const emptyReplay = replayedBoard(harness, [threadId]);
    expect(emptyReplay.pending).toEqual([]);
    expect(
      replay(harness, threadId)
        .filter((event) => event.kind === "pending_request")
        .map((event) => (event.payload as { state: string }).state),
    ).toEqual(["pending", "pending", "resolved", "resolved"]);
  });

  it("父子线程作用域与 session.operation 换会话由 chat/gateway 双桥接完整覆盖", () => {
    const harness = createHarness();
    const parent = "agent:main:main";
    const chatChild = "agent:main:subagent:child-chat";
    const gatewayChild = "agent:main:subagent:child-gateway";

    harness.chat.handleChatEvent({
      sessionKey: parent,
      runId: "run-parent",
      state: "delta",
    });
    harness.chat.handleChatEvent({
      sessionKey: chatChild,
      runId: "run-chat-child",
      state: "delta",
      spawnedBy: parent,
    });
    harness.gateway.handleBroadcast("agent", {
      sessionKey: gatewayChild,
      runId: "run-gateway-child",
      stream: "assistant",
      spawnedBy: parent,
      data: { text: "reply" },
    });
    harness.gateway.handleBroadcast("session.operation", {
      sessionKey: parent,
      operation: "compact",
      phase: "end",
      compacted: true,
      previousSessionKey: parent,
      newSessionKey: parent,
    });

    const scoped = snapshot(harness, { parentThreadId: parent });
    expect(scoped.voices.map((voice) => voice.threadId)).toEqual([parent, chatChild, gatewayChild]);
    expect(scoped.voices.map((voice) => voice.parentThreadId)).toEqual([null, parent, parent]);
    expect(snapshot(harness, { threadIds: [chatChild] }).voices).toHaveLength(1);
    expect(replay(harness, parent).map((event) => event.kind)).toContain("session_replaced");
    expect(
      replay(harness, parent).find((event) => event.kind === "session_replaced")?.payload,
    ).toMatchObject({ reason: "compaction" });
    expect(externalVoices(harness)).toEqual([]);
  });
});
