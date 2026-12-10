/** Tests classification of reasoning-only assistant turns for replay. */
import { describe, expect, it } from "vitest";
import {
  hasOnlyAssistantReasoningContent,
  isReasoningOnlyLengthAssistantTurn,
} from "./replay-turn-classification.js";

describe("hasOnlyAssistantReasoningContent", () => {
  it("rejects non-assistant roles", () => {
    expect(
      hasOnlyAssistantReasoningContent({
        role: "user",
        content: [{ type: "thinking", thinking: "x" }],
      }),
    ).toBe(false);
  });

  it("accepts thinking-only content", () => {
    expect(
      hasOnlyAssistantReasoningContent({
        role: "assistant",
        content: [{ type: "thinking", thinking: "x" }],
      }),
    ).toBe(true);
  });

  it("accepts redacted_thinking and a single non-array block", () => {
    expect(
      hasOnlyAssistantReasoningContent({
        role: "assistant",
        content: { type: "redacted_thinking" },
      }),
    ).toBe(true);
  });

  it("ignores blank text blocks next to thinking", () => {
    expect(
      hasOnlyAssistantReasoningContent({
        role: "assistant",
        content: [
          { type: "thinking", thinking: "x" },
          { type: "text", text: "   " },
        ],
      }),
    ).toBe(true);
  });

  it("rejects visible text, tool calls and non-object blocks", () => {
    const thinking = { type: "thinking", thinking: "x" };
    expect(
      hasOnlyAssistantReasoningContent({
        role: "assistant",
        content: [thinking, { type: "text", text: "hi" }],
      }),
    ).toBe(false);
    expect(
      hasOnlyAssistantReasoningContent({
        role: "assistant",
        content: [thinking, { type: "toolCall" }],
      }),
    ).toBe(false);
    expect(hasOnlyAssistantReasoningContent({ role: "assistant", content: [thinking, null] })).toBe(
      false,
    );
  });

  it("rejects empty or blank-only content (no reasoning present)", () => {
    expect(hasOnlyAssistantReasoningContent({ role: "assistant", content: [] })).toBe(false);
    expect(hasOnlyAssistantReasoningContent({ role: "assistant", content: "text" })).toBe(false);
    expect(
      hasOnlyAssistantReasoningContent({
        role: "assistant",
        content: [{ type: "text", text: "" }],
      }),
    ).toBe(false);
  });
});

describe("isReasoningOnlyLengthAssistantTurn", () => {
  const content = [{ type: "thinking", thinking: "x" }];

  it("requires stopReason length", () => {
    expect(
      isReasoningOnlyLengthAssistantTurn({ role: "assistant", stopReason: "length", content }),
    ).toBe(true);
    expect(
      isReasoningOnlyLengthAssistantTurn({ role: "assistant", stopReason: "stop", content }),
    ).toBe(false);
  });

  it("rejects length turns that carry visible text", () => {
    expect(
      isReasoningOnlyLengthAssistantTurn({
        role: "assistant",
        stopReason: "length",
        content: [...content, { type: "text", text: "hello" }],
      }),
    ).toBe(false);
  });
});
