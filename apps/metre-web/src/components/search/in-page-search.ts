// Pure in-page find engine: case-insensitive substring matching with
// cyclic next/previous navigation and XSS-safe snippet splitting.
// No DOM, no gateway access, no third-party brand names.

import { findMatchPositions } from "./thread-find-engine.js";

// Reuse the thread matcher's original UTF-16 offsets, not its display limit.
const ALL_MATCHES = Number.POSITIVE_INFINITY;

export interface SearchableItem {
  readonly id: string;
  readonly text: string;
}

export interface SearchMatch {
  readonly itemId: string;
  /** Character offset of the match within the item's text. */
  readonly index: number;
}

export interface SearchSnippetPart {
  readonly text: string;
  readonly isMatch: boolean;
}

/**
 * Finds every case-insensitive occurrence of `query` across `items`, in
 * item order and then left-to-right within each item's text. An empty or
 * whitespace-only query yields zero matches (callers should treat "no
 * matches" for a blank query as "clear the find state", not an error).
 */
export function findMatches(
  items: readonly SearchableItem[],
  query: string,
): readonly SearchMatch[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const matches: SearchMatch[] = [];
  for (const item of items) {
    for (const [index] of findMatchPositions(item.text, trimmed, ALL_MATCHES)) {
      matches.push({ itemId: item.id, index });
    }
  }
  return matches;
}

export type StepDirection = "next" | "previous";

/**
 * Resolves the next/previous active match index for the find toolbar's
 * counter ("3 / 7"), wrapping at both ends. Returns null when there are no
 * matches. `currentIndex` may be null (nothing active yet, e.g. the query
 * just became non-empty) — stepping from null always lands on index 0
 * regardless of direction, matching the natural "first search" experience.
 */
export function stepMatchIndex(
  matchCount: number,
  currentIndex: number | null,
  direction: StepDirection,
): number | null {
  if (matchCount <= 0) {
    return null;
  }
  if (currentIndex === null) {
    return 0;
  }
  const delta = direction === "next" ? 1 : -1;
  return (currentIndex + delta + matchCount) % matchCount;
}

/**
 * Splits `text` into alternating matched/unmatched parts for safe
 * highlighting. Returns plain-text parts only (no HTML), so callers must
 * render each part through their own text-node/escaping path rather than
 * concatenating into innerHTML — this function never produces markup and
 * therefore cannot itself be an XSS vector.
 */
export function splitTextForHighlight(
  text: string,
  query: string,
): readonly SearchSnippetPart[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return text.length > 0 ? [{ text, isMatch: false }] : [];
  }
  const parts: SearchSnippetPart[] = [];
  let cursor = 0;
  for (const [start, end] of findMatchPositions(text, trimmed, ALL_MATCHES)) {
    if (start > cursor) {
      parts.push({ text: text.slice(cursor, start), isMatch: false });
    }
    parts.push({ text: text.slice(start, end), isMatch: true });
    cursor = end;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), isMatch: false });
  }
  return parts;
}
