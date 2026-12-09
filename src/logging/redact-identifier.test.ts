// Identifier redaction tests cover stable hashing, length clamping, and missing values.
import { describe, expect, it } from "vitest";
import { redactIdentifier, sha256HexPrefix } from "./redact-identifier.js";

describe("sha256HexPrefix", () => {
  it("is stable and defaults to 12 hex chars", () => {
    const a = sha256HexPrefix("user-1");
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(sha256HexPrefix("user-1")).toBe(a);
    expect(sha256HexPrefix("user-2")).not.toBe(a);
  });

  it("honors custom lengths and floors fractions", () => {
    expect(sha256HexPrefix("x", 6)).toHaveLength(6);
    expect(sha256HexPrefix("x", 6.9)).toHaveLength(6);
  });

  it("clamps non-positive lengths to 1 and non-finite lengths to 12", () => {
    expect(sha256HexPrefix("x", 0)).toHaveLength(1);
    expect(sha256HexPrefix("x", -5)).toHaveLength(1);
    expect(sha256HexPrefix("x", Number.NaN)).toHaveLength(12);
    expect(sha256HexPrefix("x", Number.POSITIVE_INFINITY)).toHaveLength(12);
  });
});

describe("redactIdentifier", () => {
  it("returns '-' for missing or blank values", () => {
    expect(redactIdentifier(undefined)).toBe("-");
    expect(redactIdentifier("")).toBe("-");
    expect(redactIdentifier("   ")).toBe("-");
  });

  it("returns a sha256-labelled hash and trims input", () => {
    const out = redactIdentifier("  abc  ");
    expect(out).toBe(`sha256:${sha256HexPrefix("abc")}`);
    expect(out).not.toContain("abc");
  });

  it("respects the len option", () => {
    expect(redactIdentifier("abc", { len: 8 })).toBe(`sha256:${sha256HexPrefix("abc", 8)}`);
  });
});
