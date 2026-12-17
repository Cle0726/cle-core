/**
 * Unit and runtime integration tests for K8-3: Chat-Run -> ThreadEventsSubsystem bridge.
 */
import { describe, expect, it, vi } from "vitest";
import { createEmptyPluginRegistry } from "../plugins/registry.js";
import {
  releasePinnedPluginChannelRegistry,
  releasePinnedPluginHttpRouteRegistry,
  releasePinnedPluginSessionExtensionRegistry,
} from "../plugins/runtime.js";
import { createGatewayBroadcaster } from "./server-broadcast.js";
import { createThreadEventsHandlers } from "./server-methods/thread-events.js";
import { createGatewayRuntimeState } from "./server-runtime-state.js";
import type { GatewayWsClient } from "./server/ws-types.js";
import {
  CHAT_BRIDGE_EVENT_KINDS,
  createChatThreadEventsBridge,
  inferParentThreadId,
} from "./thread-events-chat-bridge.js";
import {
  createThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "./thread-events-subsystem.js";

type RecordingSocket = {
  bufferedAmount: number;
  sent: Array<{ type?: string; event?: string; payload?: unknown; seq?: number }>;
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function makeRecordingSocket(): RecordingSocket {
  const sent: RecordingSocket["sent"] = [];
  const send = vi.fn((raw: string) => {
    sent.push(JSON.parse(raw) as RecordingSocket["sent"][number]);
  });
  return {
    bufferedAmount: 0,
    sent,
    send,
    close: vi.fn(),
  };
}

function makeWsClient(
  connId: string,
  socket: RecordingSocket,
  role: "operator" | "node",
  scopes: string[],
): GatewayWsClient {
  return {
    connId,
    socket: socket as unknown as GatewayWsClient["socket"],
    connect: {
      role,
      scopes,
      client: { id: connId, version: "test", platform: "test", mode: "test" },
      minProtocol: 1,
      maxProtocol: 1,
    },
  } as unknown as GatewayWsClient;
}

function invokeReplay(subsystem: ThreadEventsSubsystem, threadId: string, afterSequence?: number) {
  const handler = createThreadEventsHandlers(subsystem)["thread.events.replay"];
  if (!handler) {
    throw new Error("missing thread.events.replay handler");
  }
  const calls: Array<{ ok: boolean; payload?: unknown; error?: unknown }> = [];
  handler({
    req: { type: "req", id: "replay", method: "thread.events.replay", params: {} },
    params: { threadId, ...(afterSequence !== undefined ? { afterSequence } : {}) },
    client: null,
    isWebchatConnect: () => false,
    respond: (ok, payload, error) => calls.push({ ok, payload, error }),
    context: {} as never,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.ok).toBe(true);
  return calls[0]?.payload as {
    threadId: string;
    mode: "snapshot" | "delta";
    events: Array<{
      sequence: number;
      kind: string;
      payload: Record<string, unknown>;
      commandId?: string;
    }>;
    lastSequence: number;
    synchronized: true;
  };
}

describe("inferParentThreadId", () => {
  it("prefers explicit spawnedBy, then parentSessionKey, then nested :subagent: prefix", () => {
    expect(
      inferParentThreadId("agent:main:subagent:child-1", {
        spawnedBy: "agent:main:main",
        parentSessionKey: "agent:main:other",
      }),
    ).toBe("agent:main:main");
    expect(
      inferParentThreadId("agent:main:subagent:child-1", {
        parentSessionKey: "agent:main:discord:channel:42",
      }),
    ).toBe("agent:main:discord:channel:42");
    expect(inferParentThreadId("agent:main:subagent:parent-1:subagent:child-2")).toBe(
      "agent:main:subagent:parent-1",
    );
    expect(inferParentThreadId("agent:main:main:subagent:child-1")).toBe("agent:main:main");
  });

  it("returns undefined for top-level keys, depth-1 subagent without spawnedBy, or self-parent", () => {
    expect(inferParentThreadId("agent:main:main")).toBeUndefined();
    expect(inferParentThreadId("agent:main:subagent:worker-1")).toBeUndefined();
    expect(
      inferParentThreadId("agent:main:main", {
        spawnedBy: "agent:main:main",
        parentSessionKey: "agent:main:main",
      }),
    ).toBeUndefined();
  });
});

describe("createChatThreadEventsBridge", () => {
  it("validates constructor arguments", () => {
    expect(() => createChatThreadEventsBridge(null as unknown as ThreadEventsSubsystem)).toThrow(
      TypeError,
    );
    const subsystem = createThreadEventsSubsystem();
    expect(() => createChatThreadEventsBridge(subsystem, { maxTrackedRuns: 0 })).toThrow(TypeError);
    expect(() => createChatThreadEventsBridge(subsystem, { maxTrackedRuns: 1.5 })).toThrow(
      TypeError,
    );
  });

  it("registers thread once on first delta, marks running, and deduplicates subsequent deltas", () => {
    const subsystem = createThreadEventsSubsystem();
    const emitted: Array<{ kind: string; sequence: number; threadId: string }> = [];
    subsystem.subscribe((env) =>
      emitted.push({ kind: env.kind, sequence: env.sequence, threadId: env.threadId }),
    );
    const bridge = createChatThreadEventsBridge(subsystem);

    bridge.handleChatEvent({
      runId: "run-1",
      sessionKey: "agent:main:main",
      agentId: "main",
      seq: 1,
      state: "delta",
      deltaText: "Hello",
    });

    // 10 more delta frames for the same runId must not duplicate events or throw on running->running.
    for (let i = 2; i <= 11; i += 1) {
      expect(() =>
        bridge.handleChatEvent({
          runId: "run-1",
          sessionKey: "agent:main:main",
          seq: i,
          state: "delta",
          deltaText: ` chunk-${i}`,
        }),
      ).not.toThrow();
    }

    expect(subsystem.listThreads()).toEqual([{ threadId: "agent:main:main" }]);
    expect(subsystem.lifecycle.getState("agent:main:main").state).toBe("running");
    expect(subsystem.lifecycle.toMetreBoardStatus("agent:main:main")).toBe("run");

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual({
      kind: CHAT_BRIDGE_EVENT_KINDS.started,
      sequence: 1,
      threadId: "agent:main:main",
    });

    const replay = invokeReplay(subsystem, "agent:main:main");
    expect(replay.events).toHaveLength(1);
    expect(replay.events[0]?.commandId).toBe("run-1");
    expect(replay.events[0]?.payload).toEqual({
      runId: "run-1",
      state: "running",
      agentId: "main",
      seq: 1,
    });
  });

  it("transitions lifecycle and appends terminal envelopes for final, aborted, and error", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createChatThreadEventsBridge(subsystem);

    // 1. final -> completed
    bridge.handleChatEvent({ runId: "r-final", sessionKey: "s-final", state: "delta" });
    bridge.handleChatEvent({
      runId: "r-final",
      sessionKey: "s-final",
      state: "final",
      stopReason: "end_turn",
      seq: 4,
    });
    expect(subsystem.lifecycle.getState("s-final").state).toBe("completed");
    expect(subsystem.lifecycle.toMetreBoardStatus("s-final")).toBe("done");
    const finalEvents = invokeReplay(subsystem, "s-final").events;
    expect(finalEvents.map((e) => e.kind)).toEqual([
      CHAT_BRIDGE_EVENT_KINDS.started,
      CHAT_BRIDGE_EVENT_KINDS.final,
    ]);
    expect(finalEvents[1]?.payload).toEqual({
      runId: "r-final",
      state: "final",
      lifecycleState: "completed",
      seq: 4,
      stopReason: "end_turn",
    });

    // 2. aborted -> aborted
    bridge.handleChatEvent({ runId: "r-abort", sessionKey: "s-abort", state: "delta" });
    bridge.handleChatEvent({
      runId: "r-abort",
      sessionKey: "s-abort",
      state: "aborted",
      stopReason: "user",
    });
    expect(subsystem.lifecycle.getState("s-abort").state).toBe("aborted");
    expect(subsystem.lifecycle.toMetreBoardStatus("s-abort")).toBe("fail");
    const abortEvents = invokeReplay(subsystem, "s-abort").events;
    expect(abortEvents.map((e) => e.kind)).toEqual([
      CHAT_BRIDGE_EVENT_KINDS.started,
      CHAT_BRIDGE_EVENT_KINDS.aborted,
    ]);
    expect(abortEvents[1]?.payload).toEqual({
      runId: "r-abort",
      state: "aborted",
      lifecycleState: "aborted",
      stopReason: "user",
    });

    // 3. error -> failed (including truncation of oversized errorMessage)
    const hugeError = "E".repeat(5000);
    bridge.handleChatEvent({ runId: "r-err", sessionKey: "s-err", state: "delta" });
    bridge.handleChatEvent({
      runId: "r-err",
      sessionKey: "s-err",
      state: "error",
      errorMessage: hugeError,
      errorKind: "timeout",
    });
    expect(subsystem.lifecycle.getState("s-err").state).toBe("failed");
    expect(subsystem.lifecycle.toMetreBoardStatus("s-err")).toBe("fail");
    const errEvents = invokeReplay(subsystem, "s-err").events;
    expect(errEvents.map((e) => e.kind)).toEqual([
      CHAT_BRIDGE_EVENT_KINDS.started,
      CHAT_BRIDGE_EVENT_KINDS.error,
    ]);
    expect(errEvents[1]?.payload.state).toBe("error");
    expect(errEvents[1]?.payload.lifecycleState).toBe("failed");
    expect(errEvents[1]?.payload.errorKind).toBe("timeout");
    const recordedError = errEvents[1]?.payload.errorMessage;
    expect(typeof recordedError).toBe("string");
    expect(String(recordedError).length).toBeLessThan(hugeError.length);
  });

  it("handles multi-turn runs smoothly on the same sessionKey without invalid lifecycle transitions", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createChatThreadEventsBridge(subsystem);
    const key = "agent:main:main";

    // Turn 1: delta -> final (idle -> running -> completed)
    bridge.handleChatEvent({ runId: "run-1", sessionKey: key, state: "delta" });
    expect(subsystem.lifecycle.getState(key).state).toBe("running");
    bridge.handleChatEvent({ runId: "run-1", sessionKey: key, state: "final" });
    expect(subsystem.lifecycle.getState(key).state).toBe("completed");

    // Duplicate final and late delta for run-1 are ignored.
    bridge.handleChatEvent({ runId: "run-1", sessionKey: key, state: "final" });
    bridge.handleChatEvent({ runId: "run-1", sessionKey: key, state: "delta" });
    expect(subsystem.lifecycle.getState(key).state).toBe("completed");

    // Turn 2: delta -> final (completed -> queued -> running -> completed)
    bridge.handleChatEvent({ runId: "run-2", sessionKey: key, state: "delta" });
    expect(subsystem.lifecycle.getState(key).state).toBe("running");
    bridge.handleChatEvent({ runId: "run-2", sessionKey: key, state: "final" });
    expect(subsystem.lifecycle.getState(key).state).toBe("completed");

    // Turn 3: delta -> error (completed -> queued -> running -> failed)
    bridge.handleChatEvent({ runId: "run-3", sessionKey: key, state: "delta" });
    expect(subsystem.lifecycle.getState(key).state).toBe("running");
    bridge.handleChatEvent({
      runId: "run-3",
      sessionKey: key,
      state: "error",
      errorMessage: "rate limited",
    });
    expect(subsystem.lifecycle.getState(key).state).toBe("failed");

    // Turn 4: direct final without preceding delta (failed -> queued -> running -> completed)
    bridge.handleChatEvent({ runId: "run-4", sessionKey: key, state: "final" });
    expect(subsystem.lifecycle.getState(key).state).toBe("completed");

    const replay = invokeReplay(subsystem, key);
    const kinds = replay.events.map((e) => e.kind);
    expect(kinds).toEqual([
      "run.started",
      "run.completed",
      "lifecycle", // queued before run-2
      "run.started",
      "run.completed",
      "lifecycle", // queued before run-3
      "run.started",
      "run.failed",
      "lifecycle", // queued before run-4
      "run.completed",
    ]);
    // Global sequences remain strictly ascending across all turns.
    for (let i = 1; i < replay.events.length; i += 1) {
      expect(replay.events[i]!.sequence).toBeGreaterThan(replay.events[i - 1]!.sequence);
    }
    expect(subsystem.listThreads()).toHaveLength(1);
  });

  it("handles direct terminal frames on a fresh session and keeps continuation active/idle synced", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createChatThreadEventsBridge(subsystem);

    // Direct final on brand-new session without delta.
    bridge.handleChatEvent({ runId: "inject-1", sessionKey: "s-direct", state: "final" });
    expect(subsystem.listThreads()).toEqual([{ threadId: "s-direct" }]);
    expect(subsystem.lifecycle.getState("s-direct").state).toBe("completed");
    expect(invokeReplay(subsystem, "s-direct").events.map((e) => e.kind)).toEqual([
      "run.completed",
    ]);

    // Continuation wake: job finishing during active run does not wake; job finishing after final wakes.
    subsystem.continuation.registerBackgroundWork("s-cont", "job-active", { cmd: "a" });
    subsystem.continuation.registerBackgroundWork("s-cont", "job-idle", { cmd: "b" });
    bridge.handleChatEvent({ runId: "r-cont", sessionKey: "s-cont", state: "delta" });
    expect(subsystem.continuation.markBackgroundWorkDone("s-cont", "job-active").woke).toBe(false);
    bridge.handleChatEvent({ runId: "r-cont", sessionKey: "s-cont", state: "final" });
    expect(subsystem.continuation.markBackgroundWorkDone("s-cont", "job-idle").woke).toBe(true);
  });

  it("preserves existing thread title on auto-registration and wires subagent parentThreadId", () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.registerThread({ threadId: "agent:main:main", title: "Main Session" });
    subsystem.registerThread({ threadId: "agent:main:subagent:child-1", title: "Worker" });

    const bridge = createChatThreadEventsBridge(subsystem);
    bridge.handleChatEvent({
      runId: "r-parent",
      sessionKey: "agent:main:main",
      state: "delta",
    });
    bridge.handleChatEvent({
      runId: "r-child",
      sessionKey: "agent:main:subagent:child-1",
      spawnedBy: "agent:main:main",
      state: "delta",
    });

    const threads = new Map(subsystem.listThreads().map((row) => [row.threadId, row]));
    expect(threads.get("agent:main:main")).toEqual({
      threadId: "agent:main:main",
      title: "Main Session",
    });
    expect(threads.get("agent:main:subagent:child-1")).toEqual({
      threadId: "agent:main:subagent:child-1",
      parentThreadId: "agent:main:main",
      title: "Worker",
    });

    // Descendant pending requests now project onto the parent automatically.
    subsystem.pending.registerPending({
      id: "req-1",
      threadId: "agent:main:subagent:child-1",
      source: "exec_approval",
      at: 100,
    });
    const escalated = subsystem.childRequests.list("agent:main:main");
    expect(escalated.map((item) => item.id)).toEqual(["req-1"]);
    expect(escalated[0]?.childTitle).toBe("Worker");
  });

  it("safely ignores malformed payloads and isolates unexpected errors without throwing", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createChatThreadEventsBridge(subsystem);

    const badPayloads: unknown[] = [
      null,
      undefined,
      "chat",
      42,
      {},
      { runId: "r1", state: "delta" },
      { sessionKey: "s1", state: "delta" },
      { runId: "   ", sessionKey: "s1", state: "delta" },
      { runId: "r1", sessionKey: "   ", state: "delta" },
      { runId: "r1", sessionKey: "s1", state: "unknown" },
      { runId: 123, sessionKey: "s1", state: "delta" },
      Object.defineProperty({}, "sessionKey", {
        get() {
          throw new Error("hostile getter");
        },
      }),
    ];

    for (const payload of badPayloads) {
      expect(() => bridge.handleChatEvent(payload)).not.toThrow();
    }
    expect(subsystem.listThreads()).toEqual([]);
    expect(bridge.trackedRunCount()).toBe(0);

    // Even if the underlying subsystem throws unexpectedly, handleChatEvent stays isolated.
    const brokenSubsystem = {
      ...subsystem,
      registerThread: () => {
        throw new Error("boom");
      },
    } as ThreadEventsSubsystem;
    const isolatedBridge = createChatThreadEventsBridge(brokenSubsystem);
    expect(() =>
      isolatedBridge.handleChatEvent({ runId: "r1", sessionKey: "s1", state: "delta" }),
    ).not.toThrow();
  });

  it("bounds internal tracked run memory via FIFO eviction and supports reset()", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createChatThreadEventsBridge(subsystem, { maxTrackedRuns: 3 });

    for (let i = 1; i <= 5; i += 1) {
      bridge.handleChatEvent({ runId: `run-${i}`, sessionKey: `s-${i}`, state: "delta" });
      bridge.handleChatEvent({ runId: `run-${i}`, sessionKey: `s-${i}`, state: "final" });
    }
    expect(bridge.trackedRunCount()).toBe(3);

    bridge.reset();
    expect(bridge.trackedRunCount()).toBe(0);
  });
});

