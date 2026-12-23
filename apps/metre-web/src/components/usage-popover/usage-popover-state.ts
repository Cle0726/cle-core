// Pure aggregation + Chinese-locale formatting for an inline per-session /
// per-model usage breakdown (K8-3-FRONTEND-DESIGN.md §3.3 L249: "sessions.usage
// 行内展开"). Deliberately self-contained: each K8-3 slice keeps its pure
// state independent of sibling slices (see components/telemetry/,
// components/panes/), so this does not import from components/telemetry/
// even though the token/cost formatting rules happen to mirror it. Zero DOM,
// zero globals, zero timers -- callers own the refresh cadence.

export type UsagePopoverGroupBy = "session" | "model";

export interface UsagePopoverTurn {
  readonly sessionKey: string;
  readonly sessionLabel?: string | null;
  readonly model?: string | null;
  readonly modelProvider?: string | null;
  readonly input?: number | null;
  readonly output?: number | null;
  readonly cacheRead?: number | null;
  readonly cacheWrite?: number | null;
  readonly costUsd?: number | null;
}

export interface UsagePopoverTotals {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Null when no turn in the group reported a cost. */
  readonly costUsd: number | null;
}

export interface UsagePopoverRow {
  readonly key: string;
  readonly label: string;
  readonly totals: UsagePopoverTotals;
  readonly turnCount: number;
}

const UNKNOWN_MODEL_LABEL = "未知模型";

function tokenCountOrZero(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function totalTokens(totals: UsagePopoverTotals): number {
  return totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
}

/**
 * Sums token and cost fields across turns. A turn missing a field
 * contributes zero to that field; `costUsd` stays `null` overall only
 * when every turn in the batch omitted it (never coerced to 0, which
 * would misreport "free" when the figure is simply unknown).
 */
export function accumulateUsagePopoverTotals(
  turns: readonly UsagePopoverTurn[],
): UsagePopoverTotals {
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

function modelRowLabel(model: string | null | undefined, provider: string | null | undefined): string {
  if (!model) {
    return UNKNOWN_MODEL_LABEL;
  }
  return provider ? `${provider} · ${model}` : model;
}

function modelRowKey(model: string | null | undefined, provider: string | null | undefined): string {
  if (!model) {
    return "__unknown__";
  }
  // A slash can also be part of the model ID itself.
  return JSON.stringify([provider || "", model]);
}

/**
 * Groups turns by session or by model and aggregates each group's totals.
 * Rows are sorted by total token volume descending (the heaviest group
 * first), with a stable tie-break on the grouping key so equal-usage rows
 * never reorder between renders. An empty `turns` list yields `[]` --
 * callers use `isUsagePopoverEmpty` to render the zero-usage empty state.
 */
export function buildUsagePopoverRows(
  turns: readonly UsagePopoverTurn[],
  groupBy: UsagePopoverGroupBy,
): readonly UsagePopoverRow[] {
  const buckets = new Map<string, { label: string; turns: UsagePopoverTurn[] }>();
  for (const turn of turns) {
    const key = groupBy === "session" ? turn.sessionKey : modelRowKey(turn.model, turn.modelProvider);
    const label =
      groupBy === "session"
        ? turn.sessionLabel || turn.sessionKey
        : modelRowLabel(turn.model, turn.modelProvider);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.turns.push(turn);
    } else {
      buckets.set(key, { label, turns: [turn] });
    }
  }
  const rows: UsagePopoverRow[] = [];
  for (const [key, bucket] of buckets) {
    rows.push({
      key,
      label: bucket.label,
      totals: accumulateUsagePopoverTotals(bucket.turns),
      turnCount: bucket.turns.length,
    });
  }
  rows.sort((a, b) => {
    const diff = totalTokens(b.totals) - totalTokens(a.totals);
    return diff !== 0 ? diff : a.key.localeCompare(b.key);
  });
  return rows;
}

/**
 * True when there is nothing to show: no rows at all, or every row's
 * totals are exactly zero/unknown. Lets the component render a single
 * "暂无用量数据" empty state instead of a table of all-zero rows.
 */
export function isUsagePopoverEmpty(rows: readonly UsagePopoverRow[]): boolean {
  return rows.every(
    (row) =>
      row.totals.input === 0 &&
      row.totals.output === 0 &&
      row.totals.cacheRead === 0 &&
      row.totals.cacheWrite === 0 &&
      row.totals.costUsd === null,
  );
}

/** Formats a token count using K/M/B unit buckets; "—" for missing or invalid counts. */
export function formatUsagePopoverTokenCount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) {
    return "—";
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
 * Formats a USD amount: four decimals under one cent (so small per-turn
 * costs don't all collapse to "$0.00"), two decimals at or above it.
 * "—" when the cost is unknown (never "$0.00", which would misreport
 * a missing figure as a free turn).
 */
export function formatUsagePopoverCostUsd(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) {
    return "—";
  }
  return "$" + (usd >= 0.01 ? usd.toFixed(2) : usd.toFixed(4));
}
