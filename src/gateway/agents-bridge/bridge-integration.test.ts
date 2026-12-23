import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createChildRequestProjection } from "../child-requests.js";
import { createContinuationWakeTracker } from "../continuation-wake.js";
import { createPendingRequestStore } from "../pending-requests.js";
import { createThreadEventStore } from "../thread-events.js";
import { createThreadLifecycleTracker } from "../thread-lifecycle.js";
import {
  EXTERNAL_PROVIDERS,
  assertSessionRuntime,
  createAgentsBridge,
  createAntigravityAdapter,
  createClaudeAdapter,
  createCodexAdapter,
  createExternalProviderAdapter,
  type AdapterEvent,
  type AntigravityChild,
  type AntigravitySpawn,
  type ClaudeSpawnImpl,
  type CodexChildProcess,
  type CodexSpawn,
  type SessionRuntime,
} from "./index.js";

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("timed out waiting for expected bridge state");
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

type FakePipeChild = EventEmitter & {
  stdin: PassThrough;
  stdout: PassThrough;
  killed: boolean;
  kill: () => boolean;
};

function createFakePipeChild(): FakePipeChild {
  const child = new EventEmitter() as FakePipeChild;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.killed = false;
  child.kill = () => {
    if (!child.killed) {
      child.killed = true;
      child.stdout.end();
      child.emit("exit", 0);
    }
    return true;
  };
  return child;
}

function createFakeClaudeSpawn() {
  const written: Array<Record<string, unknown>> = [];
  let activeChild: FakePipeChild | null = null;
  const send = (payload: Record<string, unknown>) => {
    activeChild?.stdout.write(`${JSON.stringify(payload)}\n`);
  };
  const spawnImpl: ClaudeSpawnImpl = () => {
    const child = createFakePipeChild();
    activeChild = child;
    createInterface({ input: child.stdin }).on("line", (line) => {
      if (!line.trim()) {
        return;
      }
      const msg = JSON.parse(line) as Record<string, unknown>;
      written.push(msg);
      const req = msg.request as { subtype?: string } | undefined;
      if (msg.type === "control_request" && req?.subtype === "interrupt") {
        send({
          type: "control_response",
          response: { subtype: "success", request_id: msg.request_id },
        });
      }
    });
    return child as unknown as ChildProcess;
  };
  return { spawnImpl, written, send };
}

function createFakeCodexSpawn() {
  const written: Array<Record<string, unknown>> = [];
  let activeChild: FakePipeChild | null = null;
  let mode: "normal" | "usage_limit" = "normal";
  const send = (payload: Record<string, unknown>) => {
    activeChild?.stdout.write(`${JSON.stringify(payload)}\n`);
  };
  const spawnImpl: CodexSpawn = () => {
    const child = createFakePipeChild();
    activeChild = child;
    createInterface({ input: child.stdin }).on("line", (line) => {
      if (!line.trim()) {
        return;
      }
      const msg = JSON.parse(line) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
      };
      written.push(msg as Record<string, unknown>);
      if (msg.method === "initialize") {
        send({ id: msg.id, result: {} });
      } else if (msg.method === "thread/start") {
        send({ id: msg.id, result: { thread: { id: "codex-native-1" } } });
      } else if (msg.method === "turn/start") {
        if (mode === "usage_limit") {
          send({
            id: msg.id,
            error: {
              code: 429,
              message: "429 rate limit exceeded Authorization: Bearer sk-secret-codex-token",
              data: { resetAt: "2030-01-01T00:00:00Z" },
            },
          });
        } else {
          send({ id: msg.id, result: { turn: { id: "codex-turn-1" } } });
        }
      } else if (msg.method === "turn/interrupt") {
        send({ id: msg.id, result: {} });
      }
    });
    return child as unknown as CodexChildProcess;
  };
  return {
    spawnImpl,
    written,
    send,
    setMode(next: "normal" | "usage_limit") {
      mode = next;
    },
  };
}

