// Google turn ordering tests cover the assistant-first bootstrap insertion.
import { describe, expect, it } from "vitest";
import { sanitizeGoogleAssistantFirstOrdering } from "./google-turn-ordering.js";

type Messages = Parameters<typeof sanitizeGoogleAssistantFirstOrdering>[0];

describe("sanitizeGoogleAssistantFirstOrdering", () => {
  it("prepends a bootstrap user turn before an assistant-first transcript", () => {
    const assistant = { role: "assistant", content: "hi" };
    const out = sanitizeGoogleAssistantFirstOrdering([assistant] as unknown as Messages);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ role: "user", content: "(session bootstrap)" });
    expect(out[1]).toBe(assistant);
  });

  it("is idempotent once the bootstrap exists", () => {
    const input = [
      { role: "user", content: " (session bootstrap) " },
      { role: "assistant", content: "hi" },
    ] as unknown as Messages;
    expect(sanitizeGoogleAssistantFirstOrdering(input)).toBe(input);
  });

  it("leaves user-first and empty transcripts untouched", () => {
    const userFirst = [{ role: "user", content: "hello" }] as unknown as Messages;
    expect(sanitizeGoogleAssistantFirstOrdering(userFirst)).toBe(userFirst);
    const empty: Messages = [];
    expect(sanitizeGoogleAssistantFirstOrdering(empty)).toBe(empty);
  });
});
