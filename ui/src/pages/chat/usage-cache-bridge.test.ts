// K6-16a enginesSync bridge tests: contract only, no duplicate algorithm.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  registerUsageCacheMetrics,
  resetUsageCacheBridge,
  usageCacheBridge,
  type CacheMetricsValue,
} from "./usage-cache-bridge.ts";

const metrics: CacheMetricsValue = { totalInput: 3, cacheRead: 2, cacheWrite: 1, rate: 2 / 3 };

afterEach(() => {
  resetUsageCacheBridge();
  vi.unstubAllGlobals();
});

describe("usageCacheBridge", () => {
  it("uses a registered native implementation when present", () => {
    const cacheMetrics = vi.fn(() => metrics);
    const aggregateCacheMetrics = vi.fn(() => metrics);
    registerUsageCacheMetrics({ cacheMetrics, aggregateCacheMetrics });
    expect(usageCacheBridge.cacheMetrics({ input: 1 })).toBe(metrics);
    expect(usageCacheBridge.aggregateCacheMetrics([{ totals: {} }])).toBe(metrics);
    expect(cacheMetrics).toHaveBeenCalledWith({ input: 1 });
    expect(aggregateCacheMetrics).toHaveBeenCalledWith([{ totals: {} }]);
  });

  it("falls back to the legacy window.Pinkie.usageCache read contract", () => {
    const cacheMetrics = vi.fn(() => metrics);
    const aggregateCacheMetrics = vi.fn(() => metrics);
    vi.stubGlobal("Pinkie", { usageCache: { cacheMetrics, aggregateCacheMetrics } });
    expect(usageCacheBridge.cacheMetrics()).toEqual(metrics);
    expect(usageCacheBridge.aggregateCacheMetrics()).toEqual(metrics);
    expect(cacheMetrics).toHaveBeenCalledWith({});
    expect(aggregateCacheMetrics).toHaveBeenCalledWith([]);
  });

  it("fails with a clear Chinese error when neither implementation is present", () => {
    vi.stubGlobal("Pinkie", {});
    expect(() => usageCacheBridge.cacheMetrics()).toThrow(/cle-core#81/);
    expect(() => usageCacheBridge.aggregateCacheMetrics()).toThrow(/cle-core#81/);
  });
});
