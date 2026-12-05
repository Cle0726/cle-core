// Pure projection and transition logic for the side-by-side answer-compare
// view (K8-3-FRONTEND-DESIGN.md §4 PR-4, §5.3 scenario 9 `mw-side-by-side`).
//
// Zero DOM, zero gateway access, zero third-party brand names. The Lit
// component in `components/compare/metre-compare.ts` renders this model and
// dispatches the resulting `CompareResolution` as a `CustomEvent`; it holds
// no decision logic of its own so every branch here is unit-testable without
// a DOM environment.

export type CompareSideId = "a" | "b";

export type CompareSideStatus = "streaming" | "complete" | "error";

export interface CompareSideState {
  readonly id: CompareSideId;
  readonly label: string;
  readonly status: CompareSideStatus;
  readonly text: string;
  readonly errorMessage?: string;
}

export type CompareResolution =
  | { readonly kind: "keep"; readonly sideId: CompareSideId }
  | { readonly kind: "discard-both" };

export interface CompareModel {
  readonly sides: readonly [CompareSideState, CompareSideState];
  readonly resolution: CompareResolution | null;
}

/** A side is terminal once it has either finished streaming or failed; either way nothing more will arrive for it. */
export function isSideTerminal(side: CompareSideState): boolean {
  return side.status === "complete" || side.status === "error";
}

export function bothSidesTerminal(model: CompareModel): boolean {
  return model.sides.every(isSideTerminal);
}

export function isResolved(model: CompareModel): boolean {
  return model.resolution !== null;
}

/** The action bar (both buttons) is enabled only once both sides are terminal and no choice has been made yet. */
export function canResolve(model: CompareModel): boolean {
  return bothSidesTerminal(model) && !isResolved(model);
}

export function getSide(model: CompareModel, sideId: CompareSideId): CompareSideState {
  const side = model.sides.find((candidate) => candidate.id === sideId);
  if (!side) {
    throw new Error(`compare-state: unknown side id "${sideId}"`);
  }
  return side;
}

/** "留下这一边" is only offered for a side that actually completed — you cannot keep a side that errored. */
export function canKeepSide(model: CompareModel, sideId: CompareSideId): boolean {
  if (!canResolve(model)) {
    return false;
  }
  return getSide(model, sideId).status === "complete";
}

/** "都不留" stays available once both sides are terminal, even if both errored. */
export function canDiscardBoth(model: CompareModel): boolean {
  return canResolve(model);
}

export function resolveKeepSide(model: CompareModel, sideId: CompareSideId): CompareModel {
  if (!canKeepSide(model, sideId)) {
    return model;
  }
  return { ...model, resolution: { kind: "keep", sideId } };
}

export function resolveDiscardBoth(model: CompareModel): CompareModel {
  if (!canDiscardBoth(model)) {
    return model;
  }
  return { ...model, resolution: { kind: "discard-both" } };
}

/** Roving-tabindex order for the three action-bar controls, keyboard-navigable once the bar is enabled. */
export type CompareFocusTarget = CompareSideId | "discard-both";

const FOCUS_ORDER: readonly CompareFocusTarget[] = ["a", "b", "discard-both"];

export function focusOrder(): readonly CompareFocusTarget[] {
  return FOCUS_ORDER;
}

/** Wraps around in either direction so Left/Right (or Home-less Tab-like) arrow navigation never dead-ends. */
export function nextFocusTarget(current: CompareFocusTarget, direction: 1 | -1): CompareFocusTarget {
  const currentIndex = FOCUS_ORDER.indexOf(current);
  if (currentIndex === -1) {
    return FOCUS_ORDER[0] as CompareFocusTarget;
  }
  const nextIndex = (currentIndex + direction + FOCUS_ORDER.length) % FOCUS_ORDER.length;
  return FOCUS_ORDER[nextIndex] as CompareFocusTarget;
}
