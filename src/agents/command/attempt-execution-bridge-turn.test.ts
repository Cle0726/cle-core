// Verifies the event-to-promise adapter in isolation, independent of a real provider
// adapter or attempt-execution.ts's wider wiring -- a real ThreadEventStore plus a
// minimal fake AgentsBridge (only stopSession is ever called) is enough.
import { describe, expect, it, vi } from "vitest";
import type { AgentsBridge } from "../../gateway/agents-bridge/index.js";
import { createThreadEventStore } from "../../gateway/thread-events.js";
import {
  awaitBridgeTurnResult,
  normalizeAssistantMessageChunk,
} from "./attempt-execution-bridge-turn.js";

function fakeBridge(overrides: Partial<AgentsBridge> = {}): AgentsBridge {
  return {
    startSession: vi.fn(),
    sendTurn: vi.fn(),
    stopSession: vi.fn().mockResolvedValue(undefined),
    respondApproval: vi.fn(),
    getSession: vi.fn().mockReturnValue(null),
    listSessions: vi.fn().mockReturnValue([]),
    closeAll: vi.fn(),
    ...overrides,
  } as unknown as AgentsBridge;
}

describe("normalizeAssistantMessageChunk", () => {
  it("prefers thinking over any other field, even alongside text", () => {
    expect(normalizeAssistantMessageChunk({ thinking: "reasoning", text: "visible" })).toEqual({
      text: "reasoning",
      isReasoning: true,
    });
  });

  it("reads Claude's block text field", () => {
    expect(normalizeAssistantMessageChunk({ text: "hello" })).toEqual({
      text: "hello",
      isReasoning: false,
    });
  });

  it("reads Claude/Codex's streamed delta field", () => {
    expect(normalizeAssistantMessageChunk({ delta: "chunk" })).toEqual({
      text: "chunk",
      isReasoning: false,
    });
  });

  it("reads Antigravity's content field, tagged reasoning by role", () => {
    expect(normalizeAssistantMessageChunk({ content: "thought", role: "reasoning" })).toEqual({
      text: "thought",
      isReasoning: true,
    });
    expect(normalizeAssistantMessageChunk({ content: "reply", role: "assistant" })).toEqual({
      text: "reply",
      isReasoning: false,
    });
  });

  it("returns null for an empty/unrecognized payload", () => {
    expect(normalizeAssistantMessageChunk({})).toBeNull();
    expect(normalizeAssistantMessageChunk({ text: "" })).toBeNull();
  });
});

