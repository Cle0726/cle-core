// @vitest-environment node
// K6-17 (#91): exercise the public number formatters, not the boot bridge or usage sources.
import { describe, expect, it } from "vitest";
import { TOKEN_FORMAT } from "./token-format.ts";

describe("TOKEN_FORMAT public display contract", () => {
  it("keeps missing and non-finite inputs distinct from a valid zero", () => {
    for (const input of [null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(TOKEN_FORMAT.tokens(input), String(input)).toBeNull();
      expect(TOKEN_FORMAT.percent(input), String(input)).toBeNull();
    }
    expect(TOKEN_FORMAT.tokens(0)).toBe("0");
    expect(TOKEN_FORMAT.tokens("0")).toBe("0");
    expect(TOKEN_FORMAT.percent(0)).toBe("0%");
  });

  it("rejects negative or nonnumeric counts without rejecting decimal strings", () => {
    expect(TOKEN_FORMAT.tokens(-1)).toBeNull();
    expect(TOKEN_FORMAT.tokens("-1")).toBeNull();
    expect(TOKEN_FORMAT.tokens("not a count")).toBeNull();
    expect(TOKEN_FORMAT.tokens("12.6")).toBe("13");
  });

  it("keeps the k and M thresholds, rounds tenths and drops a trailing .0", () => {
    for (const [input, expected] of [
      [999, "999"],
      [1_000, "1k"],
      [12_000, "12k"],
      [12_389, "12.4k"],
      [999_900, "999.9k"],
      [1_000_000, "1M"],
      [1_790_000, "1.8M"],
      ["2500000", "2.5M"],
    ] as const) {
      expect(TOKEN_FORMAT.tokens(input), String(input)).toBe(expected);
    }
  });

  it("rounds ratios to whole percentages without clamping to 0-100%", () => {
    expect(TOKEN_FORMAT.percent(0.1249)).toBe("12%");
    expect(TOKEN_FORMAT.percent(0.125)).toBe("13%");
    expect(TOKEN_FORMAT.percent(-0.25)).toBe("-25%");
    expect(TOKEN_FORMAT.percent(1.5)).toBe("150%");
  });
});
