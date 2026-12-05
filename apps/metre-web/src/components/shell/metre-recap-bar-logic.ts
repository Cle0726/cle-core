/**
 * Pure, Lit-free helpers for the month-recap bar shell component
 * (`apps/metre-web/src/components/shell/metre-recap-bar.ts`): the
 * always-52px-tall collapsed/expanded month-recap strip migrated from the
 * legacy `laolao-recap.css` / `laolao-recap.js` Metre-mode styling.
 *
 * The recap text and month are supplied pre-computed by the caller -- the
 * `sessions.list` / `pinkie.recap.month` data-fetching and the "should it
 * show this week" time-window check stay with whichever later PR wires the
 * real data in; this module only covers what's directly testable without a
 * DOM or a gateway connection.
 */

export interface RecapBarModel {
  /** "YYYY-MM" of the month being recapped. */
  readonly month: string;
  readonly lines: readonly string[];
  /** True when there wasn't enough activity for more than a one-line summary. */
  readonly short: boolean;
}

/** Formats a "YYYY-MM" month as the short Chinese label used in the bar's title (e.g. "2026-11" -> "11月"). */
export function monthLabel(month: string): string {
  const n = Number(month.slice(5));
  return Number.isFinite(n) && n > 0 ? `${n}月` : month;
}

/** Whether the bar has more than one line to show, i.e. whether the expand/collapse toggle should render at all. */
export function hasMultipleLines(model: Pick<RecapBarModel, "lines">): boolean {
  return model.lines.length > 1;
}

/** The bar's fixed collapsed height in CSS pixels; the expanded body overlays on top instead of growing this. */
export const RECAP_BAR_HEIGHT_PX = 52;

/** The bar must overlap the stage below it by exactly this many pixels: none, collapsed or expanded. */
export const RECAP_BAR_STAGE_OVERLAP_PX = 0;
