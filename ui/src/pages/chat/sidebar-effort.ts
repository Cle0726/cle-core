// Pure Pinkie reasoning-tier / effort-choice decision helpers (K6-26,
// laolao-sidebar.js: reasoningTier/effortChoice/effortLevel). Ported 1:1
// from the injection's decision logic, with localStorage access pulled out
// to the caller: these functions take the raw stored string (or null) and
// decide what it means, so there is no window/localStorage global here.

const REASONING_ELIGIBLE_MODES = [
  "main",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
];
const REASONING_ELIGIBLE_PATTERN = new RegExp(`^agent:(${REASONING_ELIGIBLE_MODES.join("|")}):`);

/** True when `sessionKey` belongs to one of the modes that support reasoning tiers. */
export function isReasoningEligibleSessionKey(sessionKey: unknown): boolean {
  return REASONING_ELIGIBLE_PATTERN.test(String(sessionKey || ""));
}

export type ReasoningTier = "max" | "ultra";

/** Validates a raw localStorage value for the reasoning-tier override key. */
export function parseReasoningTier(raw: string | null): ReasoningTier | "" {
  return raw === "max" || raw === "ultra" ? raw : "";
}

export interface EffortChoice {
  tier?: string;
  backend?: string;
}

/** Parses the raw localStorage JSON for the composer's effort-choice slider. */
export function parseEffortChoice(raw: string | null): EffortChoice | null {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as EffortChoice) : null;
  } catch {
    return null;
  }
}

/**
 * Resolves whether to show an effort-level badge before sending: a
 * session-eligible reasoning-tier override (Max/Ultra) wins outright;
 * otherwise the composer's effort choice is flagged only when the model's
 * native backend tier had to compensate (round up or down) for the chosen
 * one, or when the choice itself is "adaptive".
 */
export function resolveEffortLevel(
  sessionKey: unknown,
  rawReasoningTier: string | null,
  rawEffortChoice: string | null,
): ReasoningTier | "adaptive" | string | "" {
  if (!isReasoningEligibleSessionKey(sessionKey)) {
    return "";
  }
  const enhanced = parseReasoningTier(rawReasoningTier);
  if (enhanced) {
    return enhanced;
  }
  const choice = parseEffortChoice(rawEffortChoice);
  const level = String(choice?.tier || "");
  if (!level) {
    return "";
  }
  if (level === "adaptive") {
    return level;
  }
  return choice?.backend && choice.backend !== level ? level : "";
}
