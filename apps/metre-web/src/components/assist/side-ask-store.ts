// Side-ask (旁问) result-card state machine (K8-3-FRONTEND-DESIGN.md §3.4
// row 6 「旁问结果」). A side-ask lets the user fire a question "on the side"
// without interrupting the main thread; the result surfaces as a card that
// tracks its own pending/answered/failed lifecycle independently of the
// primary conversation state. Pure: no DOM, no timers, no network --
// callers drive the transitions from their own request lifecycle.

export interface SideAskIdleState {
  readonly status: "idle";
}

export interface SideAskPendingState {
  readonly status: "pending";
  readonly question: string;
}

export interface SideAskAnsweredState {
  readonly status: "answered";
  readonly question: string;
  readonly answer: string;
}

export interface SideAskFailedState {
  readonly status: "failed";
  readonly question: string;
  readonly errorMessage: string;
}

export type SideAskState =
  | SideAskIdleState
  | SideAskPendingState
  | SideAskAnsweredState
  | SideAskFailedState;

export const IDLE_SIDE_ASK_STATE: SideAskIdleState = Object.freeze({ status: "idle" });

/** Starts a new side-ask. Allowed from any state -- a fresh question always replaces whatever card was showing, matching the "ask another" affordance on an answered/failed card. */
export function submitSideAsk(question: string): SideAskPendingState {
  return { status: "pending", question };
}

/**
 * Resolves a pending side-ask with its answer. Ignored (returns the input
 * state unchanged) if the state is not pending for that exact question --
 * guards against a stale/late response landing after the user already
 * started a new side-ask or dismissed the card.
 */
export function resolveSideAsk(state: SideAskState, question: string, answer: string): SideAskState {
  if (state.status !== "pending" || state.question !== question) {
    return state;
  }
  return { status: "answered", question, answer };
}

/**
 * Fails a pending side-ask with an error message. Same staleness guard as
 * `resolveSideAsk`: a late failure for a question that is no longer the
 * pending one is ignored.
 */
export function failSideAsk(state: SideAskState, question: string, errorMessage: string): SideAskState {
  if (state.status !== "pending" || state.question !== question) {
    return state;
  }
  return { status: "failed", question, errorMessage };
}

/** Dismisses the card, returning to idle. A no-op (same reference) if already idle. */
export function dismissSideAsk(state: SideAskState): SideAskState {
  return state.status === "idle" ? state : IDLE_SIDE_ASK_STATE;
}

export function isSideAskPending(state: SideAskState): boolean {
  return state.status === "pending";
}

/** Whether a result card (answered or failed) should currently be shown. */
export function hasSideAskResult(state: SideAskState): boolean {
  return state.status === "answered" || state.status === "failed";
}
