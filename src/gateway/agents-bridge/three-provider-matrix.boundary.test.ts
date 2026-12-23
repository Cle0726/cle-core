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
  createAgentsBridge,
  createAntigravityAdapter,
  createClaudeAdapter,
  createCodexAdapter,
  type AntigravityChild,
  type AntigravitySpawn,
  type ClaudeSpawnImpl,
  type CodexChildProcess,
  type CodexSpawn,
  type ExternalProviderName,
} from "./index.js";

const PROVIDERS = ["claude", "codex", "antigravity"] as const;
type Provider = (typeof PROVIDERS)[number];

const THREAD_IDS: Record<Provider, string> = {
  claude: "matrix-thread-claude",
  codex: "matrix-thread-codex",
  antigravity: "matrix-thread-antigravity",
};

const TURN_IDS: Record<Provider, string> = {
  claude: "matrix-turn-claude",
  codex: "matrix-turn-codex",
  antigravity: "matrix-turn-antigravity",
};

const MARKERS: Record<Provider, string> = {
  claude: "MARK-CLAUDE-ALPHA",
  codex: "MARK-CODEX-BRAVO",
  antigravity: "MARK-AGY-CHARLIE",
};

const APPROVAL_IDS: Record<Provider, string | number> = {
  claude: "matrix-claude-approval",
  codex: 7101,
  antigravity: 8101,
};

const USAGE_RESET_AT = "2030-01-01T00:00:00Z";
const SECRET_BEARER = "Bearer sk-ant-secret-token-9999";
const SECRET_API_KEY = "api_key=secret-value";
const USAGE_FAILURE_TEXT = `429 usage limit reached|1893456000000 quota exhausted ${SECRET_BEARER} ${SECRET_API_KEY}`;
const SECRET_FRAGMENTS = [
  SECRET_BEARER,
  SECRET_API_KEY,
  "sk-ant-secret-token-9999",
  "secret-value",
  "Bearer",
  "api_key",
];

