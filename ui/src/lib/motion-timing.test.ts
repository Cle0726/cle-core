/* @vitest-environment jsdom */

// K6-17 motion: TDD contract for pure timing helpers from laolao-motion.js
// (super-pinkie main, 133 lines).
import { describe, expect, it } from "vitest";
import { clampProgress, stableAfter, transformScalePercent } from "./motion-timing.ts";

describe("clampProgress", () => {
  it("clamps into 0..100 and rounds to an integer", () => {
    expect(clampProgress(-10)).toBe(0);
    expect(clampProgress(42.6)).toBe(43);
    expect(clampProgress(120)).toBe(100);
  });

  it("treats NaN and non-numeric values as 0; Infinity clamps to 100 like the injection", () => {
    expect(clampProgress(Number.NaN)).toBe(0);
    expect(clampProgress(Number.POSITIVE_INFINITY)).toBe(100);
    expect(clampProgress("abc")).toBe(0);
  });
});

describe("transformScalePercent", () => {
  it("reads scaleX() transforms", () => {
    expect(transformScalePercent("scaleX(0.42)")).toBe(42);
    expect(transformScalePercent("scaleX(1)")).toBe(100);
  });

  it("reads matrix() and matrix3d() first component", () => {
    expect(transformScalePercent("matrix(0.5, 0, 0, 1, 0, 0)")).toBe(50);
    expect(
      transformScalePercent("matrix3d(0.25, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)"),
    ).toBe(25);
  });

  it("clamps into 0..100 and returns null for unparsable transforms", () => {
    expect(transformScalePercent("scaleX(2)")).toBe(100);
    expect(transformScalePercent("none")).toBeNull();
    expect(transformScalePercent("")).toBeNull();
  });
});

describe("stableAfter", () => {
  it("requires a condition to hold for the full duration", () => {
    const check = stableAfter(240);
    expect(check(1000, true)).toBe(false);
    expect(check(1239, true)).toBe(false);
    expect(check(1240, true)).toBe(true);
  });

  it("resets when the condition briefly fails", () => {
    const check = stableAfter(240);
    expect(check(1000, true)).toBe(false);
    expect(check(1100, false)).toBe(false);
    expect(check(1200, true)).toBe(false);
    expect(check(1440, true)).toBe(true);
  });
});
