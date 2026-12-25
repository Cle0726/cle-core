/**
 * K6 ask-user card placement: native port of `position()` from the legacy
 * laolao-ask-user.js. `.laolao-ask` is `position: fixed` with no offsets in
 * ask-user.css, so without this the card falls back to its static position
 * below the chat pane, off screen, once the injection is gone.
 *
 * Same rules as the injection: as wide as the composer (max 720, inside a 12px
 * viewport margin), 10px above it, flipped below only when the card does not
 * fit above and there is more room below; hidden when no composer is found.
 */

export type AskCardViewport = { left: number; top: number; width: number; height: number };

type AnchorRect = Pick<DOMRectReadOnly, "left" | "top" | "bottom" | "width">;

const MARGIN = 12;
const GAP = 10;
const MAX_WIDTH = 720;
const FALLBACK_WIDTH = 560;

export function readAskCardViewport(win: Window = window): AskCardViewport {
  const view = win.visualViewport;
  return {
    left: view?.offsetLeft || 0,
    top: view?.offsetTop || 0,
    width: view?.width || win.innerWidth,
    height: view?.height || win.innerHeight,
  };
}

/** The composer the card floats above: the pane's own first, then the page's. */
export function findAskCardAnchor(from: Element): Element | null {
  const scopes: ParentNode[] = [];
  const pane = from.closest("openclaw-chat-pane");
  if (pane) {
    scopes.push(pane);
  }
  scopes.push(from.ownerDocument);
  for (const scope of scopes) {
    const anchor =
      scope.querySelector(".agent-chat__input") ??
      scope.querySelector(".agent-chat__composer-shell");
    if (anchor) {
      return anchor;
    }
  }
  return null;
}

export function placeAskCard(
  card: HTMLElement,
  anchor: AnchorRect | null,
  viewport: AskCardViewport,
): void {
  if (!anchor) {
    card.style.visibility = "hidden";
    return;
  }
  const { left, top, width: viewWidth, height: viewHeight } = viewport;
  // A transformed chat pane is the fixed element's containing block. The
  // legacy body-level card used viewport coordinates; convert those into the
  // pane's padding-box coordinates without disturbing the card animation.
  const containingBlock = card.offsetParent;
  const containingRect = containingBlock?.getBoundingClientRect();
  const originX =
    containingRect && containingBlock
      ? containingRect.left + containingBlock.clientLeft - containingBlock.scrollLeft
      : 0;
  const originY =
    containingRect && containingBlock
      ? containingRect.top + containingBlock.clientTop - containingBlock.scrollTop
      : 0;
  const width = Math.max(
    0,
    Math.min(anchor.width || FALLBACK_WIDTH, MAX_WIDTH, viewWidth - MARGIN * 2),
  );
  const x = Math.max(left + MARGIN, Math.min(anchor.left, left + viewWidth - width - MARGIN));
  const above = Math.max(0, anchor.top - top - GAP - MARGIN);
  const below = Math.max(0, top + viewHeight - anchor.bottom - GAP - MARGIN);
  card.style.visibility = "hidden";
  card.style.left = `${Math.round(x - originX)}px`;
  card.style.width = `${Math.round(width)}px`;
  card.style.bottom = "auto";
  card.style.top = `${top + MARGIN - originY}px`;
  card.style.maxHeight = `${Math.max(0, viewHeight - MARGIN * 2)}px`;
  const desired = Math.min(card.scrollHeight, viewHeight - MARGIN * 2);
  const down = desired > above && below > above;
  const available = Math.max(0, down ? below : above);
  card.dataset.side = down ? "down" : "up";
  card.style.maxHeight = `${Math.floor(available)}px`;
  const height = Math.min(card.getBoundingClientRect().height, available);
  const y = down ? anchor.bottom + GAP : anchor.top - GAP - height;
  card.style.top = `${Math.round(
    Math.max(top + MARGIN, Math.min(y, top + viewHeight - height - MARGIN)) - originY,
  )}px`;
  card.style.visibility = width > 0 && available > 0 ? "" : "hidden";
}
