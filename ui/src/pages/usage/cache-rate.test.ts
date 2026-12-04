import { describe, expect, it } from "vitest";
import { aggregateCacheMetrics, cacheMetrics } from "./cache-rate.ts";

describe("cacheMetrics", () => {
  it("returns nulls when given no totals", () => {
    expect(cacheMetrics()).toEqual({
      totalInput: null,
      cacheRead: null,
      cacheWrite: null,
      rate: null,
    });
  });

  it("computes the cache hit rate when every counter is present", () => {
    const result = cacheMetrics({ input: 100, cacheRead: 300, cacheWrite: 100 });
    expect(result.totalInput).toBe(500);
    expect(result.cacheRead).toBe(300);
    expect(result.cacheWrite).toBe(100);
    expect(result.rate).toBeCloseTo(0.6);
  });

  it("reports a null rate instead of dividing by zero when the total is zero", () => {
    const result = cacheMetrics({ input: 0, cacheRead: 0, cacheWrite: 0 });
    expect(result.totalInput).toBe(0);
    expect(result.rate).toBeNull();
  });

  it("falls back to a null rate when any counter is missing", () => {
    expect(cacheMetrics({ input: 100, cacheWrite: 0 }).rate).toBeNull();
  });

  it("falls back to a null total when a counter is negative or non-integer", () => {
    expect(cacheMetrics({ input: -1, cacheRead: 0, cacheWrite: 0 }).totalInput).toBeNull();
    expect(cacheMetrics({ input: 1.5, cacheRead: 0, cacheWrite: 0 }).totalInput).toBeNull();
  });
});

describe("aggregateCacheMetrics", () => {
  it("returns the empty metrics for an empty list", () => {
    expect(aggregateCacheMetrics([])).toEqual(cacheMetrics());
  });

  it("sums counters across every model before computing the rate", () => {
    const result = aggregateCacheMetrics([
      { totals: { input: 100, cacheRead: 100, cacheWrite: 0 } },
      { totals: { input: 100, cacheRead: 200, cacheWrite: 100 } },
    ]);
    expect(result.totalInput).toBe(600);
    expect(result.cacheRead).toBe(300);
    expect(result.rate).toBeCloseTo(0.5);
  });

  it("propagates a null rate when any one model is missing a counter", () => {
    const result = aggregateCacheMetrics([
      { totals: { input: 100, cacheRead: 100, cacheWrite: 0 } },
      { totals: { input: 100 } },
    ]);
    expect(result.totalInput).toBeNull();
    expect(result.rate).toBeNull();
  });
});
