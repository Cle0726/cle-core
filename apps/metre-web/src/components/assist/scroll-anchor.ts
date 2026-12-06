// Scroll-anchor decision logic for the conversation assist layer
// (K8-3-FRONTEND-DESIGN.md §3.3 「滚动锚点」).
//
// Pure: every function takes a geometry snapshot and returns a decision or
// a scrollTop delta. No DOM access, no globals -- a thin Lit host (see
// metre-scroll-anchor-view.ts) reads real scrollTop/offsetTop values and
// applies what these functions decide. This keeps the <=1px drift
// guarantee testable under Node without a browser.

/** Distance-from-bottom threshold below which the timeline is "at the bottom". */
export const BOTTOM_STICK_TOLERANCE_PX = 48;

export function isNearBottom(distanceFromBottomPx: number, tolerancePx = BOTTOM_STICK_TOLERANCE_PX): boolean {
  return distanceFromBottomPx <= tolerancePx;
}

export type StickDecision = "stick" | "lock";

/**
 * Decides whether the timeline should keep following new content ("stick",
 * auto-scrolls to bottom) or hold the user's reading position ("lock",
 * shows the "back to bottom" pill). Matches §3.3: within 48px of the
 * bottom always (re)engages stick; outside that band the timeline stays
 * locked so new content never yanks the user's place. The decision depends
 * only on the current distance -- callers needing hysteresis against their
 * own previous state compose this with their own tolerance checks.
 */
export function decideBottomStick(distanceFromBottomPx: number): StickDecision {
  return isNearBottom(distanceFromBottomPx) ? "stick" : "lock";
}

export interface HistoryPrependCompensationInput {
  /** offsetTop of the chosen anchor message before older history was prepended. */
  readonly anchorOffsetTopBefore: number;
  /** offsetTop of the same anchor message after the prepend. */
  readonly anchorOffsetTopAfter: number;
  readonly scrollTopBefore: number;
}

/**
 * After older history is prepended above the viewport, every element below
 * the insertion point shifts down by however much content was added. This
 * returns the scrollTop that keeps the anchor message visually fixed in
 * place (the "stay where you were reading" contract for history paging).
 */
export function computeHistoryPrependScrollTop(input: HistoryPrependCompensationInput): number {
  const delta = input.anchorOffsetTopAfter - input.anchorOffsetTopBefore;
  return input.scrollTopBefore + delta;
}

export interface BlockAnchorCorrectionInput {
  /** offsetTop of the visible anchor block (by data-block-id) before a partial re-render. */
  readonly blockOffsetTopBefore: number;
  /** offsetTop of the same block after the re-render. */
  readonly blockOffsetTopAfter: number;
  readonly scrollTopBefore: number;
}

/**
 * After a partial re-render of one block (e.g. a streaming turn-item
 * updating in place), corrects scrollTop so the visible anchor block's
 * on-screen position does not shift -- the <1px drift target in §3.3.
 */
export function computeBlockAnchorScrollTop(input: BlockAnchorCorrectionInput): number {
  const delta = input.blockOffsetTopAfter - input.blockOffsetTopBefore;
  return input.scrollTopBefore + delta;
}

export interface ScrollAnchorSnapshot {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** Distance between the viewport bottom and the content bottom, in px. */
export function distanceFromBottom(snapshot: ScrollAnchorSnapshot): number {
  return Math.max(0, snapshot.scrollHeight - snapshot.scrollTop - snapshot.clientHeight);
}

/** scrollTop value that places the viewport exactly at the bottom of the content. */
export function bottomScrollTop(snapshot: ScrollAnchorSnapshot): number {
  return Math.max(0, snapshot.scrollHeight - snapshot.clientHeight);
}
