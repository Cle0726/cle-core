import { describe, expect, it } from "vitest";
import { stripFormattedReasoningMessage } from "./formatted-reasoning-message.js";

describe("stripFormattedReasoningMessage", () => {
  it("drops a Reasoning: preamble and italic summary lines", () => {
    const text = "Reasoning:\n_considering options_\n\nFinal answer\nsecond line";
    expect(stripFormattedReasoningMessage(text)).toBe("Final answer\nsecond line");
  });

  it("drops a Thinking preamble only when followed by an italic line", () => {
    expect(stripFormattedReasoningMessage("Thinking...\n_hmm_\nAnswer")).toBe("Answer");
    expect(stripFormattedReasoningMessage("Thinking\n_hmm_\nAnswer")).toBe("Answer");
    expect(stripFormattedReasoningMessage("Thinking...\nAnswer")).toBe("Thinking...\nAnswer");
  });

  it("leaves ordinary text unchanged", () => {
    expect(stripFormattedReasoningMessage("Just an answer")).toBe("Just an answer");
  });

  it("supports CRLF line endings", () => {
    expect(stripFormattedReasoningMessage("Reasoning:\r\n_x_\r\nBody")).toBe("Body");
  });
});