function createFakeAntigravitySpawn() {
  const written: Array<Record<string, unknown>> = [];
  let activeChild: FakePipeChild | null = null;
  let promptRequestId: number | null = null;
  const send = (payload: Record<string, unknown>) => {
    activeChild?.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
  };
  const sendUpdate = (update: Record<string, unknown>) => {
    send({
      method: "session/update",
      params: { sessionId: "agy-native-1", update },
    });
  };
  const spawnImpl: AntigravitySpawn = () => {
    const child = createFakePipeChild();
    activeChild = child;
    createInterface({ input: child.stdin }).on("line", (line) => {
      if (!line.trim()) {
        return;
      }
      const msg = JSON.parse(line) as { id?: number; method?: string };
      written.push(msg as Record<string, unknown>);
      if (msg.method === "initialize") {
        send({
          id: msg.id,
          result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
        });
      } else if (msg.method === "session/new") {
        send({ id: msg.id, result: { sessionId: "agy-native-1" } });
      } else if (msg.method === "session/prompt") {
        promptRequestId = msg.id ?? null;
      } else if (msg.method === "session/cancel") {
        send({ id: msg.id, result: {} });
        if (promptRequestId !== null) {
          const id = promptRequestId;
          promptRequestId = null;
          send({ id, result: { stopReason: "cancelled" } });
        }
      }
    });
    return child as unknown as AntigravityChild;
  };
  return {
    spawnImpl,
    written,
    send,
    sendUpdate,
    finishPrompt(stopReason = "end_turn") {
      if (promptRequestId !== null) {
        const id = promptRequestId;
        promptRequestId = null;
        send({ id, result: { stopReason } });
      }
    },
    failPrompt(error: Record<string, unknown>) {
      if (promptRequestId !== null) {
        const id = promptRequestId;
        promptRequestId = null;
        send({ id, error });
      }
    },
  };
}

function createHarness() {
  let clock = 1000;
  const now = () => {
    clock += 10;
    return clock;
  };
  const claudeFake = createFakeClaudeSpawn();
  const codexFake = createFakeCodexSpawn();
  const agyFake = createFakeAntigravitySpawn();

  const claude = createClaudeAdapter({ spawnImpl: claudeFake.spawnImpl, interruptSettleMs: 20 });
  const codex = createCodexAdapter({ spawnImpl: codexFake.spawnImpl, timeout: 5000 });
  const antigravity = createAntigravityAdapter({ spawnImpl: agyFake.spawnImpl, timeout: 5000 });

  const threadEventStore = createThreadEventStore();
  const lifecycleTracker = createThreadLifecycleTracker(threadEventStore);
  const pendingRequestStore = createPendingRequestStore({ threadEventStore, now });
  const continuationTracker = createContinuationWakeTracker(threadEventStore);

  const threadNodes: Array<{ threadId: string; parentThreadId: string; title?: string }> = [];
  const childRequests = createChildRequestProjection({
    pendingStore: pendingRequestStore,
    threads: () => threadNodes,
    subscribeLifecycle: (threadId, listener) =>
      threadEventStore.subscribe(threadId, (env) =>
        listener({
          threadId: env.threadId,
          kind: env.kind,
          payload:
            env.payload && typeof env.payload === "object"
              ? (env.payload as { state?: string })
              : null,
        }),
      ),
  });

  const bridge = createAgentsBridge({
    adapters: { claude, codex, antigravity },
    threadEventStore,
    lifecycleTracker,
    pendingRequestStore,
    continuationTracker,
    now,
  });

  return {
    bridge,
    claudeFake,
    codexFake,
    agyFake,
    threadEventStore,
    lifecycleTracker,
    pendingRequestStore,
    continuationTracker,
    childRequests,
    registerChild(threadId: string, parentThreadId: string, title: string) {
      threadNodes.push({ threadId, parentThreadId, title });
    },
  };
}

/** Minimal no-event runtime for startSession-focused unit tests. */
function createFakeClaudeSpawnRuntime(
  ensureThread?: () => unknown,
  options?: {
    resumeThread?: () => unknown;
    events?: AdapterEvent[];
  },
): SessionRuntime {
  const noop = () => undefined;
  const emittedEvents = options?.events ?? [];
  return {
    ensureThread: ensureThread ?? (() => ({ providerThreadId: "fake-provider-thread" })),
    resumeThread: options?.resumeThread ?? noop,
    startTurn: noop,
    steerTurn: noop,
    interruptTurn: noop,
    respondToRuntimeRequest: noop,
    readThreadSnapshot: () => ({}),
    rollbackThread: noop,
    forkThread: noop,
    events: {
      async *[Symbol.asyncIterator]() {
        for (const event of emittedEvents) {
          yield event;
        }
      },
    },
  };
}