describe("awaitBridgeTurnResult", () => {
  it("accumulates visible text across chunks and resolves on turn_completed", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "Hello, " });
    store.append("t1", "assistant_message", { turnId: "turn-1", delta: "world." });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    const result = await promise;
    expect(result.payloads).toEqual([{ text: "Hello, world." }]);
    expect(result.meta.aborted).toBeUndefined();
  });

  it("keeps reasoning text in its own payload lane, separate from the visible reply", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", thinking: "pondering..." });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "answer" });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    const result = await promise;
    expect(result.payloads).toEqual([
      { text: "pondering...", isReasoning: true },
      { text: "answer" },
    ]);
  });

  it("resolves an isError payload on turn_failed without rejecting", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "partial" });
    store.append("t1", "turn_failed", { turnId: "turn-1", status: "failed" });
    const result = await promise;
    expect(result.payloads).toEqual([{ text: "partial", isError: true }]);
  });

  it("still surfaces isError when turn_failed follows only reasoning text (no visible text)", async () => {
    // Regression for the kreview-flagged buildPayloads() boundary bug: when a turn
    // fails after producing only reasoning text, `payloads` is already non-empty
    // (the reasoning entry) by the time `turn_failed` fires, so the failure signal
    // must not be swallowed by an `payloads.length === 0` guard.
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", thinking: "pondering..." });
    store.append("t1", "turn_failed", { turnId: "turn-1", status: "failed" });
    const result = await promise;
    expect(result.payloads).toEqual([
      { text: "pondering...", isReasoning: true },
      { text: "", isError: true },
    ]);
  });

  it("marks meta.aborted when turn_failed status is interrupted", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "turn_failed", { turnId: "turn-1", status: "interrupted" });
    const result = await promise;
    expect(result.meta.aborted).toBe(true);
  });

  it("produces an empty-text payload when a turn completes with no assistant_message", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    const result = await promise;
    expect(result.payloads).toEqual([{ text: "" }]);
  });

  it("ignores events for a different turnId on the same thread", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-2",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "wrong turn" });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    store.append("t1", "assistant_message", { turnId: "turn-2", text: "right turn" });
    store.append("t1", "turn_completed", { turnId: "turn-2", status: "completed" });
    const result = await promise;
    expect(result.payloads).toEqual([{ text: "right turn" }]);
  });

  it("ignores events for a different threadId entirely (subscribe is thread-scoped)", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t-other", "turn_completed", { turnId: "turn-1", status: "completed" });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    const result = await promise;
    expect(result.payloads).toEqual([{ text: "" }]);
  });

  it("only settles once even if a second terminal event somehow arrives", async () => {
    const store = createThreadEventStore();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
    });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "too late" });
    store.append("t1", "turn_failed", { turnId: "turn-1", status: "failed" });
    const result = await promise;
    expect(result.payloads).toEqual([{ text: "" }]);
  });

  it("calls bridge.stopSession when the signal aborts before a terminal event", async () => {
    const store = createThreadEventStore();
    const controller = new AbortController();
    const bridge = fakeBridge();
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge,
      threadEventStore: store,
      signal: controller.signal,
    });
    controller.abort();
    expect(bridge.stopSession).toHaveBeenCalledWith("t1", { reason: "aborted" });
    store.append("t1", "turn_failed", { turnId: "turn-1", status: "interrupted" });
    const result = await promise;
    expect(result.meta.aborted).toBe(true);
  });

  it("calls bridge.stopSession immediately if the signal is already aborted", async () => {
    const store = createThreadEventStore();
    const controller = new AbortController();
    controller.abort();
    const bridge = fakeBridge();
    awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge,
      threadEventStore: store,
      signal: controller.signal,
    });
    await Promise.resolve();
    expect(bridge.stopSession).toHaveBeenCalledWith("t1", { reason: "aborted" });
  });

  it("never rejects even if bridge.stopSession rejects on abort", async () => {
    const store = createThreadEventStore();
    const controller = new AbortController();
    const bridge = fakeBridge({ stopSession: vi.fn().mockRejectedValue(new Error("boom")) });
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge,
      threadEventStore: store,
      signal: controller.signal,
    });
    controller.abort();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    store.append("t1", "turn_failed", { turnId: "turn-1", status: "interrupted" });
    const result = await promise;
    expect(result.meta.aborted).toBe(true);
  });

  it("invokes onChunk synchronously for every assistant_message chunk, visible and reasoning alike", async () => {
    const store = createThreadEventStore();
    const chunks: Array<{ text: string; isReasoning: boolean }> = [];
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
      onChunk: (chunk) => chunks.push(chunk),
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", thinking: "thinking..." });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "Hello" });
    store.append("t1", "assistant_message", { turnId: "turn-1", delta: ", world." });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    await promise;
    expect(chunks).toEqual([
      { text: "thinking...", isReasoning: true },
      { text: "Hello", isReasoning: false },
      { text: ", world.", isReasoning: false },
    ]);
  });

  it("never calls onChunk for an event belonging to a different turn or thread", async () => {
    const store = createThreadEventStore();
    const chunks: Array<{ text: string; isReasoning: boolean }> = [];
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-2",
      bridge: fakeBridge(),
      threadEventStore: store,
      onChunk: (chunk) => chunks.push(chunk),
    });
    store.append("t-other", "assistant_message", { turnId: "turn-2", text: "wrong thread" });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "wrong turn" });
    store.append("t1", "assistant_message", { turnId: "turn-2", text: "right" });
    store.append("t1", "turn_completed", { turnId: "turn-2", status: "completed" });
    await promise;
    expect(chunks).toEqual([{ text: "right", isReasoning: false }]);
  });

  it("does not call onChunk for an empty/unrecognized assistant_message payload", async () => {
    const store = createThreadEventStore();
    const chunks: Array<{ text: string; isReasoning: boolean }> = [];
    const promise = awaitBridgeTurnResult({
      threadId: "t1",
      turnId: "turn-1",
      bridge: fakeBridge(),
      threadEventStore: store,
      onChunk: (chunk) => chunks.push(chunk),
    });
    store.append("t1", "assistant_message", { turnId: "turn-1", text: "" });
    store.append("t1", "turn_completed", { turnId: "turn-1", status: "completed" });
    await promise;
    expect(chunks).toEqual([]);
  });
});
