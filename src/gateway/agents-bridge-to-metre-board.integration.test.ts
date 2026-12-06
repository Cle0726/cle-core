/**
 * K8-2 ↔ K8-4 full-chain backend integration test.
 *
 * Wires the real thread-events subsystem + agents-bridge coordinator + metre-board
 * RPC handlers together, with in-memory fake SessionRuntime adapters standing in
 * for the three external engines. No child processes, sockets, credentials or
 * filesystem access are involved.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  getDefaultAgentsBridge,
  resetDefaultAgentsBridgeForTests,
} from "./agents-bridge-runtime.js";
import {
  createAgentsBridge,
  createAdapterEvent,
  type AdapterEvent,
  type AgentsBridge,
  type SessionRuntime,
} from "./agents-bridge/index.js";
import {
  projectMetreBoardFromEvents,
  type BoardVoiceView,
  type MetreBoardSnapshot,
  type ProjectMetreBoardInput,
} from "./metre-board-projection.js";
import { createAgentsBridgeHandlers } from "./server-methods/agents-bridge.js";
import { createMetreBoardHandlers } from "./server-methods/metre-board.js";
import type { GatewayRequestHandlers, RespondFn } from "./server-methods/types.js";
import {
  createThreadEventsSubsystem,
  getDefaultThreadEventsSubsystem,
  resetDefaultThreadEventsSubsystemForTests,
  type ThreadEventsSubsystem,
} from "./thread-events-subsystem.js";
import type { ThreadEventEnvelope } from "./thread-events.js";

type Reply = { ok: boolean; payload?: unknown; error?: unknown };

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

function snapshot(
  handlers: GatewayRequestHandlers,
  params: Record<string, unknown> = {},
): MetreBoardSnapshot {
  return collect(handlers, "metre.board.snapshot", params)[0].payload as MetreBoardSnapshot;
}

function externalVoices(handlers: GatewayRequestHandlers): readonly BoardVoiceView[] {
  const payload = collect(handlers, "metre.board.externalVoices")[0].payload as {
    voices: readonly BoardVoiceView[];
  };
  return payload.voices;
}

function pendingCount(handlers: GatewayRequestHandlers): number {
  const payload = collect(handlers, "metre.board.pendingCount")[0].payload as { count: number };
  return payload.count;
}

/** 只回放事件流，不带定型待答记录：验证纯事件投影与 RPC 快照一致。 */
function replayedBoard(subsystem: ThreadEventsSubsystem): MetreBoardSnapshot {
  const events: ThreadEventEnvelope[] = subsystem.listThreads().flatMap((entry) => {
    const replay = subsystem.events.replayAfter(entry.threadId);
    return Array.isArray(replay.events) ? replay.events : [];
  });
  return projectMetreBoardFromEvents({ events } as ProjectMetreBoardInput);
}

/** Minimal in-memory stand-in for one provider CLI/ACP process. */
function fakeRuntime(): SessionRuntime & {
  push: (event: AdapterEvent) => void;
  close: () => void;
} {
  const queue: AdapterEvent[] = [];
  const waiters: Array<() => void> = [];
  let done = false;
  const noop = () => undefined;
  return {
    ensureThread: () => ({ providerThreadId: "fake-provider-thread" }),
    resumeThread: noop,
    startTurn: noop,
    steerTurn: noop,
    interruptTurn: noop,
    respondToRuntimeRequest: noop,
    readThreadSnapshot: () => ({}),
    rollbackThread: noop,
    forkThread: noop,
    events: {
      [Symbol.asyncIterator]() {
        return {
          next: async (): Promise<IteratorResult<AdapterEvent>> => {
            for (;;) {
              if (queue.length > 0) {
                return { done: false, value: queue.shift()! };
              }
              if (done) {
                return { done: true, value: undefined };
              }
              await new Promise<void>((resolve) => {
                waiters.push(resolve);
              });
            }
          },
        };
      },
    },
    push(event) {
      queue.push(event);
      const pendingWaiters = waiters.splice(0);
      for (const wake of pendingWaiters) {
        wake();
      }
    },
    close() {
      done = true;
      const pendingWaiters = waiters.splice(0);
      for (const wake of pendingWaiters) {
        wake();
      }
    },
  };
}