describe("agents-bridge thread registration", () => {
  it("registers a started thread with trimmed parent/title and omits a self-parent", async () => {
    const threadEventStore = createThreadEventStore();
    const registerThread = vi.fn();
    const lifecycleTracker = createThreadLifecycleTracker(threadEventStore);
    const pendingRequestStore = createPendingRequestStore({ threadEventStore });
    const continuationTracker = createContinuationWakeTracker(threadEventStore);
    const bridge = createAgentsBridge({
      adapters: { claude: createFakeClaudeSpawnRuntime() },
      threadEventStore,
      lifecycleTracker,
      pendingRequestStore,
      continuationTracker,
      registerThread,
    });
    try {
      const session = await bridge.startSession({
        threadId: "external-review",
        provider: "claude",
        parentThreadId: "  agent:metre:main  ",
        title: "  外部审校  ",
      });
      expect(session.status).toBe("open");
      expect(registerThread).toHaveBeenCalledTimes(1);
      expect(registerThread).toHaveBeenCalledWith({
        threadId: "external-review",
        parentThreadId: "agent:metre:main",
        title: "外部审校",
      });

      registerThread.mockClear();
      await bridge.startSession({
        threadId: "self-parent-review",
        provider: "claude",
        parentThreadId: " self-parent-review ",
        title: "  ",
      });
      expect(registerThread).toHaveBeenCalledWith({ threadId: "self-parent-review" });
    } finally {
      await bridge.closeAll();
    }
  });

  it("resumes a requested provider thread, normalizes native ids, and tracks provider_session updates", async () => {
    const threadEventStore = createThreadEventStore();
    const registerThread = vi.fn();
    const codexRuntime = createFakeClaudeSpawnRuntime(undefined, {
      resumeThread: () => ({ thread: { id: "codex-native-id" } }),
      events: [
        {
          kind: "provider_session.updated",
          threadId: "resumed-codex-thread",
          providerThreadId: "rotated-codex-id",
        },
      ],
    });
    const ensureThread = vi.fn(codexRuntime.ensureThread);
    const resumeThread = vi.fn(codexRuntime.resumeThread);
    const bridge = createAgentsBridge({
      adapters: { codex: { ...codexRuntime, ensureThread, resumeThread } },
      threadEventStore,
      registerThread,
    });
    try {
      const session = await bridge.startSession({
        threadId: "resumed-codex-thread",
        provider: "codex",
        providerThreadId: "  codex-native-id  ",
        policy: { cwd: "/tmp/work" },
      });
      expect(ensureThread).not.toHaveBeenCalled();
      expect(resumeThread).toHaveBeenCalledWith({
        threadId: "resumed-codex-thread",
        providerThreadId: "codex-native-id",
        policy: { cwd: "/tmp/work" },
      });
      expect(session.providerThreadId).toBe("codex-native-id");
      expect(registerThread).toHaveBeenCalledWith({ threadId: "resumed-codex-thread" });
      await waitFor(
        () => bridge.getSession("resumed-codex-thread")?.providerThreadId === "rotated-codex-id",
      );
      expect(bridge.getSession("resumed-codex-thread")?.providerThreadId).toBe("rotated-codex-id");
    } finally {
      await bridge.closeAll();
    }
  });

  it("keeps the requested provider thread id when the Claude adapter does not echo one", async () => {
    const threadEventStore = createThreadEventStore();
    const resumeThread = vi.fn(() => undefined);
    const bridge = createAgentsBridge({
      adapters: {
        claude: createFakeClaudeSpawnRuntime(undefined, {
          resumeThread,
          events: [],
        }),
      },
      threadEventStore,
    });
    try {
      const session = await bridge.startSession({
        threadId: "resumed-claude-thread",
        provider: "claude",
        providerThreadId: "  claude-native-id  ",
        model: "claude-sonnet-4-6",
      });
      expect(resumeThread).toHaveBeenCalledWith({
        threadId: "resumed-claude-thread",
        providerThreadId: "claude-native-id",
        policy: {},
        model: "claude-sonnet-4-6",
      });
      expect(session.providerThreadId).toBe("claude-native-id");
    } finally {
      await bridge.closeAll();
    }
  });

  it("prefers an echoed providerThreadId from Claude/Antigravity over the requested id", async () => {
    const threadEventStore = createThreadEventStore();
    const bridge = createAgentsBridge({
      adapters: {
        antigravity: createFakeClaudeSpawnRuntime(undefined, {
          resumeThread: () => ({ providerThreadId: "  anti-native-id  " }),
          events: [],
        }),
      },
      threadEventStore,
    });
    try {
      const session = await bridge.startSession({
        threadId: "resumed-anti-thread",
        provider: "antigravity",
        providerThreadId: "stale-anti-id",
      });
      expect(session.providerThreadId).toBe("anti-native-id");
    } finally {
      await bridge.closeAll();
    }
  });

  it("does not register a thread when resumeThread throws", async () => {
    const threadEventStore = createThreadEventStore();
    const registerThread = vi.fn();
    const bridge = createAgentsBridge({
      adapters: {
        claude: createFakeClaudeSpawnRuntime(undefined, {
          resumeThread: () => {
            throw new Error("resumeThread failed");
          },
          events: [],
        }),
      },
      threadEventStore,
      registerThread,
    });
    try {
      await expect(
        bridge.startSession({
          threadId: "failed-resume",
          provider: "claude",
          providerThreadId: "some-native-id",
        }),
      ).rejects.toThrow("resumeThread failed");
      expect(registerThread).not.toHaveBeenCalled();
      expect(bridge.getSession("failed-resume")).toBeNull();
    } finally {
      await bridge.closeAll();
    }
  });

  it("does not register a thread when ensureThread throws", async () => {
    const threadEventStore = createThreadEventStore();
    const registerThread = vi.fn();
    const brokenRuntime = createFakeClaudeSpawnRuntime(() => {
      throw new Error("ensureThread failed");
    });
    const bridge = createAgentsBridge({
      adapters: { claude: brokenRuntime },
      threadEventStore,
      registerThread,
    });
    try {
      await expect(
        bridge.startSession({
          threadId: "failed-ensure",
          provider: "claude",
          parentThreadId: "agent:metre:main",
          title: "外部审校",
        }),
      ).rejects.toThrow("ensureThread failed");
      expect(registerThread).not.toHaveBeenCalled();
      expect(bridge.getSession("failed-ensure")).toBeNull();
    } finally {
      await bridge.closeAll();
    }
  });
});