async function waitFor(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("timed out waiting for expected bridge state");
    }
    await new Promise<void>((resolve) => {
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

type PeerDecision = "allow" | "deny";
type Packet = Record<string, unknown>;
const record = (value: unknown): Packet =>
  value && typeof value === "object" ? (value as Packet) : {};
// The fake consumes only a valid native reply to its own request. A gateway
// state update or a response for another ID must not release the operation.
function nativeDecision(provider: Provider, packet: Packet): PeerDecision | undefined {
  if (provider === "claude") {
    const reply = record(packet.response);
    if (
      packet.type !== "control_response" ||
      reply.subtype !== "success" ||
      reply.request_id !== APPROVAL_IDS.claude
    ) {
      return;
    }
    const behavior = record(reply.response).behavior;
    return behavior === "allow" || behavior === "deny" ? behavior : undefined;
  }
  if (packet.id !== APPROVAL_IDS[provider] || packet.method !== undefined) {
    return;
  }
  const result = record(packet.result);
  if (provider === "codex") {
    return result.decision === "accept"
      ? "allow"
      : result.decision === "decline"
        ? "deny"
        : undefined;
  }
  const outcome = record(result.outcome);
  if (outcome.outcome === "cancelled") {
    return "deny";
  }
  if (outcome.outcome !== "selected") {
    return;
  }
  return outcome.optionId === "allow-once"
    ? "allow"
    : outcome.optionId === "deny"
      ? "deny"
      : undefined;
}

type OnPeerDecision = (provider: Provider, decision: PeerDecision) => void;
function createFakeClaudeSpawn(onDecision?: OnPeerDecision) {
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
      const decision = nativeDecision("claude", msg);
      if (decision) {
        onDecision?.("claude", decision);
      }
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
  return {
    spawnImpl,
    written,
    send,
    failTurn(message: string) {
      send({
        type: "result",
        subtype: "error_api",
        is_error: true,
        result: message,
        api_error_status: 429,
      });
    },
  };
}

function createFakeCodexSpawn(onDecision?: OnPeerDecision) {
  const written: Array<Record<string, unknown>> = [];
  let activeChild: FakePipeChild | null = null;
  let usageMessage: string | null = null;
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
      const decision = nativeDecision("codex", msg);
      if (decision) {
        onDecision?.("codex", decision);
      }
      if (msg.method === "initialize") {
        send({ id: msg.id, result: {} });
      } else if (msg.method === "thread/start") {
        send({ id: msg.id, result: { thread: { id: "codex-native-1" } } });
      } else if (msg.method === "turn/start") {
        if (usageMessage !== null) {
          send({
            id: msg.id,
            error: {
              code: 429,
              message: usageMessage,
              data: { resetAt: USAGE_RESET_AT },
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
    setUsageError(next: string | null) {
      usageMessage = next;
    },
  };
}

function createFakeAntigravitySpawn(onDecision?: OnPeerDecision) {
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
      const decision = nativeDecision("antigravity", msg);
      if (decision) {
        onDecision?.("antigravity", decision);
      }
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

type HarnessOptions = { maxItems?: number; onDecision?: OnPeerDecision };

function createHarness(options: HarnessOptions = {}) {
  let clock = 1000;
  const now = () => {
    clock += 10;
    return clock;
  };
  const claudeFake = createFakeClaudeSpawn(options.onDecision);
  const codexFake = createFakeCodexSpawn(options.onDecision);
  const agyFake = createFakeAntigravitySpawn(options.onDecision);

  const claude = createClaudeAdapter({ spawnImpl: claudeFake.spawnImpl, interruptSettleMs: 20 });
  const codex = createCodexAdapter({ spawnImpl: codexFake.spawnImpl, timeout: 5000 });
  const antigravity = createAntigravityAdapter({ spawnImpl: agyFake.spawnImpl, timeout: 5000 });

  const threadEventStore = createThreadEventStore(
    options.maxItems === undefined ? {} : { maxItems: options.maxItems },
  );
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
    events(threadId: string) {
      return threadEventStore.replayAfter(threadId).events;
    },
    registerChild(threadId: string, parentThreadId: string, title: string) {
      threadNodes.push({ threadId, parentThreadId, title });
    },
  };
}

type Harness = ReturnType<typeof createHarness>;

async function startProvider(h: Harness, provider: Provider, threadId = THREAD_IDS[provider]) {
  return h.bridge.startSession({
    threadId,
    provider,
    parentThreadId: "parent-main",
    title: `${provider} matrix session`,
    policy:
      provider === "antigravity"
        ? { cwd: "/tmp/matrix" }
        : { runtimeMode: "approval-required", cwd: "/tmp/matrix" },
  });
}

async function dispatchTurn(h: Harness, provider: Provider, threadId = THREAD_IDS[provider]) {
  return h.bridge.sendTurn({
    threadId,
    turnId: TURN_IDS[provider],
    input: `prompt ${MARKERS[provider]}`,
  });
}

function streamPartial(h: Harness, provider: Provider): void {
  const marker = MARKERS[provider];
  if (provider === "claude") {
    h.claudeFake.send({
      type: "stream_event",
      event: { delta: { type: "text_delta", text: marker } },
    });
    h.claudeFake.send({
      type: "assistant",
      uuid: "matrix-uuid-1",
      message: {
        id: "matrix-message-1",
        content: [
          { type: "tool_use", id: `tool-${provider}`, name: "Bash", input: { command: "ls" } },
        ],
      },
    });
    return;
  }
  if (provider === "codex") {
    h.codexFake.send({
      method: "item/agentMessage/delta",
      params: { threadId: "codex-native-1", turnId: "codex-turn-1", delta: marker },
    });
    h.codexFake.send({
      method: "item/started",
      params: {
        threadId: "codex-native-1",
        turnId: "codex-turn-1",
        item: { id: `tool-${provider}`, type: "commandExecution", command: "ls" },
      },
    });
    return;
  }
  h.agyFake.sendUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: marker },
  });
  h.agyFake.sendUpdate({
    sessionUpdate: "tool_call",
    toolCallId: `tool-${provider}`,
    kind: "execute",
    status: "in_progress",
  });
}

function raiseApproval(h: Harness, provider: Provider, rawId = APPROVAL_IDS[provider]): void {
  if (provider === "claude") {
    h.claudeFake.send({
      type: "control_request",
      request_id: String(rawId),
      request: {
        subtype: "can_use_tool",
        tool_name: "Bash",
        input: { command: "touch /tmp/matrix" },
      },
    });
    return;
  }
  if (provider === "codex") {
    h.codexFake.send({
      id: Number(rawId),
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "codex-native-1",
        turnId: "codex-turn-1",
        command: "touch /tmp/matrix",
      },
    });
    return;
  }
  h.agyFake.send({
    id: Number(rawId),
    method: "session/request_permission",
    params: {
      sessionId: "agy-native-1",
      toolCall: { toolCallId: `tool-${provider}` },
      options: [
        { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    },
  });
}

function finishTurn(h: Harness, provider: Provider): void {
  if (provider === "claude") {
    h.claudeFake.send({ type: "result", subtype: "success", is_error: false, result: "done" });
    return;
  }
  if (provider === "codex") {
    h.codexFake.send({
      method: "item/completed",
      params: {
        threadId: "codex-native-1",
        turnId: "codex-turn-1",
        item: { id: `tool-${provider}`, type: "commandExecution", status: "completed" },
      },
    });
    h.codexFake.send({
      method: "turn/completed",
      params: {
        threadId: "codex-native-1",
        turn: { id: "codex-turn-1", status: "completed" },
      },
    });
    return;
  }
  h.agyFake.sendUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: `tool-${provider}`,
    status: "completed",
  });
  h.agyFake.finishPrompt("end_turn");
}

function payloadOf(envelope: { payload: unknown }): Record<string, unknown> {
  return envelope.payload && typeof envelope.payload === "object"
    ? (envelope.payload as Record<string, unknown>)
    : {};
}

async function runConcurrentIsolation(h: Harness, stoppedProvider: Provider | null): Promise<void> {
  for (const provider of PROVIDERS) {
    h.registerChild(THREAD_IDS[provider], "parent-main", `${provider} concurrent`);
  }
  for (const provider of PROVIDERS) {
    await startProvider(h, provider);
  }
  for (const provider of PROVIDERS) {
    await dispatchTurn(h, provider);
  }
  for (const provider of PROVIDERS) {
    streamPartial(h, provider);
  }
  for (const provider of PROVIDERS) {
    raiseApproval(h, provider);
  }
  await Promise.all(
    PROVIDERS.map((provider) =>
      waitFor(() => h.pendingRequestStore.listPending(THREAD_IDS[provider]).length === 1),
    ),
  );

  const pendingIds = new Map(
    PROVIDERS.map((provider) => [
      provider,
      h.pendingRequestStore.listPending(THREAD_IDS[provider])[0]!.id,
    ]),
  );

  if (stoppedProvider !== null) {
    const stopped = await h.bridge.stopSession(THREAD_IDS[stoppedProvider], {
      reason: "matrix_isolation_stop",
    });
    expect(stopped.status).toBe("closed");
    expect(stopped.pendingRequestIds).toEqual([]);
    expect(h.pendingRequestStore.listPending(THREAD_IDS[stoppedProvider])).toEqual([]);
    await waitFor(() =>
      h.events(THREAD_IDS[stoppedProvider]).some((event) => event.kind === "session_closed"),
    );
    for (const provider of PROVIDERS) {
      if (provider === stoppedProvider) {
        continue;
      }
      expect(h.bridge.getSession(THREAD_IDS[provider])?.status).toBe("open");
      expect(
        h.pendingRequestStore.listPending(THREAD_IDS[provider]).map((item) => item.id),
      ).toEqual([pendingIds.get(provider)]);
    }
  }

  for (const provider of PROVIDERS) {
    if (provider === stoppedProvider) {
      continue;
    }
    const threadId = THREAD_IDS[provider];
    await h.bridge.respondApproval({
      threadId,
      requestId: pendingIds.get(provider)!,
      decision: "allow",
    });
    finishTurn(h, provider);
    await waitFor(() => h.events(threadId).some((event) => event.kind === "turn_completed"));
  }

  for (const provider of PROVIDERS) {
    const threadId = THREAD_IDS[provider];
    const log = h.events(threadId);
    expect(log.length).toBeGreaterThan(1);
    expect(log.every((event) => event.threadId === threadId)).toBe(true);
    const serialized = JSON.stringify(log);
    expect(serialized).toContain(MARKERS[provider]);
    for (const other of PROVIDERS) {
      if (other !== provider) {
        expect(serialized).not.toContain(MARKERS[other]);
      }
    }
    expect(log.some((event) => payloadOf(event).provider === provider)).toBe(true);

    if (provider === stoppedProvider) {
      expect(log.some((event) => event.kind === "session_closed")).toBe(true);
      expect(log.some((event) => event.kind === "turn_completed")).toBe(false);
      expect(h.bridge.getSession(threadId)?.status).toBe("closed");
      expect(h.lifecycleTracker.getState(threadId).state).toBe("interrupted");
    } else {
      expect(log.some((event) => event.kind === "turn_completed")).toBe(true);
      expect(log.some((event) => event.kind === "session_closed")).toBe(false);
      expect(h.bridge.getSession(threadId)?.status).toBe("open");
      expect(h.lifecycleTracker.getState(threadId).state).toBe("completed");
    }
  }
  expect(h.childRequests.list("parent-main")).toEqual([]);
}

// Only the fake peer that receives a wire-level grant will emit these
// harmless observations. No command or file edit ever runs in this fixture.
function emitApprovedOperation(h: Harness, provider: Provider) {
  const output = "synthetic-command-output";
  if (provider === "claude") {
    for (const [id, name, result] of [
      ["cmd", "Bash", { stdout: output, stderr: "" }],
      ["edit", "Edit", { structuredPatch: [{ oldStart: 1, newStart: 1 }] }],
    ] as const) {
      h.claudeFake.send({
        type: "assistant",
        message: { content: [{ type: "tool_use", id, name, input: {} }] },
      });
      h.claudeFake.send({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
        tool_use_result: result,
      });
    }
  } else if (provider === "codex") {
    const ids = { threadId: "codex-native-1", turnId: "codex-turn-1" };
    h.codexFake.send({
      method: "item/commandExecution/outputDelta",
      params: { ...ids, itemId: "cmd", delta: output },
    });
    h.codexFake.send({
      method: "turn/diff/updated",
      params: { ...ids, diff: "@@ synthetic change @@" },
    });
  } else {
    h.agyFake.sendUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: `tool-${provider}`,
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: output } }],
    });
    h.agyFake.sendUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "edit",
      kind: "edit",
      status: "completed",
      content: [{ type: "diff", path: "sample.txt", oldText: "before", newText: "after" }],
    });
  }
}

