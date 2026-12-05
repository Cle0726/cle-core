// Control UI module reconciles the local build-time usage floor against a live runtime
// counter snapshot (Pinkie's `pinkie.usage.get` RPC / local stats file), and provides the
// legacy flat-rate cost estimate and session-list fallback summation that back it.
//
// Migrated from `ui/injections/laolao-usage-stats.js` (super-pinkie). The DOM/widget half of
// that file (chip rendering, header mutation-observer refit, live/online indicator) is
// Pinkie-shell-specific and intentionally left behind, matching the "pure functions first"
// migration already used for `laolao-usage-cache.js` in PR #81.

/** Per-million-token legacy display pricing. Not a real model price; purely a compatibility
 *  multiplier for the historical display coefficient used before real per-model pricing. */
export const DEFAULT_LEGACY_USAGE_PRICING = {
  input: 0.2,
  output: 1.5,
  cacheRead: 0.02,
  cacheWrite: 0,
} as const;

const RECONCILED_COUNTER_KEYS = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "requests",
  "cost",
] as const;
type ReconciledCounterKey = (typeof RECONCILED_COUNTER_KEYS)[number];

/** A single build-time-or-live usage snapshot as reported by either source. */
export type UsageSnapshot = {
  input?: number | null;
  output?: number | null;
  cacheRead?: number | null;
  cacheWrite?: number | null;
  requests?: number | null;
  cost?: number | null;
  quota?: string | null;
  quotaNote?: string | null;
  updatedAt?: number | null;
  sourceUpdatedAt?: number | null;
};

/** The reconciled result: per-key max (never summed, to avoid double counting), plus a flag
 *  noting the live snapshot's counters are already folded in. */
export type ReconciledUsageSnapshot = UsageSnapshot & { runtimeIncluded: true };

function asFiniteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Reconciles a build-time floor snapshot (e.g. a packaged app's bundled JSON, which cannot be
 * rewritten after signing) against a live runtime snapshot (e.g. a gateway RPC counter), taking
 * the larger of each counter instead of summing them. Summing would double count: the build-time
 * floor and the live counter both already include every event up to whichever was captured more
 * recently, so adding them would count the shared history twice.
 *
 * Returns null when both inputs are absent; returns the lone snapshot unmodified when only one
 * is present (no reconciliation needed, and no `runtimeIncluded` flag — the caller did not
 * actually fold a second source in).
 */
export function reconcileBuildFloorWithLiveSnapshot(
  buildFloor: UsageSnapshot | null | undefined,
  liveSnapshot: UsageSnapshot | null | undefined,
): UsageSnapshot | ReconciledUsageSnapshot | null {
  if (!buildFloor && !liveSnapshot) {
    return null;
  }
  if (!buildFloor) {
    return liveSnapshot ?? null;
  }
  if (!liveSnapshot) {
    return buildFloor;
  }

  const counters = Object.fromEntries(
    RECONCILED_COUNTER_KEYS.map((key: ReconciledCounterKey) => {
      const fromFloor = asFiniteOrNull(buildFloor[key]);
      const fromLive = asFiniteOrNull(liveSnapshot[key]);
      if (fromFloor === null && fromLive === null) {
        return [key, null];
      }
      return [key, Math.max(fromFloor ?? 0, fromLive ?? 0)];
    }),
  ) as Record<ReconciledCounterKey, number | null>;

  return {
    ...buildFloor,
    ...counters,
    quota: buildFloor.quota ?? liveSnapshot.quota ?? null,
    quotaNote: buildFloor.quotaNote ?? liveSnapshot.quotaNote ?? "",
    updatedAt: Math.max(
      asFiniteOrNull(buildFloor.updatedAt) ?? 0,
      asFiniteOrNull(liveSnapshot.updatedAt) ?? 0,
    ),
    sourceUpdatedAt: Math.max(
      asFiniteOrNull(buildFloor.sourceUpdatedAt) ?? 0,
      asFiniteOrNull(liveSnapshot.updatedAt) ?? 0,
    ),
    runtimeIncluded: true,
  };
}

