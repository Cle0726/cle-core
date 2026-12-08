// Control UI tests cover strip-thinking-tags delegation.
import { describe, expect, it } from "vitest";
import { stripThinkingTags } from "./strip-thinking-tags.ts";

describe("stripThinkingTags", () => {
  it("leaves plain text untouched", () => {
    expect(stripThinkingTags("hello world")).toBe("hello world");
  });

  it("removes thinking blocks", () => {
    const out = stripThinkingTags("<think>secret</think>visible");
    expect(out).not.toContain("secret");
    expect(out).toContain("visible");
  });
});
