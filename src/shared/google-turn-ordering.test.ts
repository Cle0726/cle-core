import { describe, expect, it } from "vitest";
import type { AgentMessage } from "../agents/runtime/index.js";
import { sanitizeGoogleAssistantFirstOrdering } from "./google-turn-ordering.js";

const msg = (value: unknown) => value as AgentMessage;

describe("sanitizeGoogleAssistantFirstOrdering", () => {
  it("prepends a bootstrap user turn for assistant-first transcripts", () => {
    const assistant = msg({ role: "assistant", content: "hi" });
    const result = sanitizeGoogleAssistantFirstOrdering([assistant]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ role: "user", content: "(session bootstrap)" });
    expect(result[1]).toBe(assistant);
  });

  it("is idempotent once the bootstrap marker is present", () => {
    const input = [
      msg({ role: "user", content: " (session bootstrap) " }),
      msg({ role: "assistant", content: "hi" }),
    ];
    expect(sanitizeGoogleAssistantFirstOrdering(input)).toBe(input);
  });

  it("leaves user-first and empty transcripts alone", () => {
    const userFirst = [msg({ role: "user", content: "hello" })];
    expect(sanitizeGoogleAssistantFirstOrdering(userFirst)).toBe(userFirst);
    const empty: AgentMessage[] = [];
    expect(sanitizeGoogleAssistantFirstOrdering(empty)).toBe(empty);
  });
});
