/**
 * K6-15 selection-actions: pure filtering and viewport placement rules
 * migrated from super-pinkie `ui/injections/laolao-selection-actions.js`
 * (136 lines).
 *
 * The injection maintains a registry of actions contributed by other modules
 * (`window.__pinkieSelectionActions.register(id, action)`, read by
 * laolao-companion / learning-stage / study-desk-vocab) and positions a
 * viewport-anchored toolbar near the focused line of a text selection.
 * Only the pure parts live here; the DOM toolbar and event wiring stay with
 * the injection until the visual cutover. Cross-module consumers can read the
 * registry contract through `window.Pinkie.enginesSync.selectionActions`.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

/** Matches the injection's 8px gap around the visible viewport. */
export const SELECTION_GAP = 8;
const MAX_SELECTION_CHARS = 1_000_000;

export type ViewportRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type SelectionRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type SelectionAnchor = { left: number; top: number; bottom: number };

export type SelectionActionsContext = {
  text: string;
  library: unknown | null;
  desk: boolean;
  assistant?: unknown | null;
};

export type ActionRegistration = {
  id: string;
  order: number;
  when: (context: SelectionActionsContext) => boolean;
  create: () => HTMLElement | null;
  run: (selected: SelectionActionsContext) => void;
};

/** Text gate from the injection's `candidate()`. */
export function isSelectionTextAllowed(text: string): boolean {
  return text.trim().length > 0 && text.length <= MAX_SELECTION_CHARS;
}

/** A client rect counts as visible only when it has area and lies inside both boxes. */
export function isSelectionWithinBounds(
  rect: SelectionRect,
  viewport: ViewportRect,
  thread: ViewportRect,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > Math.max(viewport.top, thread.top) &&
    rect.top < Math.min(viewport.top + viewport.height, thread.top + thread.height) &&
    rect.right > Math.max(viewport.left, thread.left) &&
    rect.left < Math.min(viewport.left + viewport.width, thread.left + thread.width)
  );
}

/**
 * Chooses the anchor line for positioning: the right-click point if it is
 * inside the current selection, otherwise the first (backward) or last
 * (forward) visible line.
 */
export function resolveSelectionAnchor(
  rects: readonly SelectionRect[],
  forward: boolean,
  point: { x: number; y: number; text: string } | null,
  text: string,
): SelectionAnchor | null {
  if (rects.length === 0) {
    return null;
  }
  const nearPoint =
    point !== null &&
    point.text === text &&
    rects.some(
      (rect) =>
        point.x >= rect.left - SELECTION_GAP &&
        point.x <= rect.right + SELECTION_GAP &&
        point.y >= rect.top - SELECTION_GAP &&
        point.y <= rect.bottom + SELECTION_GAP,
    );
  if (nearPoint && point) {
    return { left: point.x, top: point.y, bottom: point.y };
  }
  const rect = forward ? rects[rects.length - 1] : rects[0];
  return {
    left: rect.left,
    top: Math.min(...rects.map((item) => item.top)),
    bottom: Math.max(...rects.map((item) => item.bottom)),
  };
}

/**
 * Clamps the toolbar position into the viewport with the injection's gap,
 * flipping below the anchor when there is no room above.
 */
export function clampSelectionPosition(
  anchor: SelectionAnchor,
  viewport: ViewportRect,
  size: { width: number; height: number },
  gap = SELECTION_GAP,
): { left: number; top: number } {
  const left = Math.max(
    viewport.left + gap,
    Math.min(viewport.left + viewport.width - size.width - gap, anchor.left),
  );
  let top = anchor.top - size.height - gap;
  if (top < viewport.top + gap) {
    top = anchor.bottom + gap;
  }
  top = Math.max(
    viewport.top + gap,
    Math.min(viewport.top + viewport.height - size.height - gap, top),
  );
  return { left: Math.round(left), top: Math.round(top) };
}

/** Keeps only actions whose `when` predicate passes, in registration order. */
export function orderActions(
  actions: readonly ActionRegistration[],
  context: SelectionActionsContext,
): ActionRegistration[] {
  return actions.filter((action) => action.when(context)).toSorted((a, b) => a.order - b.order);
}
