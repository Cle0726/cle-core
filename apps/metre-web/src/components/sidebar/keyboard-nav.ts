// Pure index math for sidebar session keyboard navigation:
// Ctrl/Cmd+1..9 jump-to-nth-visible-row, Ctrl+Tab / Ctrl+Shift+Tab step.
// No DOM, no gateway access, no third-party brand names.

/**
 * Resolves `Ctrl/Cmd+1..9` to a session key by index into the list of
 * currently visible (non-hidden) session keys, in on-screen order.
 * Digit is 1-based per the keyboard contract; returns null when the digit
 * is out of range (fewer visible sessions than requested, or digit outside
 * 1..9).
 */
export function nthVisibleSessionKey(
  visibleSessionKeys: readonly string[],
  digit: number,
): string | null {
  if (!Number.isInteger(digit) || digit < 1 || digit > 9) {
    return null;
  }
  const index = digit - 1;
  return visibleSessionKeys[index] ?? null;
}

export type StepDirection = "next" | "previous";

/**
 * Resolves `Ctrl+Tab` (next) / `Ctrl+Shift+Tab` (previous) to the
 * neighboring session key, wrapping around both ends of the visible list.
 * Returns null only when the visible list is empty. When `currentKey` is
 * not found in the list (e.g. stale selection after a filter changed), the
 * first element is returned so navigation recovers gracefully rather than
 * being stuck.
 */
export function stepSessionKey(
  visibleSessionKeys: readonly string[],
  currentKey: string | null,
  direction: StepDirection,
): string | null {
  if (visibleSessionKeys.length === 0) {
    return null;
  }
  const currentIndex = currentKey === null ? -1 : visibleSessionKeys.indexOf(currentKey);
  if (currentIndex === -1) {
    return visibleSessionKeys[0] ?? null;
  }
  const delta = direction === "next" ? 1 : -1;
  const nextIndex =
    (currentIndex + delta + visibleSessionKeys.length) % visibleSessionKeys.length;
  return visibleSessionKeys[nextIndex] ?? null;
}
