// Bounded redaction tests cover small-input passthrough and chunked replacement.
import { describe, expect, it } from "vitest";
import { replacePatternBounded } from "./redact-bounded.js";

describe("replacePatternBounded", () => {
  it("replaces normally when text is at or below the threshold", () => {
    expect(replacePatternBounded("a secret b secret", /secret/g, "X")).toBe("a X b X");
    expect(
      replacePatternBounded("secret", /secret/g, "X", { chunkThreshold: 6, chunkSize: 2 }),
    ).toBe("X");
  });

  it("chunks long input and still redacts matches inside each chunk", () => {
    const text = "secret-".repeat(10);
    const out = replacePatternBounded(text, /secret/g, "X", { chunkThreshold: 8, chunkSize: 7 });
    expect(out).toBe("X-".repeat(10));
  });

  it("may miss matches that span chunk boundaries", () => {
    const out = replacePatternBounded("abcsecretabc", /secret/g, "X", {
      chunkThreshold: 4,
      chunkSize: 6,
    });
    expect(out).toBe("abcsecretabc");
  });

  it("falls back to a plain replace when threshold or size is non-positive", () => {
    const text = "secret ".repeat(5);
    const expected = "X ".repeat(5);
    expect(replacePatternBounded(text, /secret/g, "X", { chunkThreshold: 0 })).toBe(expected);
    expect(replacePatternBounded(text, /secret/g, "X", { chunkThreshold: 1, chunkSize: 0 })).toBe(
      expected,
    );
  });

  it("supports function replacers", () => {
    expect(replacePatternBounded("a1b2", /\d/g, (m) => `<${m}>`)).toBe("a<1>b<2>");
  });
});
