// Pure command-palette matching: fuzzy subsequence scoring and ranking
// over a mixed session/action candidate list, plus cyclic keyboard
// selection index math. No DOM, no gateway access, no third-party brand
// names.

export type CommandPaletteKind = "session" | "action";

export interface CommandPaletteCandidate {
  readonly id: string;
  readonly kind: CommandPaletteKind;
  readonly label: string;
}

export interface CommandPaletteResult {
  readonly candidate: CommandPaletteCandidate;
  readonly score: number;
}

/**
 * Case-insensitive ordered-subsequence fuzzy match. Returns null when
 * `needle` is not a subsequence of `haystack` (characters must appear in
 * order, not necessarily contiguous). A higher score means a better match:
 * consecutive characters score higher than scattered ones, and a match
 * starting at index 0 scores higher than one starting later.
 */
export function fuzzyMatchScore(haystack: string, needle: string): number | null {
  const trimmedNeedle = needle.trim();
  if (trimmedNeedle.length === 0) {
    return 0;
  }
  // Score positions in code points, matching the query iterator.
  const lowerHaystack = Array.from(haystack.normalize("NFC").toLowerCase());
  const lowerNeedle = trimmedNeedle.normalize("NFC").toLowerCase();
  let score = 0;
  let searchFrom = 0;
  let previousMatchIndex = -1;
  let firstMatchIndex = -1;
  for (const char of lowerNeedle) {
    const index = lowerHaystack.indexOf(char, searchFrom);
    if (index === -1) {
      return null;
    }
    if (firstMatchIndex === -1) {
      firstMatchIndex = index;
    }
    const isConsecutive = previousMatchIndex !== -1 && index === previousMatchIndex + 1;
    score += isConsecutive ? 3 : 1;
    previousMatchIndex = index;
    searchFrom = index + 1;
  }
  // Reward an early first match (prefix-like matches float to the top).
  score += Math.max(0, 10 - firstMatchIndex);
  return score;
}

/**
 * Ranks candidates by fuzzy match score against `query`, filtering out
 * non-matches. A blank query returns all candidates unscored (score 0)
 * in their original relative order (stable sort), matching the palette's
 * "browse everything" idle state before the user types.
 */
export function rankCommandPaletteCandidates(
  candidates: readonly CommandPaletteCandidate[],
  query: string,
): readonly CommandPaletteResult[] {
  const scored: CommandPaletteResult[] = [];
  for (const candidate of candidates) {
    const score = fuzzyMatchScore(candidate.label, query);
    if (score !== null) {
      scored.push({ candidate, score });
    }
  }
  return scored
    .map((result, originalIndex) => ({ result, originalIndex }))
    .toSorted((a, b) => b.result.score - a.result.score || a.originalIndex - b.originalIndex)
    .map(({ result }) => result);
}

/**
 * Resolves the next/previous selected row index for keyboard navigation
 * (ArrowDown/ArrowUp) over a results list of `resultCount` rows, wrapping
 * at both ends. Returns null for an empty results list.
 */
export function stepPaletteSelection(
  resultCount: number,
  currentIndex: number | null,
  direction: "next" | "previous",
): number | null {
  if (resultCount <= 0) {
    return null;
  }
  if (currentIndex === null) {
    return direction === "next" ? 0 : resultCount - 1;
  }
  const delta = direction === "next" ? 1 : -1;
  return (currentIndex + delta + resultCount) % resultCount;
}