/**
 * Adds a runtime delta counter onto a base counter, for the case where the live runtime
 * snapshot was NOT already folded into the base (i.e. `reconcileBuildFloorWithLiveSnapshot`
 * was not applied upstream, so there is no risk of double counting). Pass `runtimeDelta: null`
 * when the runtime was already merged upstream, so this becomes a passthrough.
 */
export function addUnmergedRuntimeDelta(
  base: Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite" | "cost", number | null>>,
  runtimeDelta: Partial<
    Record<"input" | "output" | "cacheRead" | "cacheWrite" | "cost", number | null>
  > | null,
): Record<"input" | "output" | "cacheRead" | "cacheWrite" | "cost", number | null> {
  const keys = ["input", "output", "cacheRead", "cacheWrite", "cost"] as const;
  return Object.fromEntries(
    keys.map((key) => {
      const baseValue = asFiniteOrNull(base[key]);
      const extraValue = runtimeDelta ? asFiniteOrNull(runtimeDelta[key]) : null;
      if (baseValue === null) {
        return [key, extraValue];
      }
      return [key, baseValue + (extraValue ?? 0)];
    }),
  ) as Record<"input" | "output" | "cacheRead" | "cacheWrite" | "cost", number | null>;
}

type LegacyCostInput = {
  persistent?: boolean;
  cost?: number | null;
  input?: number | null;
  output?: number | null;
  cacheRead?: number | null;
};

/**
 * Estimates a display-only cost figure from token counts at a flat legacy per-million-token
 * rate, for snapshots that don't carry a real cost figure. Any existing finite `cost` (including
 * a lifetime/persistent-scope snapshot's cost) is returned as-is without re-estimating. Returns
 * null, not 0, when there is no real cost and the pricing table is entirely zero (estimating
 * would misleadingly imply a known-zero cost rather than an unknown one).
 */
export function estimateLegacyUsageCost(
  snapshot: LegacyCostInput,
  pricing: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  } = DEFAULT_LEGACY_USAGE_PRICING,
): number | null {
  if (snapshot.persistent) {
    return asFiniteOrNull(snapshot.cost);
  }
  const existingCost = asFiniteOrNull(snapshot.cost);
  if (existingCost !== null) {
    return existingCost;
  }
  const pricingEnabled =
    pricing.input > 0 || pricing.output > 0 || pricing.cacheRead > 0 || pricing.cacheWrite > 0;
  if (!pricingEnabled) {
    return null;
  }
  const input = asFiniteOrNull(snapshot.input) ?? 0;
  const output = asFiniteOrNull(snapshot.output) ?? 0;
  const cacheRead = asFiniteOrNull(snapshot.cacheRead) ?? 0;
  return (
    (input / 1e6) * pricing.input +
    (output / 1e6) * pricing.output +
    (cacheRead / 1e6) * pricing.cacheRead
  );
}

type SessionListUsageEntry = {
  inputTokens?: number;
  input?: number;
  outputTokens?: number;
  output?: number;
  cacheRead?: number;
  cacheReadTokens?: number;
  cache_read_input_tokens?: number;
};

/**
 * Sums input/output/cacheRead across a raw session list, as a fallback source when neither a
 * build-time floor nor a live runtime gauge snapshot is available. Tolerates the historical
 * mix of camelCase and short field-name aliases. `cacheRead` stays null (not 0) unless at least
 * one session actually reports a cache-read field, so the caller can distinguish "no cache
 * activity" from "this data source doesn't track cache reads".
 */
export function summarizeSessionListUsage(sessions: SessionListUsageEntry[]): {
  input: number;
  output: number;
  cacheRead: number | null;
} {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let hasCache = false;
  for (const session of sessions) {
    input += asFiniteOrNull(session.inputTokens ?? session.input) ?? 0;
    output += asFiniteOrNull(session.outputTokens ?? session.output) ?? 0;
    const cr = asFiniteOrNull(
      session.cacheRead ?? session.cacheReadTokens ?? session.cache_read_input_tokens,
    );
    if (cr !== null) {
      hasCache = true;
      cacheRead += cr;
    }
  }
  return { input, output, cacheRead: hasCache ? cacheRead : null };
}