describe("gateway broadcaster and runtime-state thread-events wiring", () => {
  it("guards thread.event broadcasts behind operator.read scope", () => {
    const pairingSocket = makeRecordingSocket();
    const nodeSocket = makeRecordingSocket();
    const readSocket = makeRecordingSocket();
    const writeSocket = makeRecordingSocket();
    const adminSocket = makeRecordingSocket();

    const clients = new Set<GatewayWsClient>([
      makeWsClient("c-pair", pairingSocket, "operator", ["operator.pairing"]),
      makeWsClient("c-node", nodeSocket, "node", []),
      makeWsClient("c-read", readSocket, "operator", ["operator.read"]),
      makeWsClient("c-write", writeSocket, "operator", ["operator.write"]),
      makeWsClient("c-admin", adminSocket, "operator", ["operator.admin"]),
    ]);

    const { broadcast } = createGatewayBroadcaster({ clients });
    broadcast("thread.event", {
      id: "tev_1",
      sequence: 1,
      threadId: "agent:main:main",
      kind: "run.started",
      at: 1000,
      payload: { runId: "r1", state: "running" },
    });

    expect(pairingSocket.send).not.toHaveBeenCalled();
    expect(nodeSocket.send).not.toHaveBeenCalled();
    expect(readSocket.sent.map((f) => f.event)).toEqual(["thread.event"]);
    expect(writeSocket.sent.map((f) => f.event)).toEqual(["thread.event"]);
    expect(adminSocket.sent.map((f) => f.event)).toEqual(["thread.event"]);
  });

  it("bridges live chat broadcasts into thread-events, forwards thread.event to WS clients, and cleans up on close", async () => {
    const subsystem = createThreadEventsSubsystem();
    const runtimeState = await createGatewayRuntimeState({
      cfg: {},
      bindHost: "127.0.0.1",
      port: 0,
      controlUiEnabled: false,
      controlUiBasePath: "/",
      openAiChatCompletionsEnabled: false,
      openResponsesEnabled: false,
      resolvedAuth: {} as never,
      getResolvedAuth: () => ({}) as never,
      isTerminalEnabled: () => false,
      hooksConfig: () => null,
      getHookClientIpConfig: () => ({}) as never,
      pluginRegistry: createEmptyPluginRegistry(),
      deps: {} as never,
      log: { info: () => {}, warn: () => {} },
      logHooks: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never,
      logPlugins: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never,
      threadEventsSubsystem: subsystem,
    });

    try {
      const readSocket = makeRecordingSocket();
      runtimeState.clients.add(makeWsClient("c-ui", readSocket, "operator", ["operator.read"]));

      // Simulate a live chat run: 3 deltas followed by final.
      runtimeState.broadcast("chat", {
        runId: "live-1",
        sessionKey: "agent:main:main",
        state: "delta",
        deltaText: "Hi",
      });
      runtimeState.broadcast("chat", {
        runId: "live-1",
        sessionKey: "agent:main:main",
        state: "delta",
        deltaText: " there",
      });
      runtimeState.broadcast("chat", {
        runId: "live-1",
        sessionKey: "agent:main:main",
        state: "delta",
        deltaText: "!",
      });
      runtimeState.broadcast("chat", {
        runId: "live-1",
        sessionKey: "agent:main:main",
        state: "final",
        stopReason: "end_turn",
      });

      // Exact frame order: chat(delta1), thread.event(run.started), chat(delta2), chat(delta3), chat(final), thread.event(run.completed).
      expect(readSocket.sent.map((frame) => frame.event)).toEqual([
        "chat",
        "thread.event",
        "chat",
        "chat",
        "chat",
        "thread.event",
      ]);

      const threadEvents = readSocket.sent
        .filter((frame) => frame.event === "thread.event")
        .map((frame) => frame.payload as { kind: string; threadId: string; sequence: number });
      expect(threadEvents.map((e) => e.kind)).toEqual(["run.started", "run.completed"]);
      expect(threadEvents.every((e) => e.threadId === "agent:main:main")).toBe(true);

      // Replay RPC exposes the exact same recorded envelopes.
      const replay = invokeReplay(subsystem, "agent:main:main");
      expect(replay.events.map((e) => e.kind)).toEqual(["run.started", "run.completed"]);
      expect(subsystem.listThreads()).toEqual([{ threadId: "agent:main:main" }]);
      expect(subsystem.lifecycle.getState("agent:main:main").state).toBe("completed");

      // Even with zero WS clients connected, headless chat runs still record into the subsystem.
      runtimeState.clients.clear();
      runtimeState.broadcast("chat", {
        runId: "headless-1",
        sessionKey: "agent:main:headless",
        state: "delta",
      });
      runtimeState.broadcast("chat", {
        runId: "headless-1",
        sessionKey: "agent:main:headless",
        state: "final",
      });
      expect(invokeReplay(subsystem, "agent:main:headless").events.map((e) => e.kind)).toEqual([
        "run.started",
        "run.completed",
      ]);

      // Teardown detaches the thread.event broadcast subscription cleanly.
      const sentBeforeClose = readSocket.sent.length;
      runtimeState.clients.add(makeWsClient("c-ui", readSocket, "operator", ["operator.read"]));
      runtimeState.releasePluginRouteRegistry();

      subsystem.events.append("agent:main:main", "post_close_note", { ok: true });
      expect(readSocket.sent.length).toBe(sentBeforeClose);
    } finally {
      runtimeState.releasePluginRouteRegistry();
      releasePinnedPluginHttpRouteRegistry();
      releasePinnedPluginSessionExtensionRegistry();
      releasePinnedPluginChannelRegistry();
    }
  });
});

it.each(["spawnedBy", "parentSessionKey"])(
  "links a child when %s arrives on a later delta",
  (field) => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.registerThread({ threadId: "parent" });
    subsystem.registerThread({ threadId: "child", title: "Worker" });
    const bridge = createChatThreadEventsBridge(subsystem);
    const delta = { sessionKey: "child", runId: "one", state: "delta" };
    bridge.handleChatEvent(delta);
    bridge.handleChatEvent({ ...delta, [field]: "parent" });
    bridge.handleChatEvent({ ...delta, [field]: "unrelated" });
    subsystem.pending.registerPending({
      id: "req-child",
      threadId: "child",
      source: "exec_approval",
      at: 100,
    });
    expect(subsystem.childRequests.list("parent")).toMatchObject([
      { id: "req-child", childTitle: "Worker" },
    ]);
    expect(subsystem.childRequests.list("unrelated")).toEqual([]);
    expect(
      invokeReplay(subsystem, "child").events.filter((event) => event.kind === "run.started"),
    ).toHaveLength(1);
  },
);