describe("agents-bridge barrel and factory", () => {
  it("lists all three official external providers and rejects unknown providers with RangeError", () => {
    expect(EXTERNAL_PROVIDERS).toEqual(["claude", "codex", "antigravity"]);
    for (const provider of EXTERNAL_PROVIDERS) {
      const adapter = createExternalProviderAdapter(provider);
      expect(() => assertSessionRuntime(adapter)).not.toThrow();
      adapter.close();
    }
    expect(() => createExternalProviderAdapter("unknown-provider")).toThrow(RangeError);
  });
});

describe("agents-bridge cross-adapter integration", () => {
  it("separates Claude, Codex, and ACP thinking from replies in the replay stream", async () => {
    const h = createHarness();
    try {
      for (const provider of EXTERNAL_PROVIDERS) {
        await h.bridge.startSession({ threadId: provider, provider, policy: { cwd: "/tmp/demo" } });
        await h.bridge.sendTurn({ threadId: provider, turnId: "turn", input: "fixture" });
      }
      h.claudeFake.send({
        type: "stream_event",
        event: {
          delta: { type: "thinking_delta", thinking: "Claude thought", estimated_tokens: 12 },
        },
      });
      h.claudeFake.send({
        type: "stream_event",
        event: { delta: { type: "text_delta", text: "Claude reply" } },
      });
      const codexTurn = { threadId: "codex-native-1", turnId: "codex-turn-1" };
      h.codexFake.send({
        method: "item/reasoning/summaryTextDelta",
        params: { ...codexTurn, itemId: "r", delta: "Codex thought" },
      });
      h.codexFake.send({
        method: "item/agentMessage/delta",
        params: { ...codexTurn, itemId: "m", delta: "Codex reply" },
      });
      h.agyFake.sendUpdate({
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "ACP object" },
      });
      h.agyFake.sendUpdate({
        sessionUpdate: "agent_thought_chunk",
        content: [{ type: "text", text: "ACP " }, { thinking: "array" }],
      });
      const reply = [
        { type: "text", text: "ACP " },
        { type: "text", text: "reply" },
      ];
      h.agyFake.sendUpdate({ sessionUpdate: "agent_message_chunk", content: reply });
      h.claudeFake.send({
        type: "result",
        subtype: "success",
        usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5 },
      });
      h.codexFake.send({
        method: "turn/completed",
        params: {
          ...codexTurn,
          turn: {
            id: "codex-turn-1",
            status: "completed",
            usage: { inputTokens: 11, outputTokens: 21 },
          },
        },
      });
      h.agyFake.finishPrompt();
      await waitFor(() =>
        EXTERNAL_PROVIDERS.every((provider) =>
          h.threadEventStore
            .replayAfter(provider)
            .events.some((event) => event.kind === "turn_completed"),
        ),
      );

      const messages = (provider: string) =>
        h.threadEventStore
          .replayAfter(provider)
          .events.filter((event) => ["agent_thinking", "assistant_message"].includes(event.kind))
          .map(({ kind, payload }) => ({ kind, payload }));
      expect(messages("claude")).toMatchObject([
        {
          kind: "agent_thinking",
          payload: { provider: "claude", text: "Claude thought", estimatedTokens: 12 },
        },
        { kind: "assistant_message", payload: { delta: "Claude reply" } },
      ]);
      expect(messages("codex")).toMatchObject([
        { kind: "agent_thinking", payload: { provider: "codex", text: "Codex thought" } },
        { kind: "assistant_message", payload: { delta: "Codex reply" } },
      ]);
      expect(messages("antigravity")).toMatchObject([
        { kind: "agent_thinking", payload: { provider: "antigravity", text: "ACP object" } },
        { kind: "agent_thinking", payload: { provider: "antigravity", text: "ACP array" } },
        { kind: "assistant_message", payload: { content: reply, text: "ACP reply" } },
      ]);

      const completed = (provider: string) =>
        h.threadEventStore
          .replayAfter(provider)
          .events.find((event) => event.kind === "turn_completed");
      expect(completed("claude")?.payload).toMatchObject({
        usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 5 },
      });
      expect(completed("codex")?.payload).toMatchObject({
        usage: { inputTokens: 11, outputTokens: 21 },
      });
      expect(completed("antigravity")?.payload).not.toHaveProperty("usage");
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("runs a full Claude Code turn with streaming, tool call, parent-escalated approval, and completion", async () => {
    const h = createHarness();
    try {
      h.registerChild("child-claude", "parent-main", "Claude 子会话");
      const session = await h.bridge.startSession({
        threadId: "child-claude",
        provider: "claude",
        parentThreadId: "parent-main",
        title: "Claude 子会话",
        policy: { runtimeMode: "approval-required", cwd: "/tmp/demo" },
      });
      expect(session.provider).toBe("claude");
      expect(session.status).toBe("open");

      await h.bridge.sendTurn({
        threadId: "child-claude",
        turnId: "turn-c1",
        input: "检查目录",
      });

      h.claudeFake.send({
        type: "stream_event",
        event: { delta: { type: "text_delta", text: "正在查看..." } },
      });
      h.claudeFake.send({
        type: "assistant",
        uuid: "u-1",
        message: {
          id: "m-1",
          content: [{ type: "tool_use", id: "tool-1", name: "Bash", input: { command: "ls" } }],
        },
      });
      h.claudeFake.send({
        type: "control_request",
        request_id: "claude-req-1",
        request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } },
      });

      await waitFor(() => h.childRequests.list("parent-main").length === 1);
      const escalated = h.childRequests.list("parent-main");
      expect(escalated[0]?.childThreadId).toBe("child-claude");
      expect(escalated[0]?.childTitle).toBe("Claude 子会话");
      expect(h.lifecycleTracker.getState("child-claude").state).toBe("waiting");

      const resolved = await h.bridge.respondApproval({
        threadId: "child-claude",
        requestId: escalated[0]!.id,
        decision: "allow",
      });
      expect(resolved.decision).toBe("allow");
      expect(h.pendingRequestStore.listPending("child-claude")).toEqual([]);
      expect(h.childRequests.list("parent-main")).toEqual([]);

      h.claudeFake.send({ type: "result", subtype: "success", is_error: false });

      await waitFor(() =>
        h.threadEventStore
          .replayAfter("child-claude")
          .events.some((event) => event.kind === "turn_completed"),
      );

      const events = h.threadEventStore.replayAfter("child-claude").events;
      expect(events.some((event) => event.kind === "assistant_message")).toBe(true);
      expect(events.some((event) => event.kind === "tool_call")).toBe(true);
      expect(events.some((event) => event.kind === "approval_request")).toBe(true);
      expect(h.lifecycleTracker.getState("child-claude").state).toBe("completed");
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("runs a Codex turn with approval escalation, completion, and consistent reconnect replayAfter", async () => {
    const h = createHarness();
    try {
      h.registerChild("child-codex", "parent-main", "Codex 子会话");
      await h.bridge.startSession({
        threadId: "child-codex",
        provider: "codex",
        parentThreadId: "parent-main",
        policy: { runtimeMode: "approval-required", cwd: "/tmp/demo" },
      });
      await h.bridge.sendTurn({
        threadId: "child-codex",
        turnId: "turn-x1",
        input: "跑单测",
      });

      h.codexFake.send({
        method: "item/agentMessage/delta",
        params: { threadId: "codex-native-1", turnId: "codex-turn-1", delta: "准备执行" },
      });
      h.codexFake.send({
        method: "item/started",
        params: {
          threadId: "codex-native-1",
          turnId: "codex-turn-1",
          item: { id: "cmd-1", type: "commandExecution", command: "pnpm test" },
        },
      });
      h.codexFake.send({
        id: 77,
        method: "item/commandExecution/requestApproval",
        params: { threadId: "codex-native-1", turnId: "codex-turn-1", command: "pnpm test" },
      });

      await waitFor(() => h.childRequests.list("parent-main").length === 1);
      const midSeq = h.threadEventStore.stats("child-codex").lastSequence;

      const req = h.childRequests.list("parent-main")[0]!;
      await h.bridge.respondApproval({
        threadId: "child-codex",
        requestId: req.id,
        decision: "accept",
      });

      h.codexFake.send({
        method: "item/completed",
        params: {
          threadId: "codex-native-1",
          turnId: "codex-turn-1",
          item: { id: "cmd-1", type: "commandExecution", status: "completed" },
        },
      });
      h.codexFake.send({
        method: "turn/completed",
        params: {
          threadId: "codex-native-1",
          turn: { id: "codex-turn-1", status: "completed" },
        },
      });

      await waitFor(() =>
        h.threadEventStore
          .replayAfter("child-codex")
          .events.some((event) => event.kind === "turn_completed"),
      );

      // Reconnect client using its last seen sequence: delta must match the exact tail.
      const full = h.threadEventStore.replayAfter("child-codex").events;
      const delta = h.threadEventStore.replayAfter("child-codex", midSeq);
      expect(delta.mode).toBe("delta");
      expect(delta.synchronized).toBe(true);
      expect(delta.events.map((e) => e.sequence)).toEqual(
        full.filter((e) => e.sequence > midSeq).map((e) => e.sequence),
      );
      expect(delta.events.some((e) => e.kind === "turn_completed")).toBe(true);
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("runs an Antigravity turn and wakes an idle parent thread when background work finishes", async () => {
    const h = createHarness();
    try {
      h.registerChild("child-agy", "parent-main", "Antigravity 子会话");
      h.continuationTracker.markThreadIdle("parent-main");

      await h.bridge.startSession({
        threadId: "child-agy",
        provider: "antigravity",
        parentThreadId: "parent-main",
        policy: { cwd: "/tmp/demo" },
      });
      await h.bridge.sendTurn({
        threadId: "child-agy",
        turnId: "turn-a1",
        input: "后台构建",
      });

      h.agyFake.sendUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "启动后台任务" },
      });
      h.agyFake.sendUpdate({
        sessionUpdate: "tool_call",
        toolCallId: "agy-job-1",
        kind: "execute",
        status: "in_progress",
      });
      h.agyFake.send({
        id: 88,
        method: "session/request_permission",
        params: {
          sessionId: "agy-native-1",
          toolCall: { toolCallId: "agy-job-1" },
          options: [
            { optionId: "opt-allow", name: "Allow once", kind: "allow_once" },
            { optionId: "opt-deny", name: "Deny", kind: "reject_once" },
          ],
        },
      });

      await waitFor(() => h.childRequests.list("parent-main").length === 1);
      expect(h.continuationTracker.getPendingWork("parent-main").map((j) => j.jobId)).toEqual([
        "agy-job-1",
      ]);

      await h.bridge.respondApproval({
        threadId: "child-agy",
        requestId: h.childRequests.list("parent-main")[0]!.id,
        decision: "allow",
      });

      h.agyFake.sendUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "agy-job-1",
        status: "completed",
      });
      h.agyFake.finishPrompt("end_turn");

      await waitFor(() =>
        h.threadEventStore
          .replayAfter("parent-main")
          .events.some((event) => event.kind === "continuation_wake"),
      );
      await waitFor(() =>
        h.threadEventStore
          .replayAfter("child-agy")
          .events.some((event) => event.kind === "turn_completed"),
      );

      const parentWake = h.threadEventStore
        .replayAfter("parent-main")
        .events.find((event) => event.kind === "continuation_wake");
      expect((parentWake?.payload as { jobId?: string } | undefined)?.jobId).toBe("agy-job-1");
      expect(h.continuationTracker.getPendingWork("parent-main")).toEqual([]);
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("cancels open pending approvals when stopSession interrupts mid-turn (zero dangling approvals)", async () => {
    const h = createHarness();
    try {
      h.registerChild("child-stop", "parent-main", "中断子会话");
      await h.bridge.startSession({
        threadId: "child-stop",
        provider: "claude",
        parentThreadId: "parent-main",
        policy: { runtimeMode: "approval-required", cwd: "/tmp/demo" },
      });
      await h.bridge.sendTurn({
        threadId: "child-stop",
        turnId: "turn-stop-1",
        input: "执行危险操作",
      });

      h.claudeFake.send({
        type: "control_request",
        request_id: "claude-dangling-1",
        request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "rm -rf x" } },
      });

      await waitFor(() => h.pendingRequestStore.listPending("child-stop").length === 1);
      const pendingId = h.pendingRequestStore.listPending("child-stop")[0]!.id;

      const stopped = await h.bridge.stopSession("child-stop", { reason: "user_cancelled" });
      expect(stopped.status).toBe("closed");
      expect(stopped.pendingRequestIds).toEqual([]);
      expect(h.pendingRequestStore.listPending("child-stop")).toEqual([]);
      expect(h.childRequests.list("parent-main")).toEqual([]);
      expect(h.pendingRequestStore.get(pendingId)?.state).toBe("cancelled");

      const closedEvent = h.threadEventStore
        .replayAfter("child-stop")
        .events.find((event) => event.kind === "session_closed");
      expect(closedEvent).toBeDefined();
      expect((closedEvent?.payload as { reason?: string } | undefined)?.reason).toBe(
        "user_cancelled",
      );
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("classifies quota errors as usage_limit without leaking raw credentials into the event log", async () => {
    const h = createHarness();
    try {
      h.codexFake.setMode("usage_limit");
      await h.bridge.startSession({
        threadId: "codex-quota",
        provider: "codex",
        policy: { cwd: "/tmp/demo" },
      });

      await expect(
        h.bridge.sendTurn({
          threadId: "codex-quota",
          turnId: "turn-q1",
          input: "hello",
        }),
      ).rejects.toThrow();

      await waitFor(() =>
        h.threadEventStore
          .replayAfter("codex-quota")
          .events.some((event) => event.kind === "turn_failed"),
      );

      const events = h.threadEventStore.replayAfter("codex-quota").events;
      const failed = events.find((event) => event.kind === "turn_failed");
      expect((failed?.payload as { failure?: unknown } | undefined)?.failure).toEqual({
        class: "usage_limit",
        resetAt: "2030-01-01T00:00:00Z",
      });
      const serialized = JSON.stringify(events);
      expect(serialized).not.toContain("sk-secret-codex-token");
      expect(serialized).not.toContain("Bearer");

      // Static hygiene check: coordinator never touches login/credential files or tokens.
      const source = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
      expect(source).not.toMatch(/\.claude\.json|auth\.json|keychain|process\.env\./i);
    } finally {
      await h.bridge.closeAll();
    }
  });
});
