/**
 * TDD red stage for K8-3 PR-0a: gateway broadcast -> ThreadEventsSubsystem bridges.
 *
 * These tests define the contract for the three missing G2 bridges:
 *   1. `"agent"` events (lifecycle / assistant / tool / item / error streams) -> thread events,
 *   2. `exec.approval.*` / `plugin.approval.*` broadcasts -> pending request records,
 *   3. session reset / rollover signals -> `session_replaced` envelopes.
 * No existing `"chat"` / `"agent"` broadcast payload may be mutated by the bridges.
 */
import { describe, expect, it, vi } from "vitest";
import { createEmptyPluginRegistry } from "../plugins/registry.js";
import {
  releasePinnedPluginChannelRegistry,
  releasePinnedPluginHttpRouteRegistry,
  releasePinnedPluginSessionExtensionRegistry,
} from "../plugins/runtime.js";
import { createGatewayRuntimeState } from "./server-runtime-state.js";
import type { GatewayWsClient } from "./server/ws-types.js";
import {
  createGatewayThreadEventsBridge,
  inferApprovalThreadId,
  AGENT_BRIDGE_EVENT_KINDS,
  CHAT_USER_MESSAGE_EVENT_KIND,
} from "./thread-events-gateway-bridge.js";
import { createThreadEventsSubsystem } from "./thread-events-subsystem.js";
import { createThreadEventStore } from "./thread-events.js";

function replay(subsystem: ReturnType<typeof createThreadEventsSubsystem>, threadId: string) {
  return subsystem.events.replayAfter(threadId).events;
}

describe("K8-3 PR-0a: agent stream -> thread-events bridge (TDD red)", () => {
  it("maps agent lifecycle phases onto the emitted lifecycle states with a stable commandId", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    const payload = Object.freeze({
      runId: "run-1",
      seq: 1,
      stream: "lifecycle",
      ts: 1000,
      sessionKey: "agent:main:main",
      data: { phase: "start" },
    });
    const frozenCopy = JSON.parse(JSON.stringify(payload));

    bridge.handleBroadcast("agent", payload);

    expect(payload).toEqual(frozenCopy);
    expect(subsystem.lifecycle.getState("agent:main:main").state).toBe("running");

    bridge.handleBroadcast("agent", {
      runId: "run-1",
      seq: 2,
      stream: "lifecycle",
      ts: 1001,
      sessionKey: "agent:main:main",
      data: { phase: "end", stopReason: "stop", aborted: false },
    });

    const events = replay(subsystem, "agent:main:main");
    expect(events.map((event) => event.kind)).toContain("agent_lifecycle");
    expect(subsystem.lifecycle.getState("agent:main:main").state).toBe("completed");
    expect(subsystem.listThreads().map((row) => row.threadId)).toEqual(["agent:main:main"]);
  });

  it.each([
    ["assistant", "assistant_message"],
    ["tool", "tool_call"],
    ["item", "agent_item"],
    ["thinking", "agent_thinking"],
    ["command_output", "command_output.delta"],
    ["patch", "agent_patch"],
    ["error", "agent_error"],
  ])("projects agent stream %s into thread event kind %s", (stream, kind) => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    bridge.handleBroadcast("agent", {
      runId: "run-1",
      seq: 3,
      stream,
      ts: 1002,
      sessionKey: "agent:main:main",
      agentId: "main",
      data: { text: "hello" },
    });
    const events = replay(subsystem, "agent:main:main");
    expect(events.map((event) => event.kind)).toContain(kind);
    expect(events.at(-1)?.commandId).toBe("run-1");
    expect((events.at(-1)?.payload as { stream?: string }).stream).toBe(stream);
  });

  it("never mutates the broadcast payload and isolates malformed agent events", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    const badPayloads: unknown[] = [
      null,
      "nope",
      { runId: "r1", sessionKey: "s1", stream: "assistant", data: null },
      Object.defineProperty({}, "sessionKey", {
        get() {
          throw new Error("hostile getter");
        },
      }),
    ];
    for (const payload of badPayloads) {
      expect(() => bridge.handleBroadcast("agent", payload)).not.toThrow();
    }
    expect(subsystem.listThreads()).toEqual([]);
  });
});

