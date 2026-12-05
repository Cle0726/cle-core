/**
 * K6-17 token-format: pure number formatting rules migrated verbatim from
 * super-pinkie `ui/injections/laolao-token-format.js` (27 lines).
 *
 * The injection deliberately differs from `format.ts: formatTokens`: missing
 * values stay `null` (never displayed as "0"), and a trailing `.0` is trimmed
 * (`1M`, not `1.0M`). Existing native callers of `formatTokens` and
 * `formatCompactTokenCount` are left untouched; this module preserves the
 * injection semantics for the shared `window.Pinkie.tokenFormat` reading
 * bridge until the visual cutover.
 *
 * No DOM reads/writes, no CSS, no window globals defined here.
 */

function trimZero(value: string): string {
  return value.replace(/\.0$/, "");
}

/** Exact injection `tokens()` semantics. */
export function tokenFormatTokens(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return null;
  }
  if (numeric >= 1e6) {
    return `${trimZero((numeric / 1e6).toFixed(1))}M`;
  }
  if (numeric >= 1e3) {
    return `${trimZero((numeric / 1e3).toFixed(1))}k`;
  }
  return String(Math.round(numeric));
}

/** Exact injection `percent()` semantics. */
export function tokenFormatPercent(value: number | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return `${Math.round(numeric * 100)}%`;
}

export const TOKEN_FORMAT = Object.freeze({
  tokens: tokenFormatTokens,
  percent: tokenFormatPercent,
});
