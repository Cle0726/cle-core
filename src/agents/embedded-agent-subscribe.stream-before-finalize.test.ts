// A run shown in the gateway chat streams while the finalize check is still
// pending; a rewrite swaps the shown answer in one frame. Channel delivery waits.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  onAgentEvent as listen,
  registerAgentRunContext,
  resetAgentRunContextForTest,
} from "../infra/agent-events.js";
import {
  createSubscribedSessionHarness,
  emitAssistantTextDelta,
  emitAssistantTextEnd,
} from "./embedded-agent-subscribe.e2e-harness.js";

type Harness = ReturnType<typeof createSubscribedSessionHarness>;
type Frame = { text?: string; delta?: string; replace?: boolean };

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  resetAgentRunContextForTest();
});

function watch(runId: string): Frame[] {
  const frames: Frame[] = [];
  stop?.();
  stop = listen((evt) => {
    if (evt.runId === runId && evt.stream === "assistant") {
      frames.push(evt.data as Frame);
    }
  });
  return frames;
}

function say(emit: Harness["emit"], chunks: string[]) {
  emit({ type: "message_start", message: { role: "assistant" } });
  for (const delta of chunks) {
    emitAssistantTextDelta({ emit, delta });
  }
  const content = chunks.join("");
  emitAssistantTextEnd({ emit, content });
  emit({
    type: "message_end",
    message: { role: "assistant", content: [{ type: "text", text: content }] },
  });
}

function end(emit: Harness["emit"]) {
  emit({ type: "agent_end", messages: [], willRetry: false });
}

function run(runId: string, suppress: boolean) {
  const onPartialReply = vi.fn();
  const onBlockReply = vi.fn();
  const onAgentEvent = vi.fn();
  const harness = createSubscribedSessionHarness({
    runId,
    onPartialReply,
    onBlockReply,
    onAgentEvent,
    onBeforeTerminalDelivery: async () =>
      suppress ? { suppressTerminalDelivery: true } : undefined,
    blockReplyBreak: "message_end",
  });
  return { ...harness, onPartialReply, onBlockReply, onAgentEvent };
}

const sentAssistant = (calls: unknown[][]) =>
  calls.filter((call) => (call[0] as { stream?: string }).stream === "assistant").length;

describe("streaming before the finalize check", () => {
  it("streams to the gateway while channel delivery waits for the check", async () => {
    const runId = "run-live";
    registerAgentRunContext(runId, { streamBeforeFinalize: true });
    const frames = watch(runId);
    const a = run(runId, false);
    say(a.emit, ["Hello ", "world."]);

    expect(frames.map((f) => f.delta)).toEqual(["Hello", " world."]);
    expect(a.onPartialReply).not.toHaveBeenCalled();
    expect(a.onBlockReply).not.toHaveBeenCalled();
    expect(sentAssistant(a.onAgentEvent.mock.calls)).toBe(0);

    end(a.emit);
    await a.subscription.waitForPendingEvents();
    expect(frames).toHaveLength(2);
    expect(a.onPartialReply).toHaveBeenCalledTimes(2);
    expect(a.onBlockReply).toHaveBeenCalledTimes(1);
    expect(sentAssistant(a.onAgentEvent.mock.calls)).toBe(2);
  });

  it("keeps holding text for runs that did not opt in", async () => {
    const runId = "run-held";
    const frames = watch(runId);
    const a = run(runId, false);
    say(a.emit, ["Hello."]);
    expect(frames).toHaveLength(0);
    end(a.emit);
    await a.subscription.waitForPendingEvents();
    expect(frames).toHaveLength(1);
  });

  it("swaps the rejected answer for the rewrite in one frame, keeping earlier narration", async () => {
    const runId = "run-rewrite";
    registerAgentRunContext(runId, { streamBeforeFinalize: true });
    const frames = watch(runId);
    const first = run(runId, true);
    say(first.emit, ["Looking."]);
    say(first.emit, ["Wrong ", "answer."]);
    end(first.emit);
    await first.subscription.waitForPendingEvents();
    expect(frames).toHaveLength(3);
    expect(first.onBlockReply).not.toHaveBeenCalled();
    expect(first.onPartialReply).not.toHaveBeenCalled();

    // A second rejected rewrite must not change what is on screen.
    const second = run(runId, true);
    say(second.emit, ["Still wrong."]);
    end(second.emit);
    await second.subscription.waitForPendingEvents();
    expect(frames).toHaveLength(3);

    const third = run(runId, false);
    say(third.emit, ["Right ", "answer."]);
    expect(frames).toHaveLength(3);
    end(third.emit);
    await third.subscription.waitForPendingEvents();
    expect(frames.slice(3)).toEqual([
      expect.objectContaining({ text: "Looking.Right answer.", delta: "", replace: true }),
    ]);
    expect(third.onPartialReply).toHaveBeenCalledTimes(2);
  });
});
