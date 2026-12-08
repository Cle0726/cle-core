// Pure state for the "Andante ∨" tempo chip's thinking-tier popover (#839,
// K8-3 composer). Mirrors the documented --metre-tempo-period table and the
// aria-valuetext reading ("Andante · <label>思考") so the Lit component only
// has to render what this module computes -- no DOM here.

export type TempoTier =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "adaptive"
  | "max"
  | "ultra";

/** Ascending tier order, lowest effort first. */
export const TEMPO_TIER_ORDER: readonly TempoTier[] = Object.freeze([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "adaptive",
  "max",
  "ultra",
]);

/** Pulse period in ms per tier, from the documented --metre-tempo-period table. */
export const TEMPO_PERIOD_MS: Readonly<Record<TempoTier, number>> = Object.freeze({
  off: 0,
  minimal: 750,
  low: 910,
  medium: 1110,
  high: 1360,
  xhigh: 1820,
  adaptive: 1900,
  max: 2310,
  ultra: 2600,
});

/** Chinese label per tier, used standalone and inside tempoValueText(). */
export const TEMPO_TIER_LABEL: Readonly<Record<TempoTier, string>> = Object.freeze({
  off: "关闭",
  minimal: "最小",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  adaptive: "自适应",
  max: "最大",
  ultra: "极限",
});

/** aria-valuetext for the popover slider, e.g. "Andante · 高思考". */
export function tempoValueText(tier: TempoTier): string {
  return `Andante · ${TEMPO_TIER_LABEL[tier]}思考`;
}

/** ArrowLeft/ArrowRight one-tier step, clamped at both ends. */
export function stepTempoTier(current: TempoTier, direction: "prev" | "next"): TempoTier {
  const index = TEMPO_TIER_ORDER.indexOf(current);
  const nextIndex = direction === "next" ? index + 1 : index - 1;
  const clamped = Math.min(Math.max(nextIndex, 0), TEMPO_TIER_ORDER.length - 1);
  return TEMPO_TIER_ORDER[clamped]!;
}

/** Home/End jump to the first/last tier. */
export function tempoTierAtEdge(edge: "home" | "end"): TempoTier {
  return edge === "home" ? TEMPO_TIER_ORDER[0]! : TEMPO_TIER_ORDER[TEMPO_TIER_ORDER.length - 1]!;
}

/** Narrow a gateway `thinkingLevel` string to a known tier; anything else reads as "off". */
export function tempoTierFromThinkingLevel(level: string | null | undefined): TempoTier {
  return (TEMPO_TIER_ORDER as readonly string[]).includes(level ?? "") ? (level as TempoTier) : "off";
}

/** `sessions.patch` thinkingLevel for a tier: "off" clears the override (null). */
export function thinkingLevelForTempoTier(tier: TempoTier): string | null {
  return tier === "off" ? null : tier;
}
