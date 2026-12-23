import { describe, expect, it } from "vitest";
import {
  contextCapacityOf,
  contextCompactionHint,
  contextUsedPercent,
  contextWatermark,
} from "./context.js";
import type { ContextCompactionBudget } from "./context.js";

describe("contextCapacityOf", () => {
  it("returns null when used is missing, non-finite, or negative", () => {
    expect(contextCapacityOf(null, 100)).toBeNull();
    expect(contextCapacityOf(undefined, 100)).toBeNull();
    expect(contextCapacityOf(Number.NaN, 100)).toBeNull();
    expect(contextCapacityOf(-1, 100)).toBeNull();
  });

  it("returns null when limit is missing, non-finite, or non-positive", () => {
    expect(contextCapacityOf(10, null)).toBeNull();
    expect(contextCapacityOf(10, undefined)).toBeNull();
    expect(contextCapacityOf(10, 0)).toBeNull();
    expect(contextCapacityOf(10, -5)).toBeNull();
  });

  it("defaults approximate to false and compactionBudget to null", () => {
    const capacity = contextCapacityOf(10, 100);
    expect(capacity).toEqual({ used: 10, limit: 100, approximate: false, compactionBudget: null });
  });

  it("carries through options when provided", () => {
    const budget: ContextCompactionBudget = { window: 100, threshold: 90, triggerRatio: 0.9 };
    const capacity = contextCapacityOf(10, 100, { approximate: true, compactionBudget: budget });
    expect(capacity).toEqual({ used: 10, limit: 100, approximate: true, compactionBudget: budget });
  });
});

describe("contextUsedPercent", () => {
  it("rounds and caps at 100", () => {
    expect(contextUsedPercent({ used: 50, limit: 100, approximate: false, compactionBudget: null })).toBe(50);
    expect(contextUsedPercent({ used: 33, limit: 100, approximate: false, compactionBudget: null })).toBe(33);
    expect(contextUsedPercent({ used: 150, limit: 100, approximate: false, compactionBudget: null })).toBe(100);
  });
});

describe("contextWatermark", () => {
  it.each([0, -10, 105])("ignores an invalid compaction threshold of %i", (threshold) => {
    const compactionBudget = { window: 100, threshold, triggerRatio: threshold / 100 };
    const capacity = { used: 5, limit: 100, approximate: false, compactionBudget };
    expect(contextWatermark(capacity)).toBe("low");
    expect(contextCompactionHint(capacity)).toBe("");
    expect(contextWatermark({ ...capacity, used: 98 })).toBe("mid");
  });

  it("reports the threshold actually used to trigger the warning", () => {
    const compactionBudget = { window: 100, threshold: 80, triggerRatio: 1.5 };
    expect(contextCompactionHint({ used: 75, limit: 100, approximate: false, compactionBudget }))
      .toContain("80%");
  });

  it("is low under 50% with no budget", () => {
    expect(contextWatermark({ used: 10, limit: 100, approximate: false, compactionBudget: null })).toBe("low");
  });

  it("is mid at or above 50% with no budget", () => {
    expect(contextWatermark({ used: 50, limit: 100, approximate: false, compactionBudget: null })).toBe("mid");
  });

  it("is high at 90% of the compaction threshold when a budget is known", () => {
    const budget: ContextCompactionBudget = { window: 100, threshold: 80, triggerRatio: 0.8 };
    expect(contextWatermark({ used: 71, limit: 100, approximate: false, compactionBudget: budget })).toBe("mid");
    expect(contextWatermark({ used: 72, limit: 100, approximate: false, compactionBudget: budget })).toBe("high");
  });
});

describe("contextCompactionHint", () => {
  it("is empty at low watermark", () => {
    expect(contextCompactionHint({ used: 10, limit: 100, approximate: false, compactionBudget: null })).toBe("");
  });

  it("gives the generic mid-watermark hint without a budget", () => {
    const hint = contextCompactionHint({ used: 60, limit: 100, approximate: false, compactionBudget: null });
    expect(hint).toContain("上下文");
  });

  it("gives the percent-specific high-watermark hint with a budget", () => {
    const budget: ContextCompactionBudget = { window: 100, threshold: 80, triggerRatio: 0.8 };
    const hint = contextCompactionHint({ used: 75, limit: 100, approximate: false, compactionBudget: budget });
    expect(hint).toContain("80%");
  });
});

it("does not trigger the halfway hint when only the display rounds up to 50%", () => {
  const capacity = { used: 499, limit: 1000, approximate: false, compactionBudget: null };
  expect(contextUsedPercent(capacity)).toBe(50);
  expect(contextWatermark(capacity)).toBe("low");
  expect(contextCompactionHint(capacity)).toBe("");
  expect(contextWatermark({ ...capacity, used: 500 })).toBe("mid");
});
