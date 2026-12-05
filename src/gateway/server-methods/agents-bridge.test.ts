// K8-3 PR-0b: unit tests for the agents.bridge.* gateway RPC surface (TDD red before
// server-methods/agents-bridge.ts exists). Drives createAgentsBridgeHandlers against a
// stub AgentsBridge so the handler contract (param validation, payload shape, domain-error
// mapping) is pinned down before the real createAgentsBridge() wiring is exercised.
import { describe, expect, it, vi } from "vitest";
import type { AgentsBridge, ExternalSessionSnapshot } from "../agents-bridge/index.js";
import {
  CORE_GATEWAY_METHOD_SPECS,
  resolveCoreOperatorGatewayMethodScope,
} from "../methods/core-descriptors.js";
import { createAgentsBridgeHandlers } from "./agents-bridge.js";

type Call = { ok: boolean; payload?: unknown; error?: { code?: string; message?: string } };

function invoke(
  bridge: AgentsBridge,
  method: string,
  params: Record<string, unknown>,
): Promise<Call[]> {
  const handlers = createAgentsBridgeHandlers(bridge);
  const handler = handlers[method];
  if (!handler) {
    throw new Error(`missing handler ${method}`);
  }
  const calls: Call[] = [];
  const respond = (ok: boolean, payload?: unknown, error?: Call["error"]) => {
    calls.push({ ok, payload, error });
  };
  const result = handler({
    req: { type: "req", id: method, method, params: {} },
    params,
    client: null,
    isWebchatConnect: () => false,
    respond,
    context: {} as never,
  });
  return Promise.resolve(result).then(() => calls);
}

function okPayload(calls: Call[]): Record<string, unknown> {
  expect(calls).toHaveLength(1);
  expect(calls[0]?.ok).toBe(true);
  return calls[0]?.payload as Record<string, unknown>;
}

function errorPayload(calls: Call[]): Call["error"] {
  expect(calls).toHaveLength(1);
  expect(calls[0]?.ok).toBe(false);
  return calls[0]?.error;
}

function snapshot(overrides: Partial<ExternalSessionSnapshot> = {}): ExternalSessionSnapshot {
  return Object.freeze({
    threadId: "thread-a",
    provider: "claude",
    providerThreadId: null,
    status: "open",
    activeTurnId: null,
    pendingRequestIds: Object.freeze([]),
    backgroundJobIds: Object.freeze([]),
    startedAt: 0,
    closedAt: null,
    ...overrides,
  });
}

function stubBridge(overrides: Partial<AgentsBridge> = {}): AgentsBridge {
  return {
    startSession: vi.fn(async () => snapshot()),
    sendTurn: vi.fn(async () => ({ ok: true })),
    stopSession: vi.fn(async () => snapshot({ status: "closed", closedAt: 1 })),
    respondApproval: vi.fn(async () => ({
      threadId: "thread-a",
      requestId: "req-1",
      decision: "allow",
    })),
    getSession: vi.fn(() => snapshot()),
    listSessions: vi.fn(() => [snapshot()]),
    closeAll: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("agents.bridge.start", () => {
  it("forwards validated params and returns the session snapshot", async () => {
    const bridge = stubBridge();
    const calls = await invoke(bridge, "agents.bridge.start", {
      threadId: "thread-a",
      provider: "claude",
      model: "sonnet",
    });
    const payload = okPayload(calls);
    expect(payload.session).toEqual(snapshot());
    expect(bridge.startSession).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "thread-a", provider: "claude", model: "sonnet" }),
    );
  });

  it("rejects a missing threadId or provider without calling the bridge", async () => {
    const bridge = stubBridge();
    expect(
      errorPayload(await invoke(bridge, "agents.bridge.start", { provider: "claude" }))?.code,
    ).toBe("INVALID_REQUEST");
    expect(
      errorPayload(await invoke(bridge, "agents.bridge.start", { threadId: "thread-a" }))?.code,
    ).toBe("INVALID_REQUEST");
    expect(bridge.startSession).not.toHaveBeenCalled();
  });

  it("maps a domain error (unsupported provider) to INVALID_REQUEST", async () => {
    const bridge = stubBridge({
      startSession: vi.fn(async () => {
        throw new RangeError("unsupported external provider: bogus");
      }),
    });
    const error = errorPayload(
      await invoke(bridge, "agents.bridge.start", { threadId: "thread-a", provider: "bogus" }),
    );
    expect(error?.code).toBe("INVALID_REQUEST");
    expect(error?.message).toMatch(/unsupported external provider/);
  });
});

