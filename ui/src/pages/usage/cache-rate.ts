/**
 * K6-16 · usage cache-hit-rate pure functions.
 *
 * Migrated from Pinkie's `ui/injections/laolao-usage-cache.js` (pure half only --
 * the file's `window.Pinkie.usageCache` DOM/polish helpers are Pinkie-shell-only
 * and are intentionally left behind; cle-core renders its own usage cards).
 *
 * Computes the cache-hit rate for a model's token totals, and the aggregate
 * rate across a list of per-model totals. A rate is reported only when every
 * contributing counter is a valid non-negative integer and the total input is
 * greater than zero -- otherwise the rate is `null` rather than a misleading 0%
 * or a division-by-zero NaN.
 */

export type CacheCountTotals = {
  input?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

export type CacheMetrics = {
  totalInput: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  rate: number | null;
};

export type ModelCacheTotals = {
  totals?: CacheCountTotals;
};

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const count = (value: unknown): number | null => (isCount(value) ? value : null);

/** Cache metrics for a single model's token totals. */
export function cacheMetrics(totals: CacheCountTotals = {}): CacheMetrics {
  const input = count(totals.input);
  const read = count(totals.cacheRead);
  const write = count(totals.cacheWrite);
  const totalInput =
    input === null || read === null || write === null ? null : input + read + write;
  const validTotal = count(totalInput);
  return {
    totalInput: validTotal,
    cacheRead: read,
    cacheWrite: write,
    rate: validTotal !== null && validTotal > 0 ? (read as number) / validTotal : null,
  };
}

/** Aggregate cache metrics across every model's totals. */
export function aggregateCacheMetrics(models: ModelCacheTotals[] = []): CacheMetrics {
  if (!Array.isArray(models) || models.length === 0) {
    return cacheMetrics();
  }
  const sums: Record<"input" | "cacheRead" | "cacheWrite", number | null> = {
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
  };
  for (const model of models) {
    for (const key of Object.keys(sums) as Array<keyof typeof sums>) {
      const value = count(model.totals?.[key]);
      if (value === null || sums[key] === null) {
        sums[key] = null;
      } else {
        sums[key] = (sums[key] as number) + value;
      }
    }
  }
  return cacheMetrics({
    input: sums.input ?? undefined,
    cacheRead: sums.cacheRead ?? undefined,
    cacheWrite: sums.cacheWrite ?? undefined,
  });
}
