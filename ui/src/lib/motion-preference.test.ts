/* @vitest-environment jsdom */

// K6-17 motion-preference: TDD contract for the pure media-query rewrite from
// laolao-motion-preference.js (super-pinkie main, 122 lines).
import { describe, expect, it } from "vitest";
import {
  isReducedMotionQuery,
  rewriteReducedMotionQuery,
  REDUCED_MOTION_ALWAYS,
  REDUCED_MOTION_NEVER,
} from "./motion-preference.ts";

describe("constants", () => {
  it("uses always-true / always-false media tricks", () => {
    expect(REDUCED_MOTION_ALWAYS).toBe("(min-width: 0px)");
    expect(REDUCED_MOTION_NEVER).toBe("(max-width: 0.001px)");
  });
});

describe("isReducedMotionQuery", () => {
  it("matches all query forms, case-insensitively", () => {
    for (const query of [
      "(prefers-reduced-motion: reduce)",
      "(prefers-reduced-motion: no-preference)",
      "screen and (PREFERS-REDUCED-MOTION)",
    ]) {
      expect(isReducedMotionQuery(query)).toBe(true);
    }
  });

  it("rejects unrelated queries", () => {
    expect(isReducedMotionQuery("(min-width: 100px)")).toBe(false);
    expect(isReducedMotionQuery("")).toBe(false);
  });
});

describe("rewriteReducedMotionQuery", () => {
  it("turns a reduce query always-on when the app prefers reduce", () => {
    expect(rewriteReducedMotionQuery("screen and (prefers-reduced-motion: reduce)", true)).toBe(
      `screen and ${REDUCED_MOTION_ALWAYS}`,
    );
  });

  it("turns a no-preference query always-on when motion is full", () => {
    expect(rewriteReducedMotionQuery("(prefers-reduced-motion: no-preference)", false)).toBe(
      REDUCED_MOTION_ALWAYS,
    );
  });

  it("turns a reduce query always-off when motion is full", () => {
    expect(rewriteReducedMotionQuery("(prefers-reduced-motion: reduce)", false)).toBe(
      REDUCED_MOTION_NEVER,
    );
  });

  it("leaves unrelated queries untouched", () => {
    expect(rewriteReducedMotionQuery("screen and (min-width: 600px)", true)).toBe(
      "screen and (min-width: 600px)",
    );
  });

  it("rewrites multiple occurrences in one query", () => {
    expect(
      rewriteReducedMotionQuery(
        "(prefers-reduced-motion: reduce) and (prefers-reduced-motion: no-preference)",
        true,
      ),
    ).toBe(`${REDUCED_MOTION_ALWAYS} and ${REDUCED_MOTION_NEVER}`);
  });
});
