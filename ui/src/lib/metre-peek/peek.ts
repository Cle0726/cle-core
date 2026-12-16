/**
 * Pure geometry/formatting/label logic for the Metre sidebar session-row
 * hover preview card, migrated from the legacy laolao-metre-peek.js
 * injection: its `clip()` text-trim helper, `stamp()` timestamp coercion,
 * `modelName()` vendor-prefix stripper, the `STATE` run/wait/error label
 * map, and the `place()` viewport-clamped positioning math.
 *
 * Zero DOM, zero globals, zero timers: no `document`/`window` access, no
 * card creation/removal, no pointer/focus/scroll event wiring, no
 * `aria-describedby` management, and no hover-delay timer. The row
 * selectors, `info()`'s DOM/session-map lookups, `build()`'s element
 * creation, `show()`/`hide()`/`arm()`, the list-redraw `mark()`/`relocate()`/
 * `follow()` dance, and all event listeners stay in the injection -- see
 * this module's index.ts barrel for the legacy global name -> new API
 * mapping used in the migration report.
 */

import { sliceUtf16Safe } from "@openclaw/normalization-core/utf16-slice";

const DEFAULT_CLIP_MAX = 160;

/** Collapses whitespace and truncates to `max` UTF-16 units (default 160, matching the legacy `MAX`) with an ellipsis. `null`/`undefined` input becomes `""`. */
export function clip(value: unknown, max: number = DEFAULT_CLIP_MAX): string {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? sliceUtf16Safe(text, 0, max - 1) + "…" : text;
}

/** Coerces a numeric timestamp or a date-parseable value (string/Date) to epoch ms, or `0` for anything invalid/missing. */
export function stamp(value: unknown): number {
  if (typeof value === "number") {
    return value || 0;
  }
  const parsed = new Date(value as string | number | Date).getTime();
  return parsed || 0;
}

/** Strips a `"vendor/"` prefix off a model id for display, e.g. `"anthropic/claude-opus"` -> `"claude-opus"`. Returns the trimmed input unchanged when it has no `/`. */
export function modelName(model: unknown): string {
  const text = String(model ?? "").trim();
  const lastSlash = text.lastIndexOf("/");
  return lastSlash === -1 ? text : text.slice(lastSlash + 1);
}

/** The three run/wait/error states a peeked session can be classified into. */
export type PeekStateKey = "running" | "waiting" | "error";

const STATE_LABELS: Record<PeekStateKey, string> = {
  running: "在跑",
  waiting: "等你",
  error: "出错",
};

/** The Chinese label for a session state key, or `""` for an unknown/missing key (matching the legacy `STATE[key] || ''` lookup). */
export function peekState(key: string | null | undefined): string {
  return (key && STATE_LABELS[key as PeekStateKey]) || "";
}

/** The inputs {@link computePlacement} needs to clamp the preview card inside the viewport, next to the sidebar. */
export interface ComputePlacementInput {
  /** The card's own rendered width (`box.offsetWidth` in the injection). */
  boxWidth: number;
  /** The card's own rendered height (`box.offsetHeight` in the injection). */
  boxHeight: number;
  /** The hovered row's `top`, read off its `getBoundingClientRect()`. */
  rowTop: number;
  /** The sidebar's own `right` edge, read off `aside.sidebar`'s rect (falls back to the row's own `right` in the injection when the row isn't inside a `.sidebar`). */
  sideRight: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Minimum gap kept from any viewport edge; defaults to `8`, matching the legacy `GAP`. */
  gap?: number;
}

/** Where the preview card should be placed: to the right of the sidebar, top-aligned with the hovered row, clamped so it never runs off any edge of the viewport. Rounds both coordinates, matching the legacy `Math.round()` calls made right before writing `style.left`/`style.top`. */
export function computePlacement(input: ComputePlacementInput): { left: number; top: number } {
  const gap = input.gap ?? 8;
  let left = input.sideRight + gap;
  if (left + input.boxWidth > input.viewportWidth - gap) {
    left = Math.max(gap, input.viewportWidth - input.boxWidth - gap);
  }
  const top = Math.max(gap, Math.min(input.rowTop, input.viewportHeight - input.boxHeight - gap));
  return { left: Math.round(left), top: Math.round(top) };
}
