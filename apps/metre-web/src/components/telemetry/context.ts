// New-generation Metre context-window watermark: pure capacity classification.
//
// Mirrors the legacy Control UI's compaction-viewer tier rule (see
// `laolao-context-compact.js`: `compactionBudget.threshold * 0.9` -> "high",
// `percent >= 50` -> "mid", else "low") without importing it -- `apps/metre-web`
// is a standalone workspace package and must not share runtime with the
// legacy Control UI. Zero DOM, zero globals.

export type ContextWatermark = "low" | "mid" | "high";

export interface ContextCompactionBudget {
  /** Context window size this budget was computed against. */
  readonly window: number;
  /** Absolute token count at which auto-compaction fires. */
  readonly threshold: number;
  /** `threshold / window`, kept alongside it as the source already does. */
  readonly triggerRatio: number;
}

export interface ContextCapacity {
  readonly used: number;
  readonly limit: number;
  /** True when the token count is an estimate rather than an exact readout. */
  readonly approximate: boolean;
  readonly compactionBudget: ContextCompactionBudget | null;
}

/**
 * Builds a `ContextCapacity` from raw used/limit readings, or `null` when
 * either is missing or non-positive -- mirrors the source's guard so a
 * caller never has to re-derive the "no usage yet" case itself.
 */
export function contextCapacityOf(
  used: number | null | undefined,
  limit: number | null | undefined,
  options?: { approximate?: boolean; compactionBudget?: ContextCompactionBudget | null },
): ContextCapacity | null {
  if (used == null || !Number.isFinite(used) || used < 0) {
    return null;
  }
  if (limit == null || !Number.isFinite(limit) || limit <= 0) {
    return null;
  }
  return {
    used,
    limit,
    approximate: options?.approximate ?? false,
    compactionBudget: options?.compactionBudget ?? null,
  };
}

/** Usage as a 0-100 percent, rounded and capped at 100. */
export function contextUsedPercent(capacity: ContextCapacity): number {
  return Math.min(100, Math.round((capacity.used / capacity.limit) * 100));
}

/**
 * Classifies how full the context window is. "high" fires at 90% of the
 * way to the auto-compaction threshold when a budget is known (matching
 * the source's early warning before compaction actually triggers);
 * otherwise it falls back to the plain 50%-of-window mid-point.
 */
export function contextWatermark(capacity: ContextCapacity): ContextWatermark {
  const budget = capacity.compactionBudget;
  // A budget belongs to the model window it was calculated for.
  if (
    budget?.window === capacity.limit &&
    budget.threshold > 0 &&
    budget.threshold <= capacity.limit &&
    capacity.used >= budget.threshold * 0.9
  ) {
    return "high";
  }
  return capacity.used >= capacity.limit / 2 ? "mid" : "low";
}

/**
 * Human copy nudging the user toward manual compaction once the watermark
 * is "mid" or above. Returns "" at "low" -- mirrors the source's rule of
 * never showing a compaction nudge before it is relevant.
 */
export function contextCompactionHint(capacity: ContextCapacity): string {
  const watermark = contextWatermark(capacity);
  if (watermark === "low") {
    return "";
  }
  if (watermark === "high" && capacity.compactionBudget) {
    const pct = Math.round((capacity.compactionBudget.threshold / capacity.limit) * 100);
    return `\u5373\u5c06\u81ea\u52a8\u6574\u7406\u4e0a\u4e0b\u6587\uff08${pct}%\uff09\uff0c\u5efa\u8bae\u73b0\u5728\u624b\u52a8\u6574\u7406`;
  }
  return "\u4e0a\u4e0b\u6587\u5df2\u8d85\u8fc7\u4e00\u534a\uff0c\u53ef\u8003\u8651\u6574\u7406\u4ee5\u8282\u7701\u7a97\u53e3";
}
