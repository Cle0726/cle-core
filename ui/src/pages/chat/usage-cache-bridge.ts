/**
 * K6-16a enginesSync bridge for the usage-cache pure metrics.
 *
 * The pure implementation lives in `pages/usage/cache-rate.ts` (cle-core#81,
 * kx5, claimed first). This module deliberately does NOT duplicate those
 * functions. It provides a stable `usageCache` namespace for
 * `window.Pinkie.enginesSync` that resolves to:
 *   1. a registered native implementation (once #81 is merged and registers), or
 *   2. the legacy `window.Pinkie.usageCache` object while the injection is present.
 *
 * No new window global is introduced; the only surface is the existing
 * `Pinkie.enginesSync` snapshot. No duplicate algorithm lives here.
 */

export type CacheMetricsValue = {
  totalInput: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  rate: number | null;
};

export type UsageCacheMetricsApi = {
  cacheMetrics: (totals?: Record<string, unknown>) => CacheMetricsValue;
  aggregateCacheMetrics: (
    models?: readonly { totals?: Record<string, unknown> }[],
  ) => CacheMetricsValue;
};

type GlobalWithUsageCache = Record<string, unknown> & {
  Pinkie?: { usageCache?: Partial<UsageCacheMetricsApi> };
};

let registered: UsageCacheMetricsApi | null = null;

/** Called by the owning implementation (#81) once merged, no-op otherwise. */
export function registerUsageCacheMetrics(api: UsageCacheMetricsApi): void {
  registered = api;
}

function legacy(): Partial<UsageCacheMetricsApi> | null {
  const scope = globalThis as GlobalWithUsageCache;
  const value = scope.Pinkie?.usageCache;
  return value && typeof value === "object" ? value : null;
}

export const usageCacheBridge: UsageCacheMetricsApi = {
  cacheMetrics: (totals) => {
    const impl = registered ?? legacy();
    if (typeof impl?.cacheMetrics !== "function") {
      throw new Error("usage-cache 纯函数尚未接入（cle-core#81）");
    }
    return impl.cacheMetrics(totals ?? {});
  },
  aggregateCacheMetrics: (models) => {
    const impl = registered ?? legacy();
    if (typeof impl?.aggregateCacheMetrics !== "function") {
      throw new Error("usage-cache 纯函数尚未接入（cle-core#81）");
    }
    return impl.aggregateCacheMetrics(models ?? []);
  },
};

/** Test-only reset; not used in production. */
export function resetUsageCacheBridge(): void {
  registered = null;
}
