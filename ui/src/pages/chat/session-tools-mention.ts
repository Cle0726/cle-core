// Pure Pinkie @-mention query parsing and fuzzy ranking (K6-26,
// laolao-session-tools.js "C2 @ mentions"). Ported 1:1 from the injection's
// mentionQuery() and fuzzy(). No DOM: the caller supplies the textarea's
// value and caret position and renders the dropdown itself.

export interface MentionQuery {
  query: string;
  start: number;
}

const MENTION_PATTERN = /(^|[\s(（])@([^\s@]{0,40})$/u;

/**
 * Looks for an "@query" immediately before the caret in `value` (up to
 * `caretPosition`, defaulting to the end of the string). Returns the query
 * text and the index of the "@" character, or null when there is none.
 */
export function parseMentionQuery(value: string, caretPosition?: number): MentionQuery | null {
  const caret = caretPosition ?? value.length;
  const before = value.slice(0, caret);
  const match = MENTION_PATTERN.exec(before);
  if (!match) {
    return null;
  }
  const query = match[2] ?? "";
  return { query, start: before.length - query.length - 1 };
}

/**
 * Fuzzy-ranks `text` against `query`: an empty query matches everything (1);
 * a direct substring match scores higher the earlier it appears (up to just
 * under 3); a non-contiguous subsequence match scores 1; no match scores 0.
 */
export function mentionFuzzyScore(text: string, query: string): number {
  if (!query) {
    return 1;
  }
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  if (hay.includes(needle)) {
    return 3 - hay.indexOf(needle) / (hay.length + 1);
  }
  let at = 0;
  for (const ch of needle) {
    at = hay.indexOf(ch, at);
    if (at < 0) {
      return 0;
    }
    at++;
  }
  return 1;
}