describe("K8-2 permission decisions consumed by the fake peers", () => {
  for (const provider of PROVIDERS) {
    for (const expected of ["allow", "deny"] as const) {
      it(`${provider}: the peer consumes ${expected}; only a grant releases command output and the patch`, async () => {
        const received: PeerDecision[] = [];
        const h = createHarness({
          onDecision: (source, decision) => {
            expect(source).toBe(provider);
            received.push(decision);
            if (decision === "allow") {
              emitApprovedOperation(h, source);
            }
          },
        });
        // None of these in-memory CLIs needs a file. Fail before a real read,
        // rather than actually opening credentials to see what was accessed.
        const rejectRead = () => {
          throw new Error("unexpected bridge filesystem read");
        };
        const reads = [
          vi.spyOn(fs, "readFileSync").mockImplementation(rejectRead),
          vi.spyOn(fs, "readFile").mockImplementation(rejectRead),
          vi.spyOn(fs, "openSync").mockImplementation(rejectRead),
          vi.spyOn(fs, "open").mockImplementation(rejectRead),
          vi.spyOn(fs.promises, "readFile").mockImplementation(rejectRead),
          vi.spyOn(fs.promises, "open").mockImplementation(rejectRead),
        ];
        const thread = THREAD_IDS[provider];
        try {
          await startProvider(h, provider);
          await dispatchTurn(h, provider);
          streamPartial(h, provider);
          raiseApproval(h, provider);
          await waitFor(() => h.pendingRequestStore.listPending(thread).length === 1);
          expect(received).toEqual([]);
          const cursor = h.threadEventStore.stats(thread).lastSequence;
          const pending = h.pendingRequestStore.listPending(thread)[0]!;
          await h.bridge.respondApproval({
            threadId: thread,
            requestId: pending.id,
            decision: expected,
          });
          await waitFor(() => received.length === 1);
          expect(received).toEqual([expected]);
          finishTurn(h, provider);
          await waitFor(() => h.events(thread).some((e) => e.kind === "turn_completed"));
          const replay = h.threadEventStore.replayAfter(thread, cursor);
          expect(replay.events).toEqual(h.events(thread).filter((e) => e.sequence > cursor));
          const payloads = replay.events.map((e) => payloadOf(e));
          const output = payloads.some(
            (v) =>
              v.delta === "synthetic-command-output" ||
              JSON.stringify(record(v.item).content)?.includes("synthetic-command-output"),
          );
          const patch = payloads.some((v) => {
            const item = record(v.item);
            return (
              (item.type === "diff" && item.hasDiff === true) ||
              (item.kind === "edit" &&
                Array.isArray(item.content) &&
                item.content.some((x) => record(x).type === "diff"))
            );
          });
          expect(output).toBe(expected === "allow");
          expect(patch).toBe(expected === "allow");
          expect(h.events(thread).some((e) => e.kind === "tool_call")).toBe(true);
          for (const read of reads) {
            expect(read).not.toHaveBeenCalled();
          }
        } finally {
          for (const read of reads) {
            read.mockRestore();
          }
          await h.bridge.closeAll();
        }
      });
    }
  }
});