describe("K8-3 PR-0a: approval broadcasts -> pending store (TDD red)", () => {
  it("infers a thread id from exec/plugin approval session keys", () => {
    expect(inferApprovalThreadId({ sessionKey: "agent:main:main" })).toBe("agent:main:main");
    expect(
      inferApprovalThreadId({ request: { sessionKey: "agent:main:child" }, agentId: "main" }),
    ).toBe("agent:main:child");
    expect(inferApprovalThreadId({ request: { agentId: "main" } })).toBe("agent:main:main");
    expect(inferApprovalThreadId({})).toBeNull();
  });

  it("registers exec and plugin approval requests and resolves them exactly once", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    const createdAtMs = Date.now();
    const expiresAtMs = createdAtMs + 320_000;

    bridge.handleBroadcast("exec.approval.requested", {
      id: "exec-1",
      createdAtMs,
      expiresAtMs,
      request: { sessionKey: "agent:main:main", command: "ls", agentId: "main" },
    });
    bridge.handleBroadcast("plugin.approval.requested", {
      id: "plugin-1",
      createdAtMs,
      expiresAtMs,
      request: { sessionKey: "agent:main:main", toolName: "write", pluginId: "demo" },
    });

    const pending = subsystem.pending.listPending("agent:main:main");
    expect(pending.map((record) => record.id)).toEqual(["exec-1", "plugin-1"]);
    expect(pending.map((record) => record.source)).toEqual([
      "exec_approval",
      "session_action_approval",
    ]);
    // The pending store owns the source; the approval family stays in record.payload.
    const events = replay(subsystem, "agent:main:main").filter(
      (event) => event.kind === "pending_request",
    );
    expect(events).toHaveLength(2);
    const approvalKindOf = (event: (typeof events)[number]) =>
      ((event.payload as { payload?: { approvalKind?: string } }).payload ?? {}).approvalKind;
    expect(approvalKindOf(events[0]!)).toBe("exec");
    expect(approvalKindOf(events[1]!)).toBe("plugin");

    bridge.handleBroadcast("exec.approval.resolved", {
      id: "exec-1",
      decision: "allow-once",
      ts: createdAtMs + 100,
      resolvedBy: "operator",
    });
    bridge.handleBroadcast("exec.approval.resolved", {
      id: "exec-1",
      decision: "allow-once",
      ts: createdAtMs + 100,
    });

    const resolved = subsystem.pending.get("exec-1");
    expect(resolved?.state).toBe("resolved");
    expect(resolved?.resolution).toMatchObject({ decision: "allow-once" });
    expect(
      replay(subsystem, "agent:main:main").filter(
        (event) =>
          event.kind === "pending_request" && (event.payload as { id?: string }).id === "exec-1",
      ),
    ).toHaveLength(2); // register + resolve, repeated resolve is a no-op
  });

  it("ignores approvals without a usable thread id and isolates malformed payloads", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    bridge.handleBroadcast("exec.approval.requested", { id: "orphan", request: {} });
    bridge.handleBroadcast("plugin.approval.resolved", null);
    expect(subsystem.pending.listPending("agent:main")).toEqual([]);
    expect(replay(subsystem, "agent:main")).toEqual([]);
  });
});

