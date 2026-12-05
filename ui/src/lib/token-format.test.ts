/* @vitest-environment jsdom */

// K6-17 token-format: TDD contract for the shared number formatting rules
// migrated from laolao-token-format.js (super-pinkie main, 27 lines).
import { describe, expect, it } from "vitest";
import { tokenFormatPercent, tokenFormatTokens } from "./token-format.ts";

describe("tokenFormatTokens", () => {
  it("returns null for missing or invalid values (distinct from 0)", () => {
    expect(tokenFormatTokens(null)).toBeNull();
    expect(tokenFormatTokens(undefined)).toBeNull();
    expect(tokenFormatTokens(Number.NaN)).toBeNull();
    expect(tokenFormatTokens(Number.POSITIVE_INFINITY)).toBeNull();
    expect(tokenFormatTokens(-1)).toBeNull();
    expect(tokenFormatTokens("12")).toBe("12");
    expect(tokenFormatTokens(0)).toBe("0");
  });

  it("keeps numbers under 1000 as round integers", () => {
    expect(tokenFormatTokens(999)).toBe("999");
    expect(tokenFormatTokens(12.6)).toBe("13");
  });

  it("uses one decimal for k/M and drops a trailing .0", () => {
    expect(tokenFormatTokens(1000)).toBe("1k");
    expect(tokenFormatTokens(12_345)).toBe("12.3k");
    expect(tokenFormatTokens(5_500)).toBe("5.5k");
    expect(tokenFormatTokens(1_000_000)).toBe("1M");
    expect(tokenFormatTokens(2_500_000)).toBe("2.5M");
  });
});

describe("tokenFormatPercent", () => {
  it("returns null for missing or non-finite ratios", () => {
    expect(tokenFormatPercent(null)).toBeNull();
    expect(tokenFormatPercent(undefined)).toBeNull();
    expect(tokenFormatPercent(Number.NaN)).toBeNull();
  });

  it("rounds to whole percentages", () => {
    expect(tokenFormatPercent(0)).toBe("0%");
    expect(tokenFormatPercent(0.5)).toBe("50%");
    expect(tokenFormatPercent(0.1234)).toBe("12%");
    expect(tokenFormatPercent(1.5)).toBe("150%");
  });
});