describe("ACP permission choice scope", () => {
  it("a single refusal cancels on the wire if the peer offers no one-time refusal", async () => {
    const received: PeerDecision[] = [];
    const h = createHarness({ onDecision: (_provider, decision) => received.push(decision) });
    const threadId = THREAD_IDS.antigravity;
    try {
      await startProvider(h, "antigravity");
      await dispatchTurn(h, "antigravity");
      h.agyFake.send({
        id: APPROVAL_IDS.antigravity,
        method: "session/request_permission",
        params: {
          sessionId: "agy-native-1",
          toolCall: { toolCallId: "synthetic" },
          options: [
            { optionId: "always", kind: "allow_always" },
            { optionId: "never", kind: "reject_always" },
          ],
        },
      });
      await waitFor(() => h.pendingRequestStore.listPending(threadId).length === 1);
      const requestId = h.pendingRequestStore.listPending(threadId)[0]!.id;
      await expect(
        h.bridge.respondApproval({ threadId, requestId, decision: "allow" }),
      ).rejects.toThrow(/no allow_once/);
      await expect(
        h.bridge.respondApproval({ threadId, requestId, decision: "deny", optionId: "always" }),
      ).rejects.toThrow(/conflicts/);
      expect(received).toEqual([]);
      await h.bridge.respondApproval({ threadId, requestId, decision: "deny" });
      await waitFor(() => received.length === 1);
      expect(received).toEqual(["deny"]);
      expect(h.agyFake.written).toContainEqual({
        jsonrpc: "2.0",
        id: APPROVAL_IDS.antigravity,
        result: { outcome: { outcome: "cancelled" } },
      });
    } finally {
      await h.bridge.closeAll();
    }
  });
});