describe("K8-3 PR-0a: session changeover -> session_replaced (TDD red)", () => {
  it("maps compact/session.operation and sessions.changed reset signals without duplicates", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);

    bridge.handleBroadcast("session.operation", {
      sessionKey: "agent:main:main",
      operation: "compact",
      phase: "end",
      compacted: true,
      previousSessionKey: "agent:main:main",
      newSessionKey: "agent:main:main",
    });
    bridge.handleBroadcast("session.operation", {
      sessionKey: "agent:main:main",
      operation: "compact",
      phase: "end",
      compacted: true,
    });
    bridge.handleBroadcast("sessions.changed", {
      sessionKey: "agent:main:main",
      reason: "new",
      previousSessionKey: "agent:main:main",
      newSessionKey: "agent:main:new",
    });

    const replaced = replay(subsystem, "agent:main:main").filter(
      (event) => event.kind === "session_replaced",
    );
    expect(replaced).toHaveLength(2);
    expect(replaced.map((event) => (event.payload as { reason: string }).reason)).toEqual([
      "compaction",
      "new_session",
    ]);
  });

  it("maps completed manual compaction but not unsuccessful operations", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    for (const completed of [false, true]) {
      bridge.handleBroadcast("session.operation", {
        sessionKey: "agent:main:main",
        operation: "compact",
        phase: "end",
        completed,
        previousSessionKey: "before",
        newSessionKey: "after",
      });
    }
    expect(replay(subsystem, "agent:main:main")).toMatchObject([
      {
        kind: "session_replaced",
        payload: { previousSessionKey: "before", newSessionKey: "after" },
      },
    ]);
  });

  it("keeps the existing session_replaced helper as the single append path", () => {
    const store = createThreadEventStore();
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    bridge.handleBroadcast("session.operation", {
      sessionKey: "agent:main:main",
      operation: "compact",
      phase: "end",
      compacted: true,
    });
    expect(store.stats("agent:main:main").lastSequence).toBe(0);
    expect(subsystem.events.stats("agent:main:main").lastSequence).toBe(1);
  });

  it("exposes stable event-kind constants for the front-end contract", () => {
    expect(AGENT_BRIDGE_EVENT_KINDS.assistant).toBe("assistant_message");
    expect(AGENT_BRIDGE_EVENT_KINDS.tool).toBe("tool_call");
  });
});

describe("K8-3 K1: chat.send user turn -> user_message thread-event", () => {
  it("projects a chat.user_message broadcast into a user_message envelope, registering the thread", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);

    bridge.handleBroadcast("chat.user_message", {
      sessionKey: "agent:main:main",
      runId: "run-1",
      text: "hello there",
      messageId: "run-1:user",
      agentId: "main",
    });

    expect(subsystem.listThreads().map((row) => row.threadId)).toEqual(["agent:main:main"]);
    const events = replay(subsystem, "agent:main:main");
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe(CHAT_USER_MESSAGE_EVENT_KIND);
    expect(events[0]?.kind).toBe("user_message");
    expect(events[0]?.commandId).toBe("run-1");
    expect(events[0]?.payload).toMatchObject({
      text: "hello there",
      role: "user",
      messageId: "run-1:user",
      agentId: "main",
    });
  });

  it("does not re-register an already-known thread and omits agentId when absent", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    subsystem.registerThread({ threadId: "agent:main:main", title: "existing" });

    bridge.handleBroadcast("chat.user_message", {
      sessionKey: "agent:main:main",
      runId: "run-2",
      text: "no agent id here",
      messageId: "run-2:user",
    });

    expect(subsystem.listThreads()).toEqual([{ threadId: "agent:main:main", title: "existing" }]);
    const events = replay(subsystem, "agent:main:main");
    expect(events[0]?.payload).toEqual({
      text: "no agent id here",
      role: "user",
      messageId: "run-2:user",
    });
  });

  it("never mutates the broadcast payload and silently drops payloads missing sessionKey/text/messageId", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    const payload = Object.freeze({
      sessionKey: "agent:main:main",
      runId: "run-3",
      text: "frozen",
      messageId: "run-3:user",
    });
    const frozenCopy = JSON.parse(JSON.stringify(payload));

    bridge.handleBroadcast("chat.user_message", payload);
    expect(payload).toEqual(frozenCopy);

    const badPayloads: unknown[] = [
      null,
      "nope",
      { sessionKey: "agent:main:main", text: "missing messageId" },
      { sessionKey: "agent:main:main", messageId: "m1", text: "" },
      { text: "missing sessionKey", messageId: "m1" },
      Object.defineProperty({}, "sessionKey", {
        get() {
          throw new Error("hostile getter");
        },
      }),
    ];
    for (const bad of badPayloads) {
      expect(() => bridge.handleBroadcast("chat.user_message", bad)).not.toThrow();
    }

    // Only the one valid broadcast above landed.
    expect(replay(subsystem, "agent:main:main").map((event) => event.kind)).toEqual([
      "user_message",
    ]);
  });
});

