/** Tests ACP conversation id normalization from loose metadata values. */
import { describe, expect, it } from "vitest";
import { normalizeConversationText } from "./conversation-id.js";

describe("normalizeConversationText", () => {
  it("trims string values", () => {
    expect(normalizeConversationText("  abc-123 \n")).toBe("abc-123");
  });

  it("stringifies numbers, bigints, and booleans", () => {
    expect(normalizeConversationText(42)).toBe("42");
    expect(normalizeConversationText(BigInt(123))).toBe("123");
    expect(normalizeConversationText(true)).toBe("true");
    expect(normalizeConversationText(false)).toBe("false");
  });

  it("returns an empty string for unsupported types", () => {
    expect(normalizeConversationText(undefined)).toBe("");
    expect(normalizeConversationText(null)).toBe("");
    expect(normalizeConversationText({})).toBe("");
    expect(normalizeConversationText(["a"])).toBe("");
    expect(normalizeConversationText(Symbol("x"))).toBe("");
  });

  it("returns an empty string for whitespace-only strings", () => {
    expect(normalizeConversationText("   ")).toBe("");
  });
});
