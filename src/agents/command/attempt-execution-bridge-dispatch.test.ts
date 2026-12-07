import { describe, expect, it, vi } from "vitest";
import type { AgentsBridge, ExternalSessionSnapshot } from "../../gateway/agents-bridge/index.js";
import { createThreadEventStore } from "../../gateway/thread-events.js";
import { runBridgeV1AgentAttempt } from "./attempt-execution-bridge-dispatch.js";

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
    startSession: vi.fn().mockResolvedValue(snapshot()),
    sendTurn: vi.fn().mockResolvedValue(undefined),
    stopSession: vi.fn().mockResolvedValue(snapshot({ status: "closed" })),
    respondApproval: vi.fn(),
    getSession: vi.fn().mockReturnValue(null),
    listSessions: vi.fn().mockReturnValue([]),
    closeAll: vi.fn(),
    ...overrides,
  } as unknown as AgentsBridge;
}

describe("runBridgeV1AgentAttempt", () => {
  it("starts a session, sends the turn, and resolves on turn_completed", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({ getSession: vi.fn().mockReturnValue(null) });
    const promise = runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
      turnId: "turn-1",
    });
    // Give ensureBridgeSession + the subscribe-before-send ordering a tick, then fire
    // the terminal event the way the real adapter would once sendTurn resolves.
    await vi.waitFor(() => {
      expect(bridge.sendTurn).toHaveBeenCalled();
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "hi" });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    const result = await promise;
    expect(bridge.startSession).toHaveBeenCalledWith({ threadId: "t1", provider: "claude" });
    expect(bridge.sendTurn).toHaveBeenCalledWith({
      threadId: "t1",
      turnId: "turn-1",
      input: "hello",
    });
    expect(result.payloads).toEqual([{ text: "hi" }]);
  });

  it("reuses an already-open session without calling startSession", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({ getSession: vi.fn().mockReturnValue(snapshot()) });
    const promise = runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
      turnId: "turn-1",
    });
    await vi.waitFor(() => {
      expect(bridge.sendTurn).toHaveBeenCalled();
    });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    await promise;
    expect(bridge.startSession).not.toHaveBeenCalled();
  });

  it("subscribes before sending the turn, so a same-tick terminal event is never missed", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(snapshot()),
      sendTurn: vi.fn().mockImplementation(async () => {
        // Simulate the provider adapter resolving sendTurn and appending the terminal
        // event in the same microtask turn, before this function call returns.
        store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
      }),
    });
    const result = await runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
      turnId: "turn-1",
    });
    expect(result.payloads).toEqual([{ text: "" }]);
  });

  it("forwards onChunk as live assistant_message chunks arrive", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({ getSession: vi.fn().mockReturnValue(snapshot()) });
    const chunks: Array<{ text: string; isReasoning: boolean }> = [];
    const promise = runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
      turnId: "turn-1",
      onChunk: (chunk) => chunks.push(chunk),
    });
    await vi.waitFor(() => {
      expect(bridge.sendTurn).toHaveBeenCalled();
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "a" });
    store.append("t1", "assistant_message", { turnId: "turn-1", thinking: "b" });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    await promise;
    expect(chunks).toEqual([
      { text: "a", isReasoning: false },
      { text: "b", isReasoning: true },
    ]);
  });

  it("forwards providerThreadId to startSession when provided", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(null),
      sendTurn: vi.fn().mockImplementation(async () => {
        store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
      }),
    });
    await runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "codex",
      input: "hello",
      turnId: "turn-1",
      providerThreadId: "native-codex-id",
    });
    expect(bridge.startSession).toHaveBeenCalledWith({
      threadId: "t1",
      provider: "codex",
      providerThreadId: "native-codex-id",
    });
  });

  it("resolves an isError result immediately when sendTurn rejects, without waiting on a terminal event", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(snapshot()),
      sendTurn: vi.fn().mockRejectedValue(new Error("adapter refused the turn")),
    });
    const result = await runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
      turnId: "turn-1",
    });
    expect(result.payloads).toEqual([{ text: "adapter refused the turn", isError: true }]);
    // No terminal event was ever appended -- resolving at all (rather than hanging)
    // is the point of this test.
  });

  it("calls startSession before sendTurn (session must exist before a turn can be sent)", async () => {
    const store = createThreadEventStore();
    const callOrder: string[] = [];
    const bridge = fakeBridge({
      getSession: vi.fn().mockReturnValue(null),
      startSession: vi.fn().mockImplementation(async () => {
        callOrder.push("startSession");
        return snapshot();
      }),
      sendTurn: vi.fn().mockImplementation(async () => {
        callOrder.push("sendTurn");
        store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
      }),
    });
    await runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
      turnId: "turn-1",
    });
    expect(callOrder).toEqual(["startSession", "sendTurn"]);
  });

  it("generates a turnId via randomUUID when none is supplied", async () => {
    const store = createThreadEventStore();
    const bridge = fakeBridge({ getSession: vi.fn().mockReturnValue(snapshot()) });
    const promise = runBridgeV1AgentAttempt({
      bridge,
      threadEventStore: store,
      threadId: "t1",
      provider: "claude",
      input: "hello",
    });
    await vi.waitFor(() => {
      expect(bridge.sendTurn).toHaveBeenCalled();
    });
    const sentTurnId = (bridge.sendTurn as ReturnType<typeof vi.fn>).mock.calls[0][0].turnId;
    expect(typeof sentTurnId).toBe("string");
    expect(sentTurnId.length).toBeGreaterThan(0);
    store.append("t1", "turn_completed", { turnId: sentTurnId, status: "completed" });
    await promise;
  });
});
