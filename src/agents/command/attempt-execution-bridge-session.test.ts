import { describe, expect, it, vi } from "vitest";
import type { AgentsBridge, ExternalSessionSnapshot } from "../../gateway/agents-bridge/index.js";
import { ensureBridgeSession } from "./attempt-execution-bridge-session.js";

function snapshot(overrides: Partial<ExternalSessionSnapshot> = {}): ExternalSessionSnapshot {
  return {
    threadId: "t1",
    provider: "claude",
    providerThreadId: null,
    status: "open",
    activeTurnId: null,
    pendingRequestIds: [],
    backgroundJobIds: [],
    startedAt: 0,
    closedAt: null,
    ...overrides,
  };
}

function fakeBridge(overrides: Partial<AgentsBridge> = {}): AgentsBridge {
  return {
    startSession: vi.fn(),
    sendTurn: vi.fn(),
    stopSession: vi.fn(),
    respondApproval: vi.fn(),
    getSession: vi.fn().mockReturnValue(null),
    listSessions: vi.fn().mockReturnValue([]),
    closeAll: vi.fn(),
    ...overrides,
  } as unknown as AgentsBridge;
}

describe("ensureBridgeSession", () => {
  it("reuses an already-open session without calling startSession", async () => {
    const existing = snapshot({ providerThreadId: "ext-1" });
    const bridge = fakeBridge({ getSession: vi.fn().mockReturnValue(existing) });
    const result = await ensureBridgeSession({ bridge, threadId: "t1", provider: "claude" });
    expect(result).toEqual({ snapshot: existing, started: false });
    expect(bridge.startSession).not.toHaveBeenCalled();
  });

  it("calls startSession when getSession reports no session for this thread", async () => {
    const started = snapshot({ providerThreadId: "ext-2" });
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(null),
      startSession: vi.fn().mockResolvedValue(started),
    });
    const result = await ensureBridgeSession({ bridge, threadId: "t1", provider: "codex" });
    expect(result).toEqual({ snapshot: started, started: true });
    expect(bridge.startSession).toHaveBeenCalledWith({ threadId: "t1", provider: "codex" });
  });

  it("calls startSession when getSession reports a closed session for this thread", async () => {
    const closedExisting = snapshot({ status: "closed", closedAt: 123 });
    const started = snapshot({ providerThreadId: "ext-3" });
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(closedExisting),
      startSession: vi.fn().mockResolvedValue(started),
    });
    const result = await ensureBridgeSession({ bridge, threadId: "t1", provider: "claude" });
    expect(result.started).toBe(true);
    expect(bridge.startSession).toHaveBeenCalled();
  });

  it("forwards policy, model, providerThreadId, parentThreadId, and title to startSession", async () => {
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(null),
      startSession: vi.fn().mockResolvedValue(snapshot()),
    });
    await ensureBridgeSession({
      bridge,
      threadId: "t1",
      provider: "antigravity",
      policy: { sandbox: "workspace-write" } as never,
      model: "some-model",
      providerThreadId: "native-1",
      parentThreadId: "parent-1",
      title: "My thread",
    });
    expect(bridge.startSession).toHaveBeenCalledWith({
      threadId: "t1",
      provider: "antigravity",
      policy: { sandbox: "workspace-write" },
      model: "some-model",
      providerThreadId: "native-1",
      parentThreadId: "parent-1",
      title: "My thread",
    });
  });

  it("omits undefined optional fields from the startSession call rather than passing them explicitly", async () => {
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(null),
      startSession: vi.fn().mockResolvedValue(snapshot()),
    });
    await ensureBridgeSession({ bridge, threadId: "t1", provider: "claude", model: null });
    expect(bridge.startSession).toHaveBeenCalledWith({
      threadId: "t1",
      provider: "claude",
      model: null,
    });
    const call = (bridge.startSession as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(Object.keys(call).toSorted()).toEqual(["model", "provider", "threadId"]);
  });

  it("lets startSession's cross-provider RangeError propagate uncaught", async () => {
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(null),
      startSession: vi
        .fn()
        .mockRejectedValue(new RangeError("thread t1 already has an open codex session")),
    });
    await expect(
      ensureBridgeSession({ bridge, threadId: "t1", provider: "claude" }),
    ).rejects.toThrow(RangeError);
  });
});
