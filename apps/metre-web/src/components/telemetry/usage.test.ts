import { describe, expect, it } from "vitest";
import {
  accumulateUsage,
  cacheHitRatePercent,
  formatCostUsd,
  formatTokenCount,
} from "./usage.js";

describe("accumulateUsage", () => {
  it("sums token fields across turns", () => {
    const totals = accumulateUsage([
      { input: 100, output: 50, cacheRead: 10, cacheWrite: 5 },
      { input: 200, output: 75, cacheRead: 20, cacheWrite: 0 },
    ]);
    expect(totals).toEqual({ input: 300, output: 125, cacheRead: 30, cacheWrite: 5, costUsd: null });
  });

  it("treats missing fields on a turn as zero", () => {
    const totals = accumulateUsage([{ input: 10 }, { output: 20 }]);
    expect(totals.input).toBe(10);
    expect(totals.output).toBe(20);
    expect(totals.cacheRead).toBe(0);
    expect(totals.cacheWrite).toBe(0);
  });

  it("sums costUsd when at least one turn reports it", () => {
    const totals = accumulateUsage([{ costUsd: 0.01 }, { costUsd: 0.02 }, {}]);
    expect(totals.costUsd).toBeCloseTo(0.03);
  });

  it("keeps costUsd null when no turn reports it", () => {
    const totals = accumulateUsage([{ input: 5 }, { output: 5 }]);
    expect(totals.costUsd).toBeNull();
  });

  it("returns all-zero totals for an empty turn list", () => {
    expect(accumulateUsage([])).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: null });
  });
});

describe("formatTokenCount", () => {
  it("renders em dash for null/undefined/NaN", () => {
    expect(formatTokenCount(null)).toBe("—");
    expect(formatTokenCount(undefined)).toBe("—");
    expect(formatTokenCount(Number.NaN)).toBe("—");
  });

  it("renders small counts as-is", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(999)).toBe("999");
  });

  it("renders K/M/B buckets trimming trailing .0", () => {
    expect(formatTokenCount(1500)).toBe("1.5K");
    expect(formatTokenCount(2000)).toBe("2K");
    expect(formatTokenCount(2_500_000)).toBe("2.5M");
    expect(formatTokenCount(3_000_000_000)).toBe("3B");
  });
});

describe("formatCostUsd", () => {
  it("renders em dash for null/undefined/non-finite", () => {
    expect(formatCostUsd(null)).toBe("—");
    expect(formatCostUsd(undefined)).toBe("—");
    expect(formatCostUsd(Infinity)).toBe("—");
  });

  it("uses 4 decimals under a cent", () => {
    expect(formatCostUsd(0.0042)).toBe("$0.0042");
    expect(formatCostUsd(0)).toBe("$0.0000");
  });

  it("uses 2 decimals at or above a cent", () => {
    expect(formatCostUsd(0.01)).toBe("$0.01");
    expect(formatCostUsd(12.345)).toBe("$12.35");
  });
});

describe("cacheHitRatePercent", () => {
  it("returns null when there is nothing to divide by", () => {
    expect(cacheHitRatePercent(0, 0)).toBeNull();
    expect(cacheHitRatePercent(null, null)).toBeNull();
    expect(cacheHitRatePercent(undefined, undefined)).toBeNull();
  });

  it("computes a rounded percent", () => {
    expect(cacheHitRatePercent(25, 75)).toBe(25);
    expect(cacheHitRatePercent(1, 2)).toBe(33);
  });

  it("caps at 100", () => {
    expect(cacheHitRatePercent(100, 0)).toBe(100);
  });
});

it("keeps valid usage when a turn reports negative token counts", () => {
  const totals = accumulateUsage([
    { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 },
    { input: -1, output: -1, cacheRead: -1, cacheWrite: -1, costUsd: 0.02 },
  ]);
  expect(totals).toEqual({ input: 10, output: 5, cacheRead: 2, cacheWrite: 1, costUsd: 0.02 });
  expect(formatTokenCount(-1)).toBe("—");
  expect(formatTokenCount(Infinity)).toBe("—");
});

it("treats negative counts like missing fields in the cache ratio", () => {
  expect(cacheHitRatePercent(-5, 10)).toBe(0);
  expect(cacheHitRatePercent(0, -1)).toBeNull();
});
