// Formatted reasoning message tests cover Reasoning/Thinking preamble stripping.
import { describe, expect, it } from "vitest";
import { stripFormattedReasoningMessage } from "./formatted-reasoning-message.js";

describe("stripFormattedReasoningMessage", () => {
  it("returns ordinary text unchanged", () => {
    expect(stripFormattedReasoningMessage("Hello\nworld")).toBe("Hello\nworld");
  });

  it("drops a Reasoning: preamble with italic summary lines", () => {
    const text = "Reasoning:\n_thinking about it_\n\nFinal answer\nline two";
    expect(stripFormattedReasoningMessage(text)).toBe("Final answer\nline two");
  });

  it("drops a Thinking... preamble only when followed by an italic line", () => {
    expect(stripFormattedReasoningMessage("Thinking...\n_hmm_\nAnswer")).toBe("Answer");
    expect(stripFormattedReasoningMessage("Thinking\n_hmm_\nAnswer")).toBe("Answer");
  });

  it("keeps Thinking text whose body is not an italic summary", () => {
    expect(stripFormattedReasoningMessage("Thinking...\nplain body")).toBe(
      "Thinking...\nplain body",
    );
    expect(stripFormattedReasoningMessage("Thinking...")).toBe("Thinking...");
  });

  it("handles CRLF input and returns empty when only preamble remains", () => {
    expect(stripFormattedReasoningMessage("Reasoning:\r\n_x_\r\nBody")).toBe("Body");
    expect(stripFormattedReasoningMessage("Reasoning:\n_x_\n")).toBe("");
  });
});