describe("K8-2 three-provider boundary matrix: scenario A (mid-turn stop)", () => {
  for (const provider of PROVIDERS) {
    it(`A-${provider}: stopSession closes the session, cancels the pending approval and leaves a replayable interruption envelope`, async () => {
      const h = createHarness();
      const threadId = THREAD_IDS[provider];
      try {
        h.registerChild(threadId, "parent-main", `${provider} stopped`);
        await startProvider(h, provider, threadId);
        await dispatchTurn(h, provider, threadId);
        streamPartial(h, provider);
        raiseApproval(h, provider);

        await waitFor(() => h.pendingRequestStore.listPending(threadId).length === 1);
        const pendingId = h.pendingRequestStore.listPending(threadId)[0]!.id;

        const stopped = await h.bridge.stopSession(threadId, { reason: "user_cancelled" });
        expect(stopped.status).toBe("closed");
        expect(stopped.activeTurnId).toBeNull();
        expect(stopped.pendingRequestIds).toEqual([]);
        expect(h.pendingRequestStore.listPending(threadId)).toEqual([]);
        expect(h.pendingRequestStore.get(pendingId)?.state).toBe("cancelled");
        expect(h.childRequests.list("parent-main")).toEqual([]);

        await waitFor(() => h.events(threadId).some((event) => event.kind === "turn_failed"));
        const log = h.events(threadId);
        const closed = log.find((event) => event.kind === "session_closed");
        expect(closed).toBeDefined();
        expect(payloadOf(closed!).reason).toBe("user_cancelled");
        // Depending on provider adapter ordering, the adapter itself may emit the
        // cancellation event before the bridge snapshots the id into session_closed.
        // What must hold for every provider: the session closed envelope carries the
        // cancellation list field, and the pending record reached `cancelled`.
        expect(Array.isArray(payloadOf(closed!).cancelledPendingIds)).toBe(true);
        const cancellationEvents = h
          .events(threadId)
          .filter(
            (event) =>
              event.kind === "approval_request" &&
              payloadOf(event).status === "cancelled" &&
              String(payloadOf(event).requestId) === pendingId,
          );
        const pendingCancellationEvents = h
          .events(threadId)
          .filter((event) => event.kind === "pending_request" && payloadOf(event).id === pendingId);
        expect(
          cancellationEvents.length > 0 ||
            pendingCancellationEvents.some((event) => payloadOf(event).state === "cancelled"),
        ).toBe(true);
        expect(
          log.some(
            (event) =>
              event.kind === "turn_failed" &&
              ["interrupted", "cancelled"].includes(String(payloadOf(event).status)),
          ),
        ).toBe(true);
        expect(
          log.some(
            (event) => event.kind === "lifecycle" && payloadOf(event).state === "interrupted",
          ),
        ).toBe(true);
        expect(log.every((event) => event.threadId === threadId)).toBe(true);
      } finally {
        await h.bridge.closeAll();
      }
    });
  }
});

