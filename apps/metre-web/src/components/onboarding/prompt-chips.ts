// Pure keyboard-navigation and selection logic for the onboarding card's
// quick-prompt chip row (K8-3-FRONTEND-DESIGN.md components/onboarding/).
// No DOM, no gateway access, no third-party brand names.
//
// The chip row is a horizontal list of pre-written Chinese starter prompts a
// new user can pick instead of typing from scratch. This module only answers
// "which chip index does ArrowLeft/ArrowRight/Home/End move focus to" and
// "what prompt text does picking chip N resolve to" -- rendering, DOM focus
// calls, and dispatching the resulting prompt into the composer all stay in
// the thin Lit view.

export interface PromptChip {
  readonly id: string;
  /** Short label shown on the chip itself. */
  readonly label: string;
  /** Full prompt text inserted into the composer when the chip is picked. */
  readonly prompt: string;
}

export type ChipNavKey = "ArrowLeft" | "ArrowRight" | "Home" | "End";

const NAV_KEYS: ReadonlySet<string> = new Set<ChipNavKey>(["ArrowLeft", "ArrowRight", "Home", "End"]);

export function isChipNavKey(key: string): key is ChipNavKey {
  return NAV_KEYS.has(key);
}

/**
 * Computes the next focused chip index for a horizontal, non-wrapping
 * arrow-key list (`Home`/`End` jump to the ends; `ArrowLeft`/`ArrowRight`
 * clamp at the ends rather than wrapping, matching the sidebar/search
 * keyboard-nav convention of explicit bounds over wraparound).
 *
 * Returns `currentIndex` unchanged for an empty chip list or an
 * out-of-range `currentIndex`.
 */
export function nextChipIndex(
  chips: readonly PromptChip[],
  currentIndex: number,
  key: ChipNavKey,
): number {
  if (chips.length === 0) {
    return currentIndex;
  }
  const lastIndex = chips.length - 1;
  const clampedCurrent = Math.min(Math.max(currentIndex, 0), lastIndex);
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return lastIndex;
    case "ArrowLeft":
      return Math.max(clampedCurrent - 1, 0);
    case "ArrowRight":
      return Math.min(clampedCurrent + 1, lastIndex);
    default:
      return clampedCurrent;
  }
}

/** Resolves the prompt text for a chip id, or `null` if no chip matches. */
export function resolveChipPrompt(
  chips: readonly PromptChip[],
  chipId: string,
): string | null {
  return chips.find((chip) => chip.id === chipId)?.prompt ?? null;
}
