// Number coercion facade tests cover the core-local non-negative helper.
import { describe, expect, it } from "vitest";
import { resolveNonNegativeNumber } from "./number-coercion.js";

describe("resolveNonNegativeNumber", () => {
  it.each([0, 1, 2.5, Number.MAX_VALUE])("keeps %s", (value) => {
    expect(resolveNonNegativeNumber(value)).toBe(value);
  });

  it.each([-1, -0.1, Number.NaN, Infinity, -Infinity, null, undefined])("drops %s", (value) => {
    expect(resolveNonNegativeNumber(value)).toBeUndefined();
  });
});
