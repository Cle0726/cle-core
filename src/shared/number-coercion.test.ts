import { describe, expect, it } from "vitest";
import { resolveNonNegativeNumber } from "./number-coercion.js";

describe("resolveNonNegativeNumber", () => {
  it("keeps finite non-negative numbers", () => {
    expect(resolveNonNegativeNumber(0)).toBe(0);
    expect(resolveNonNegativeNumber(12.5)).toBe(12.5);
  });

  it("drops negative, non-finite and missing values", () => {
    expect(resolveNonNegativeNumber(-1)).toBeUndefined();
    expect(resolveNonNegativeNumber(Number.NaN)).toBeUndefined();
    expect(resolveNonNegativeNumber(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(resolveNonNegativeNumber(null)).toBeUndefined();
    expect(resolveNonNegativeNumber(undefined)).toBeUndefined();
  });
});
