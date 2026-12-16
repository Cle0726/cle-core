// Pure layout math for the main/panel split (K8-3 PR-4, metre-split-layout).
// No DOM access, no gateway access, no third-party brand names.
//
// Contract (METRE-BOARD-SPEC.md / K8-3-FRONTEND-DESIGN.md §3.3):
// - room >= SPLIT_BREAKPOINT (920px): panel docks on the right at a
//   persisted width, clamped so the chat column never drops below
//   CHAT_MIN and the panel never drops below PANEL_MIN.
// - room < SPLIT_BREAKPOINT: panel becomes a floating overlay. The overlay
//   must sit below the topbar (never covering the hamburger button, #834)
//   and covers the available room.

export const SPLIT_BREAKPOINT = 920;
export const PANEL_MIN = 400;
export const CHAT_MIN = 520;
export const PANEL_MAX_ABSOLUTE = 900;
export const DEFAULT_PANEL_RATIO = 0.42;

export const PANEL_WIDTH_STORAGE_KEY = "pk.metre.board.width";

export type SplitMode = "dock" | "overlay";

export interface SplitLayout {
  readonly mode: SplitMode;
  readonly panelWidth: number;
}

/**
 * Clamps a desired panel width to the room available, honoring both the
 * panel's own minimum and the chat column's minimum. When room is too
 * narrow to satisfy both minimums simultaneously (dock mode is not meant to
 * be used below SPLIT_BREAKPOINT, but this stays defensive), PANEL_MIN wins
 * so the panel never collapses to something unusable.
 */
export function clampPanelWidth(room: number, desired: number): number {
  const maxByChat = room - CHAT_MIN;
  const upperBound = Math.min(PANEL_MAX_ABSOLUTE, Math.max(maxByChat, PANEL_MIN));
  const bounded = Math.min(Math.max(desired, PANEL_MIN), upperBound);
  return Math.round(bounded);
}

/**
 * Computes the split layout for a given room width and a previously saved
 * panel width (null when nothing was saved yet, e.g. first open).
 */
export function computeSplitLayout(room: number, savedWidth: number | null): SplitLayout {
  if (room < SPLIT_BREAKPOINT) {
    return { mode: "overlay", panelWidth: Math.max(room, PANEL_MIN) };
  }
  const desired = savedWidth ?? Math.round(room * DEFAULT_PANEL_RATIO);
  return { mode: "dock", panelWidth: clampPanelWidth(room, desired) };
}

/** Applies a horizontal drag delta (pointer movement, px) to a starting dock width. */
export function applyDragDelta(room: number, startWidth: number, deltaX: number): number {
  // The drag handle sits on the panel's left edge; dragging it left (negative
  // deltaX) grows the panel, dragging it right shrinks it.
  return clampPanelWidth(room, startWidth - deltaX);
}

/** The default dock width for a double-click "reset" on the drag handle. */
export function defaultPanelWidth(room: number): number {
  return clampPanelWidth(room, Math.round(room * DEFAULT_PANEL_RATIO));
}

/**
 * Reads the persisted panel width. Accepts a nullable Storage so callers in
 * environments without localStorage (SSR, tests) can pass null safely.
 * Malformed or missing values yield null rather than throwing.
 */
export function readSavedPanelWidth(storage: Pick<Storage, "getItem"> | null): number | null {
  if (!storage) {
    return null;
  }
  let raw: string | null;
  try {
    raw = storage.getItem(PANEL_WIDTH_STORAGE_KEY);
  } catch {
    return null;
  }
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Persists the panel width. Silently no-ops when storage is unavailable or throws (e.g. quota, private mode). */
export function writeSavedPanelWidth(storage: Storage | null, width: number): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(PANEL_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Best-effort persistence only; a failed write must never break layout.
  }
}

/**
 * Geometry guard for #834: the overlay's top inset must never be less than
 * the topbar height, so the topbar's hamburger button stays clickable
 * (never structurally covered by the overlay).
 */
export function isOverlayClearOfTopbar(topbarHeight: number, overlayInsetTop: number): boolean {
  return overlayInsetTop >= topbarHeight;
}
