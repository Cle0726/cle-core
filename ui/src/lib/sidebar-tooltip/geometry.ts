// Control UI module for the K6-26 sidebar tooltip helpers.
// Migrated from laolao-sidebar.js (lines 1953-1965): tooltipPosition()
// and the overflow-based "is the text already fully visible without a
// tooltip" decision inside sidebarTextFullyShown(). This module keeps
// only the pure geometry/decision logic -- no real DOM nodes, no
// document/window access. Callers measure the anchor (and any
// descendant nodes whose textContent contains the tooltip text) and
// pass the measurements in.

export interface Rect {
  left: number;
  top: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

/**
 * The clamped {left, top} position for a tooltip anchored below `rect`,
 * flipping above the anchor when there isn't room below, and clamped 8px
 * from every viewport edge. Mirrors tooltipPosition() exactly.
 */
export function tooltipPosition(
  rect: Rect,
  size: Size,
  viewport: Viewport,
): { left: number; top: number } {
  const left = Math.max(8, Math.min(rect.left, viewport.width - size.width - 8));
  const below = rect.bottom + 6;
  const fitsBelow = below + size.height <= viewport.height - 8;
  const top = Math.max(
    8,
    Math.min(fitsBelow ? below : rect.top - size.height - 6, viewport.height - size.height - 8),
  );
  return { left, top };
}

/** Per-node overflow metrics used by isTextFullyShown, mirroring what sidebarTextFullyShown reads off each candidate DOM node. */
export interface NodeOverflowMetrics {
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
  /** The node's computed overflow-y, e.g. from getComputedStyle(node).overflowY. */
  overflowY: string;
}

/**
 * Whether `text` already appears, fully untruncated, somewhere in the
 * anchor's rendered content -- so no tooltip is needed. `containingNodesText`
 * is the anchor's own normalized textContent (whitespace-collapsed,
 * trimmed); `candidateNodes` is the overflow metrics for the anchor plus
 * every descendant whose textContent includes `text` (mirrors
 * `[anchor, ...anchor.querySelectorAll('*')].filter(node => ...)`).
 *
 * A node is considered truncated (and so defeats "fully shown") when its
 * scrollWidth exceeds its clientWidth by more than 1px, OR its
 * scrollHeight exceeds its clientHeight by more than 1px while its
 * overflow-y is not 'visible' -- mirrors the `||`/`&&` precedence in the
 * original `node.scrollWidth>node.clientWidth+1||node.scrollHeight>node.clientHeight+1&&getComputedStyle(node).overflowY!=='visible'`
 * condition exactly (the overflowY check only gates the height half).
 */
export function isTextFullyShown(
  text: unknown,
  containingNodesText: unknown,
  candidateNodes: readonly NodeOverflowMetrics[],
): boolean {
  const want = String(text).trim();
  if (!want) {
    return false;
  }
  const normalized = String(containingNodesText || "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.indexOf(want) < 0) {
    return false;
  }
  const isTruncated = (node: NodeOverflowMetrics) =>
    node.scrollWidth > node.clientWidth + 1 ||
    (node.scrollHeight > node.clientHeight + 1 && node.overflowY !== "visible");
  return !candidateNodes.some(isTruncated);
}