type FakeAdapters = Record<"claude" | "codex" | "antigravity", ReturnType<typeof fakeRuntime>>;

function createHarness(): {
  subsystem: ThreadEventsSubsystem;
  bridge: AgentsBridge;
  handlers: GatewayRequestHandlers;
  adapters: FakeAdapters;
} {
  const subsystem = createThreadEventsSubsystem({ now: () => 1_700_000_000_000 });
  const adapters: FakeAdapters = {
    claude: fakeRuntime(),
    codex: fakeRuntime(),
    antigravity: fakeRuntime(),
  };
  const bridge = createAgentsBridge({
    adapters,
    threadEventStore: subsystem.events,
    lifecycleTracker: subsystem.lifecycle,
    pendingRequestStore: subsystem.pending,
    continuationTracker: subsystem.continuation,
    registerThread: (input) => subsystem.registerThread(input),
    now: () => 1_700_000_000_000,
  });
  return { subsystem, bridge, handlers: createMetreBoardHandlers(subsystem), adapters };
}

function callHandler(
  handlers: GatewayRequestHandlers,
  method: string,
  params: unknown = {},
): Promise<Reply[]> {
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
  const result = handler({ params, respond } as never);
  return Promise.resolve(result).then(() => replies);
}

/** Give the bridge's async pump time to drain queued adapter events. */
async function flushBridge(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function terminalEvent(status: "completed" | "failed", threadId: string): AdapterEvent {
  return createAdapterEvent("turn.terminal", {
    threadId,
    threadDisposition: "reusable",
    status,
    ...(status === "failed"
      ? { failure: { class: "unknown" as const }, retry: { attempts: 0 } }
      : {}),
  });
}

beforeEach(() => {
  resetDefaultAgentsBridgeForTests();
  resetDefaultThreadEventsSubsystemForTests();
});

describe("agents-bridge → metre-board 全链路后端集成", () => {
  it("agents.bridge.start 自动登记外部线程：列表、快照、externalVoices 与父线程审批冒泡一致", async () => {
    const { bridge, handlers, adapters, subsystem } = createHarness();
    const bridgeHandlers = createAgentsBridgeHandlers(bridge);
    const threadId = "agent:metre:external-review";
    const parentThreadId = "agent:metre:main";
    const title = "外部审校";

    const startReplies = await callHandler(bridgeHandlers, "agents.bridge.start", {
      threadId,
      provider: "claude",
      parentThreadId,
      title,
    });
    expect(startReplies[0]?.ok).toBe(true);

    const sendReplies = await callHandler(bridgeHandlers, "agents.bridge.sendTurn", {
      threadId,
      turnId: "turn-external-review",
      input: "请审校",
    });
    expect(sendReplies[0]?.ok).toBe(true);

    adapters.claude.push(
      createAdapterEvent("message.updated", { threadId, text: "审校完成", index: 0 }),
    );
    adapters.claude.push(
      createAdapterEvent("runtime_request.updated", {
        threadId,
        requestId: "external-approval-1",
        status: "pending",
      }),
    );
    await flushBridge();

    expect(subsystem.listThreads()).toContainEqual({
      threadId,
      parentThreadId,
      title,
    });

    const expectedVoice = {
      threadId,
      external: true,
      provider: "claude",
      parentThreadId,
      title,
    };
    expect(snapshot(handlers).voices).toContainEqual(expect.objectContaining(expectedVoice));
    expect(snapshot(handlers, { parentThreadId }).voices).toContainEqual(
      expect.objectContaining(expectedVoice),
    );
    expect(externalVoices(handlers)).toContainEqual(expect.objectContaining(expectedVoice));

    const childRequests = subsystem.childRequests.list(parentThreadId);
    expect(childRequests).toHaveLength(1);
    expect(childRequests[0]).toMatchObject({
      threadId,
      childThreadId: threadId,
      childTitle: title,
      source: "session_action_approval",
      state: "pending",
    });

    await bridge.closeAll();
  });

  it("三引擎并发会话的 assistant_message / provider_turn.updated / turn_completed 汇入外部声部", async () => {
    const { bridge, handlers, adapters, subsystem } = createHarness();
    const providers = ["claude", "codex", "antigravity"] as const;
    for (const [index, provider] of providers.entries()) {
      const threadId = `${provider}-thread`;
      subsystem.registerThread({ threadId, title: provider });
      await bridge.startSession({ threadId, provider });
      await bridge.sendTurn({ threadId, turnId: `turn-${provider}`, input: "hi" });
      adapters[provider].push(
        createAdapterEvent("provider_turn.updated", { threadId, status: "running" }),
      );
      adapters[provider].push(
        createAdapterEvent("message.updated", { threadId, text: `reply-${provider}`, index }),
      );
      adapters[provider].push(terminalEvent("completed", threadId));
    }
    await flushBridge();

    const voices = externalVoices(handlers);
    expect(voices.map((v) => v.provider).toSorted()).toEqual([...providers].toSorted());
    expect(voices.every((v) => v.external)).toBe(true);
    const board = snapshot(handlers);
    expect(board.voices).toHaveLength(3);
    expect(board.voices.map((v) => v.threadId).toSorted()).toEqual(
      voices.map((v) => v.threadId).toSorted(),
    );
    expect(board.voices.filter((v) => v.external)).toEqual(voices);
    await bridge.closeAll();
  });

  it("审批全链路：快照 pending 有审批但 pendingCount 只数问询，respondApproval 后两者归零且纯事件回放一致", async () => {
    const { bridge, handlers, adapters, subsystem } = createHarness();
    const threadId = "approval-thread";
    subsystem.registerThread({ threadId, title: "审批会话" });
    await bridge.startSession({ threadId, provider: "claude" });
    await bridge.sendTurn({ threadId, turnId: "turn-approval", input: "run" });
    adapters.claude.push(
      createAdapterEvent("runtime_request.updated", {
        threadId,
        requestId: "raw-approval-1",
        status: "pending",
      }),
    );
    await flushBridge();

    // pendingCount 按设计只统计 source === "user_question"，审批挂起不计入徽标。
    expect(pendingCount(handlers)).toBe(0);
    const before = snapshot(handlers);
    expect(before.pending).toHaveLength(1);
    expect(before.pending[0]).toMatchObject({
      id: "claude:approval-thread:raw-approval-1",
      threadId,
      source: "approval",
    });
    expect(before.voices[0].mark).toBe("wait");

    const result = await bridge.respondApproval({
      threadId,
      requestId: "raw-approval-1",
      decision: "allow",
    });
    expect(result).toMatchObject({ threadId, requestId: before.pending[0].id });
    await flushBridge();

    expect(pendingCount(handlers)).toBe(0);
    expect(snapshot(handlers).pending).toEqual([]);

    expect(replayedBoard(subsystem).pending).toEqual([]);
    await bridge.closeAll();
  });

  it("外部引擎 turn.terminal failed 进入 errors 且声部 mark 为 fail", async () => {
    const { bridge, handlers, adapters, subsystem } = createHarness();
    const threadId = "failed-thread";
    subsystem.registerThread({ threadId });
    await bridge.startSession({ threadId, provider: "codex" });
    await bridge.sendTurn({ threadId, turnId: "turn-failed", input: "run" });
    adapters.codex.push(
      createAdapterEvent("provider_turn.updated", { threadId, status: "running" }),
    );
    adapters.codex.push(terminalEvent("failed", threadId));
    await flushBridge();

    const board = snapshot(handlers);
    expect(board.errors).toHaveLength(1);
    expect(board.errors[0].threadId).toBe(threadId);
    expect(board.voices[0].mark).toBe("fail");
    expect(externalVoices(handlers)[0]).toMatchObject({
      threadId,
      provider: "codex",
      external: true,
    });
    await bridge.closeAll();
  });

  it("stopSession 取消挂起审批，快照与纯事件回放 pending 归零", async () => {
    const { bridge, handlers, adapters, subsystem } = createHarness();
    const threadId = "stop-thread";
    subsystem.registerThread({ threadId });
    await bridge.startSession({ threadId, provider: "antigravity" });
    await bridge.sendTurn({ threadId, turnId: "turn-stop", input: "run" });
    adapters.antigravity.push(
      createAdapterEvent("runtime_request.updated", {
        threadId,
        requestId: "raw-stop-1",
        status: "pending",
        options: [{ optionId: "allow", kind: "allow" }],
      }),
    );
    await flushBridge();
    // 审批不是 user_question：徽标计数为 0，但快照里能看到这条挂起审批。
    expect(pendingCount(handlers)).toBe(0);
    const before = snapshot(handlers);
    expect(before.pending).toHaveLength(1);
    expect(before.pending[0]).toMatchObject({
      id: "antigravity:stop-thread:raw-stop-1",
      threadId,
      source: "approval",
    });

    const stopped = await bridge.stopSession(threadId, { reason: "user_stopped" });
    expect(stopped.status).toBe("closed");
    expect(pendingCount(handlers)).toBe(0);
    expect(snapshot(handlers).pending).toEqual([]);
    expect(replayedBoard(subsystem).pending).toEqual([]);
    await bridge.closeAll();
  });

  it("同线程 ask_user 计入 pendingCount，message_received 只清问询且审批保留", async () => {
    const { bridge, handlers, adapters, subsystem } = createHarness();
    const threadId = "ask-thread";
    subsystem.registerThread({ threadId });
    await bridge.startSession({ threadId, provider: "claude" });
    await bridge.sendTurn({ threadId, turnId: "turn-ask", input: "run" });
    adapters.claude.push(
      createAdapterEvent("runtime_request.updated", {
        threadId,
        requestId: "raw-approval-1",
        status: "pending",
      }),
    );
    await flushBridge();
    subsystem.events.append(
      threadId,
      "ask_user",
      { id: "claude:ask-thread:raw-question-1", question: "确认？" },
      { at: 1_700_000_000_000 },
    );

    // 审批 + 问询：徽标只数问询，快照两条都在。
    expect(pendingCount(handlers)).toBe(1);
    expect(snapshot(handlers).pending.map((p) => [p.id, p.source])).toEqual([
      ["claude:ask-thread:raw-approval-1", "approval"],
      ["claude:ask-thread:raw-question-1", "user_question"],
    ]);

    subsystem.events.append(
      threadId,
      "message_received",
      { text: "确认" },
      { at: 1_700_000_000_001 },
    );
    expect(pendingCount(handlers)).toBe(0);
    expect(snapshot(handlers).pending.map((p) => [p.id, p.source])).toEqual([
      ["claude:ask-thread:raw-approval-1", "approval"],
    ]);
    expect(replayedBoard(subsystem).pending.map((p) => p.id)).toEqual([
      "claude:ask-thread:raw-approval-1",
    ]);
    await bridge.closeAll();
  });

  it("默认单例复用与重置隔离：bridge 与 subsystem 均通过 getter 共享且重置后互不串用", () => {
    const firstSubsystem = getDefaultThreadEventsSubsystem();
    const firstBridge = getDefaultAgentsBridge();
    expect(getDefaultThreadEventsSubsystem()).toBe(firstSubsystem);
    expect(getDefaultAgentsBridge()).toBe(firstBridge);

    const handlers = createMetreBoardHandlers();
    firstSubsystem.registerThread({ threadId: "default-thread" });
    firstSubsystem.events.append("default-thread", "dispatch", { provider: "claude" }, { at: 1 });
    expect(snapshot(handlers).voices.map((v) => v.threadId)).toEqual(["default-thread"]);

    resetDefaultAgentsBridgeForTests();
    resetDefaultThreadEventsSubsystemForTests();
    const nextSubsystem = getDefaultThreadEventsSubsystem();
    const nextBridge = getDefaultAgentsBridge();
    expect(nextSubsystem).not.toBe(firstSubsystem);
    expect(nextBridge).not.toBe(firstBridge);
    expect(snapshot(createMetreBoardHandlers()).voices).toEqual([]);
  });
});