describe("K8-2 three-provider boundary matrix: scenario B (reconnect replay)", () => {
  for (const provider of PROVIDERS) {
    it(`B-${provider}-delta: replayAfter returns the exact server-side tail in delta mode with synchronized=true`, async () => {
      const h = createHarness();
      const threadId = `replay-delta-${provider}`;
      try {
        await startProvider(h, provider, threadId);
        await dispatchTurn(h, provider, threadId);
        streamPartial(h, provider);
        await waitFor(() => h.events(threadId).some((event) => event.kind === "tool_call"));

        // Client records its cursor mid-turn, then disconnects before completion.
        const cursor = h.threadEventStore.stats(threadId).lastSequence;
        finishTurn(h, provider);
        await waitFor(() => h.events(threadId).some((event) => event.kind === "turn_completed"));

        const full = h.events(threadId);
        const delta = h.threadEventStore.replayAfter(threadId, cursor);
        expect(delta.mode).toBe("delta");
        expect(delta.synchronized).toBe(true);
        expect(delta.events).toEqual(full.filter((event) => event.sequence > cursor));
        expect(delta.events.map((event) => event.kind)).toContain("turn_completed");
        expect(delta.events.every((event) => event.threadId === threadId)).toBe(true);
        expect(delta.events.some((event) => payloadOf(event).provider === provider)).toBe(true);
      } finally {
        await h.bridge.closeAll();
      }
    });

    it(`B-${provider}-snapshot: a cursor evicted by a small maxItems window degrades to a synchronized snapshot`, async () => {
      const h = createHarness({ maxItems: 3 });
      const threadId = `replay-snapshot-${provider}`;
      try {
        await startProvider(h, provider, threadId);
        const staleCursor = h.threadEventStore.stats(threadId).lastSequence;
        await dispatchTurn(h, provider, threadId);
        streamPartial(h, provider);
        await waitFor(() => h.events(threadId).some((event) => event.kind === "tool_call"));
        finishTurn(h, provider);
        await waitFor(() => h.events(threadId).some((event) => event.kind === "turn_completed"));

        const stats = h.threadEventStore.stats(threadId);
        expect(stats.prunedUpTo).toBeGreaterThan(staleCursor);
        const replay = h.threadEventStore.replayAfter(threadId, staleCursor);
        expect(replay).toMatchObject({
          mode: "snapshot",
          synchronized: true,
          snapshotSequence: stats.lastSequence,
        });
        expect(replay.events.length).toBeLessThanOrEqual(3);
        expect(replay.events.map((event) => event.sequence)).toEqual(
          Array.from(
            { length: stats.retainedCount },
            (_, index) => stats.lastSequence - stats.retainedCount + 1 + index,
          ),
        );
        expect(replay.events.at(-1)?.kind).toBe("turn_completed");
        expect(replay.events.every((event) => event.threadId === threadId)).toBe(true);
      } finally {
        await h.bridge.closeAll();
      }
    });
  }
});

