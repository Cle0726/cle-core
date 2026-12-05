/**
 * K6 token-format: pure number-display helpers migrated from super-pinkie
 * `laolao-token-format` (12-01 00:52 协调者派活第 4 条, 27 lines).
 *
 * Shared by every mode's usage display so token counts and percentages are
 * never formatted ad hoc. Pure functions, no DOM reads/writes, no gateway
 * requests, no module-load side effects.
 *
 * `null` / `undefined` mean "no data" and must stay distinct from the valid
 * value `0` — they are never displayed as `0`.
 */

/**
 * Strips a trailing `.0` so an integral value like `"3.0"` renders as `"3"`.
 * Exported for unit testing in isolation.
 */
export function trimTrailingZero(s: string): string {
  return s.replace(/\.0$/, "");
}

/**
 * Formats a token count for display.
 *
 * - `null` / `undefined` → `null` (no data, not zero)
 * - Non-finite or negative values → `null`
 * - `< 1000` → rounded integer, as a string
 * - `>= 1000` → `k` suffix, one decimal max, no trailing `.0`
 * - `>= 1e6` → `M` suffix, one decimal max, no trailing `.0`
 */
export function tokens(n: number | null | undefined): string | null {
  if (n === null || n === undefined) {
    return null;
  }
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) {
    return null;
  }
  if (v >= 1e6) {
    return trimTrailingZero((v / 1e6).toFixed(1)) + "M";
  }
  if (v >= 1e3) {
    return trimTrailingZero((v / 1e3).toFixed(1)) + "k";
  }
  return String(Math.round(v));
}

/**
 * Formats a ratio (e.g. `0.42`) as a rounded whole-number percentage string
 * (e.g. `"42%"`).
 *
 * - `null` / `undefined` → `null` (no data, not zero)
 * - Non-finite values → `null`
 */
export function percent(ratio: number | null | undefined): string | null {
  if (ratio === null || ratio === undefined) {
    return null;
  }
  const v = Number(ratio);
  if (!Number.isFinite(v)) {
    return null;
  }
  return Math.round(v * 100) + "%";
}
