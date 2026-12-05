// Pure in-page find engine: case-insensitive substring matching with
// cyclic next/previous navigation and XSS-safe snippet splitting.
// No DOM, no gateway access, no third-party brand names.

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
  const needle = trimmed.toLowerCase();
  const matches: SearchMatch[] = [];
  for (const item of items) {
    const haystack = item.text.toLowerCase();
    let fromIndex = 0;
    for (;;) {
      const index = haystack.indexOf(needle, fromIndex);
      if (index === -1) {
        break;
      }
      matches.push({ itemId: item.id, index });
      fromIndex = index + needle.length;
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
  const needle = trimmed.toLowerCase();
  const haystack = text.toLowerCase();
  const parts: SearchSnippetPart[] = [];
  let cursor = 0;
  for (;;) {
    const index = haystack.indexOf(needle, cursor);
    if (index === -1) {
      break;
    }
    if (index > cursor) {
      parts.push({ text: text.slice(cursor, index), isMatch: false });
    }
    parts.push({ text: text.slice(index, index + needle.length), isMatch: true });
    cursor = index + needle.length;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), isMatch: false });
  }
  return parts;
}
