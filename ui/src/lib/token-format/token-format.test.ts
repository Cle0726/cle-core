// K6 token-format: TDD contract for the pure token/percent display helpers
// migrated from laolao-token-format (super-pinkie main, 27 lines).
import { describe, expect, it } from "vitest";
import { percent, tokens, trimTrailingZero } from "./token-format.ts";

describe("trimTrailingZero", () => {
  it("strips a trailing .0", () => {
    expect(trimTrailingZero("3.0")).toBe("3");
    expect(trimTrailingZero("1.0")).toBe("1");
  });

  it("leaves a non-.0 decimal untouched", () => {
    expect(trimTrailingZero("1.5")).toBe("1.5");
    expect(trimTrailingZero("2.3")).toBe("2.3");
  });

  it("leaves a plain integer string untouched", () => {
    expect(trimTrailingZero("42")).toBe("42");
  });
});

describe("tokens", () => {
  it("treats null / undefined as no data, not zero", () => {
    expect(tokens(null)).toBeNull();
    expect(tokens(undefined)).toBeNull();
  });

  it("formats the valid value 0 as the string '0', distinct from no data", () => {
    expect(tokens(0)).toBe("0");
  });

  it("returns null for negative values", () => {
    expect(tokens(-1)).toBeNull();
    expect(tokens(-1000)).toBeNull();
  });

  it("returns null for non-finite values", () => {
    expect(tokens(Number.NaN)).toBeNull();
    expect(tokens(Infinity)).toBeNull();
    expect(tokens(-Infinity)).toBeNull();
  });

  it("renders values under 1000 as a rounded integer string", () => {
    expect(tokens(1)).toBe("1");
    expect(tokens(999)).toBe("999");
    expect(tokens(42.4)).toBe("42");
    expect(tokens(42.6)).toBe("43");
  });

  it("switches to the k suffix at 1000, dropping a trailing .0", () => {
    expect(tokens(1000)).toBe("1k");
    expect(tokens(1500)).toBe("1.5k");
    expect(tokens(999999)).toBe("1000k");
  });

  it("caps k values at one decimal place", () => {
    expect(tokens(1550)).toBe("1.6k");
    expect(tokens(1234)).toBe("1.2k");
  });

  it("switches to the M suffix at 1e6, dropping a trailing .0", () => {
    expect(tokens(1e6)).toBe("1M");
    expect(tokens(1.5e6)).toBe("1.5M");
  });

  it("caps M values at one decimal place", () => {
    expect(tokens(1_550_000)).toBe("1.6M");
    expect(tokens(2_340_000)).toBe("2.3M");
  });

  it("never emits a trailing .0 for an integral k/M value", () => {
    expect(tokens(2000)).toBe("2k");
    expect(tokens(3_000_000)).toBe("3M");
  });

  it("coerces numeric-like string input the same as the legacy snippet", () => {
    expect(tokens("1500" as unknown as number)).toBe("1.5k");
  });
});

describe("percent", () => {
  it("treats null / undefined as no data, not zero", () => {
    expect(percent(null)).toBeNull();
    expect(percent(undefined)).toBeNull();
  });

  it("formats the valid ratio 0 as '0%', distinct from no data", () => {
    expect(percent(0)).toBe("0%");
  });

  it("returns null for non-finite ratios", () => {
    expect(percent(Number.NaN)).toBeNull();
    expect(percent(Infinity)).toBeNull();
    expect(percent(-Infinity)).toBeNull();
  });

  it("rounds to the nearest whole percent", () => {
    expect(percent(0.42)).toBe("42%");
    expect(percent(1)).toBe("100%");
  });

  it("rounds at the .5 boundary the way Math.round does", () => {
    expect(percent(0.005)).toBe("1%");
    expect(percent(0.004)).toBe("0%");
    expect(percent(0.125)).toBe("13%");
  });

  it("does not special-case a negative ratio beyond finiteness", () => {
    expect(percent(-0.1)).toBe("-10%");
  });
});