describe("K8-2 three-provider boundary matrix: scenario C (quota exhaustion and redaction)", () => {
  for (const provider of PROVIDERS) {
    it(`C-${provider}: usage_limit is classified exactly and no simulated credential reaches the event log`, async () => {
      const h = createHarness();
      const threadId = `quota-${provider}`;
      try {
        await startProvider(h, provider, threadId);

        if (provider === "claude") {
          await dispatchTurn(h, provider, threadId);
          h.claudeFake.failTurn(USAGE_FAILURE_TEXT);
        } else if (provider === "codex") {
          h.codexFake.setUsageError(USAGE_FAILURE_TEXT);
          await expect(dispatchTurn(h, provider, threadId)).rejects.toThrow();
        } else {
          await dispatchTurn(h, provider, threadId);
          await waitFor(() => h.agyFake.written.some((msg) => msg.method === "session/prompt"));
          h.agyFake.failPrompt({
            code: 429,
            message: USAGE_FAILURE_TEXT,
            data: { resetAt: USAGE_RESET_AT },
          });
        }

        await waitFor(() => h.events(threadId).some((event) => event.kind === "turn_failed"));
        const failed = h.events(threadId).find((event) => event.kind === "turn_failed");
        const failure = payloadOf(failed!).failure as
          | { class?: string; resetAt?: unknown }
          | undefined;
        expect(failure?.class).toBe("usage_limit");
        expect(failure?.class).not.toBe("unknown");
        expect(failure?.class).not.toBe("auth");
        expect(failure?.resetAt).toBeDefined();
        expect(payloadOf(failed!).provider).toBe(provider);
        expect(h.lifecycleTracker.getState(threadId).state).toBe("failed");

        const serialized = JSON.stringify(h.events(threadId));
        for (const fragment of SECRET_FRAGMENTS) {
          expect(serialized).not.toContain(fragment);
        }
      } finally {
        await h.bridge.closeAll();
      }
    });
  }
});

describe("K8-2 three-provider boundary matrix: scenario D (concurrent isolation)", () => {
  it("D-claude: stopping Claude leaves Codex and Antigravity pending, streams and completions untouched", async () => {
    const h = createHarness();
    try {
      await runConcurrentIsolation(h, "claude");
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("D-codex: stopping Codex leaves Claude and Antigravity pending, streams and completions untouched", async () => {
    const h = createHarness();
    try {
      await runConcurrentIsolation(h, "codex");
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("D-antigravity: stopping Antigravity leaves Claude and Codex pending, streams and completions untouched", async () => {
    const h = createHarness();
    try {
      await runConcurrentIsolation(h, "antigravity");
    } finally {
      await h.bridge.closeAll();
    }
  });

  it("D-all: three interleaved provider turns all complete without cross-thread event contamination", async () => {
    const h = createHarness();
    try {
      await runConcurrentIsolation(h, null);
      for (const provider of PROVIDERS) {
        expect(h.bridge.getSession(THREAD_IDS[provider])?.status).toBe("open");
        expect(h.events(THREAD_IDS[provider]).some((e) => e.kind === "turn_completed")).toBe(true);
      }
    } finally {
      await h.bridge.closeAll();
    }
  });
});

describe("K8-2 three-provider boundary matrix: provider registry", () => {
  it("drives exactly the three official external providers through one bridge instance", () => {
    const names: readonly ExternalProviderName[] = PROVIDERS;
    expect([...names]).toEqual(["claude", "codex", "antigravity"]);
    expect(new Set(Object.values(THREAD_IDS)).size).toBe(3);
    expect(new Set(Object.values(MARKERS)).size).toBe(3);
  });
});