describe("agents.bridge.sendTurn", () => {
  it("requires threadId, turnId and input", async () => {
    const bridge = stubBridge();
    expect(
      errorPayload(await invoke(bridge, "agents.bridge.sendTurn", { turnId: "t1", input: "hi" }))
        ?.code,
    ).toBe("INVALID_REQUEST");
    expect(
      errorPayload(
        await invoke(bridge, "agents.bridge.sendTurn", { threadId: "thread-a", input: "hi" }),
      )?.code,
    ).toBe("INVALID_REQUEST");
    expect(bridge.sendTurn).not.toHaveBeenCalled();
  });

  it("forwards the turn and returns the bridge result", async () => {
    const bridge = stubBridge();
    const calls = await invoke(bridge, "agents.bridge.sendTurn", {
      threadId: "thread-a",
      turnId: "t1",
      input: "hello",
    });
    expect(okPayload(calls)).toEqual({ result: { ok: true } });
    expect(bridge.sendTurn).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "thread-a", turnId: "t1", input: "hello" }),
    );
  });
});

describe("agents.bridge.stop", () => {
  it("requires threadId and forwards optional reason", async () => {
    const bridge = stubBridge();
    expect(errorPayload(await invoke(bridge, "agents.bridge.stop", {}))?.code).toBe(
      "INVALID_REQUEST",
    );
    const calls = await invoke(bridge, "agents.bridge.stop", {
      threadId: "thread-a",
      reason: "user_cancelled",
    });
    expect(okPayload(calls).session).toEqual(snapshot({ status: "closed", closedAt: 1 }));
    expect(bridge.stopSession).toHaveBeenCalledWith(
      "thread-a",
      expect.objectContaining({ reason: "user_cancelled" }),
    );
  });
});

describe("agents.bridge.respondApproval", () => {
  it("requires threadId and requestId", async () => {
    const bridge = stubBridge();
    expect(
      errorPayload(await invoke(bridge, "agents.bridge.respondApproval", { threadId: "thread-a" }))
        ?.code,
    ).toBe("INVALID_REQUEST");
    expect(bridge.respondApproval).not.toHaveBeenCalled();
  });

  it("forwards the decision and returns the resolution", async () => {
    const bridge = stubBridge();
    const calls = await invoke(bridge, "agents.bridge.respondApproval", {
      threadId: "thread-a",
      requestId: "req-1",
      decision: "allow",
    });
    expect(okPayload(calls)).toEqual({
      resolution: { threadId: "thread-a", requestId: "req-1", decision: "allow" },
    });
  });
});

describe("agents.bridge.getSession / listSessions", () => {
  it("returns a single session or null, and the full list", async () => {
    const bridge = stubBridge();
    expect(
      okPayload(await invoke(bridge, "agents.bridge.getSession", { threadId: "thread-a" })),
    ).toEqual({ session: snapshot() });
    expect(errorPayload(await invoke(bridge, "agents.bridge.getSession", {}))?.code).toBe(
      "INVALID_REQUEST",
    );

    const missing = stubBridge({ getSession: vi.fn(() => null) });
    expect(
      okPayload(await invoke(missing, "agents.bridge.getSession", { threadId: "thread-x" })),
    ).toEqual({ session: null });

    expect(okPayload(await invoke(bridge, "agents.bridge.listSessions", {}))).toEqual({
      sessions: [snapshot()],
    });
  });
});

describe("method catalog and scope boundary", () => {
  it("registers all six methods with read/write/approvals scopes matching the design doc", () => {
    const expected: Record<string, string> = {
      "agents.bridge.start": "operator.write",
      "agents.bridge.sendTurn": "operator.write",
      "agents.bridge.stop": "operator.write",
      "agents.bridge.respondApproval": "operator.approvals",
      "agents.bridge.getSession": "operator.read",
      "agents.bridge.listSessions": "operator.read",
    };
    for (const [name, scope] of Object.entries(expected)) {
      expect(CORE_GATEWAY_METHOD_SPECS.some((spec) => spec.name === name)).toBe(true);
      expect(resolveCoreOperatorGatewayMethodScope(name)).toBe(scope);
    }
  });
});