describe("K8-3 PR-0a: runtime-state wiring (TDD red)", () => {
  it("bridges agent/approval/session broadcasts while forwarding legacy frames verbatim", async () => {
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
      const sent: Array<{ event?: string; payload?: unknown }> = [];
      const socket = {
        bufferedAmount: 0,
        sent,
        send: vi.fn((raw: string) => sent.push(JSON.parse(raw))),
        close: vi.fn(),
      };
      runtimeState.clients.add({
        connId: "c-ui",
        socket,
        connect: {
          role: "operator",
          scopes: ["operator.read"],
          client: { id: "c-ui", version: "test", platform: "test", mode: "test" },
          minProtocol: 1,
          maxProtocol: 1,
        },
      } as unknown as GatewayWsClient);

      const agentPayload = Object.freeze({
        runId: "run-live",
        seq: 1,
        stream: "assistant",
        ts: 1000,
        sessionKey: "agent:main:main",
        data: { text: "hi" },
      });
      runtimeState.broadcast("agent", agentPayload);
      runtimeState.broadcast("exec.approval.requested", {
        id: "exec-live",
        createdAtMs: Date.now(),
        expiresAtMs: Date.now() + 120_000,
        request: { sessionKey: "agent:main:main", command: "ls" },
      });
      runtimeState.broadcast("sessions.changed", {
        sessionKey: "agent:main:main",
        reason: "new",
        previousSessionKey: "agent:main:main",
        newSessionKey: "agent:main:next",
      });

      // Legacy frames reach the WS client verbatim; the bridge emits additional
      // thread.event frames without changing the originals.
      expect(sent.filter((frame) => frame.event === "agent").map((frame) => frame.payload)).toEqual(
        [agentPayload],
      );
      // Approval broadcasts are scope-gated on the wire (operator.read clients
      // do not receive them), but the bridge still records them in the subsystem.

      const kinds = subsystem.events
        .replayAfter("agent:main:main")
        .events.map((event) => event.kind);
      expect(kinds).toContain("assistant_message");
      expect(kinds).toContain("session_replaced");
      expect(subsystem.pending.get("exec-live")?.state).toBe("pending");
    } finally {
      runtimeState.releasePluginRouteRegistry();
      releasePinnedPluginHttpRouteRegistry();
      releasePinnedPluginSessionExtensionRegistry();
      releasePinnedPluginChannelRegistry();
    }
  });
});

describe("agent lifecycle with missing start frames", () => {
  it.each([
    ["end", "completed"],
    ["completed", "completed"],
    ["error", "failed"],
    ["failed", "failed"],
  ])("records %s on a fresh thread without leaving it queued", (phase, expected) => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    const frame = { sessionKey: "fresh", runId: "one", stream: "lifecycle", data: { phase } };
    bridge.handleBroadcast("agent", frame);
    expect(subsystem.lifecycle.getState("fresh").state).toBe(expected);
    expect(replay(subsystem, "fresh").map((event) => event.kind)).toEqual(["agent_lifecycle"]);
  });

  it("finishes a queued run without requiring another start broadcast", () => {
    const subsystem = createThreadEventsSubsystem();
    const bridge = createGatewayThreadEventsBridge(subsystem);
    subsystem.lifecycle.markQueued("queued", { runId: "queued-run" });
    bridge.handleBroadcast("agent", {
      sessionKey: "queued",
      runId: "queued-run",
      stream: "lifecycle",
      data: { phase: "end" },
    });
    expect(subsystem.lifecycle.getState("queued").state).toBe("completed");
  });
});

it("does not requeue a repeated terminal frame but accepts a new run without start", () => {
  const subsystem = createThreadEventsSubsystem();
  const bridge = createGatewayThreadEventsBridge(subsystem);
  const end = { sessionKey: "again", runId: "one", stream: "lifecycle", data: { phase: "end" } };
  bridge.handleBroadcast("agent", end);
  bridge.handleBroadcast("agent", end);
  expect(subsystem.lifecycle.getState("again").state).toBe("completed");
  expect(replay(subsystem, "again").filter((event) => event.kind === "lifecycle")).toHaveLength(0);
  bridge.handleBroadcast("agent", { ...end, runId: "two", data: { phase: "failed" } });
  expect(subsystem.lifecycle.getState("again").state).toBe("failed");
});
