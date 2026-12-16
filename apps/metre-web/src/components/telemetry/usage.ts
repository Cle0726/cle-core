// New-generation Metre runtime usage capsule: pure token/cost accounting.
//
// Mirrors the token-bucket formatting and additive-merge semantics of the
// legacy Control UI's `usage-capsule.ts` (`fmtTok`/`fmtCost`/`mergeStat`),
// reimplemented standalone because `apps/metre-web` must never import from
// or share a runtime with the legacy Control UI (see `vite.config.ts`).
// Zero DOM, zero globals, zero timers -- callers own the refresh cadence.

export interface UsageTurn {
  readonly input?: number | null;
  readonly output?: number | null;
  readonly cacheRead?: number | null;
  readonly cacheWrite?: number | null;
  readonly costUsd?: number | null;
}

export interface UsageTotals {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Null when no turn in the batch reported a cost. */
  readonly costUsd: number | null;
}

function tokenCountOrZero(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Sums token and cost fields across turns. Mirrors the source's additive
 * merge (`mergeStat`): a turn missing a field contributes zero to that
 * field, but `costUsd` stays `null` overall only when every turn omitted it.
 */
export function accumulateUsage(turns: readonly UsageTurn[]): UsageTotals {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let costUsd: number | null = null;
  for (const turn of turns) {
    input += tokenCountOrZero(turn.input);
    output += tokenCountOrZero(turn.output);
    cacheRead += tokenCountOrZero(turn.cacheRead);
    cacheWrite += tokenCountOrZero(turn.cacheWrite);
    if (typeof turn.costUsd === "number" && Number.isFinite(turn.costUsd)) {
      costUsd = (costUsd ?? 0) + turn.costUsd;
    }
  }
  return { input, output, cacheRead, cacheWrite, costUsd };
}

/** Formats a token count using the same K/M/B buckets as the legacy capsule. */
export function formatTokenCount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) {
    return "\u2014";
  }
  if (n >= 1e9) {
    return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  }
  if (n >= 1e6) {
    return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  }
  if (n >= 1e3) {
    return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  }
  return String(Math.round(n));
}

/**
 * Formats a USD amount with the legacy capsule's precision rule: four
 * decimals under one cent, two decimals at or above it.
 */
export function formatCostUsd(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) {
    return "\u2014";
  }
  return "$" + (usd >= 0.01 ? usd.toFixed(2) : usd.toFixed(4));
}

/**
 * Fraction of input tokens that were served from cache, as a 0-100 percent
 * rounded integer. Returns `null` when there is nothing to divide by --
 * never reports a misleading 0%.
 */
export function cacheHitRatePercent(
  cacheRead: number | null | undefined,
  input: number | null | undefined,
): number | null {
  const read = tokenCountOrZero(cacheRead);
  const total = read + tokenCountOrZero(input);
  if (total <= 0) {
    return null;
  }
  return Math.min(100, Math.round((read / total) * 100));
}
