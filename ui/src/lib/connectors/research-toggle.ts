// Pure Pinkie research-toggle helpers (K6-14, laolao-capabilities.js composer
// deep-research-toggle piece).
//
// Ported 1:1 from the Pinkie injection's `.laolao-research-btn` click/status
// handlers: deciding the optimistic next armed state, reconciling it against
// the gateway's actual response, and detecting a session-key change so the
// caller knows when to re-sync. No DOM, no gateway calls, no window globals.

/** The optimistic state to paint immediately on click, before the request resolves. */
export function nextResearchArmedState(currentArmed: boolean): boolean {
  return !currentArmed;
}

export interface ResearchArmResponse {
  armed?: boolean;
}

/**
 * Reconciles the state to keep after a `pinkie.research.arm`/`.status` call
 * resolves: the server's reported `armed` flag wins when present, otherwise
 * falls back to what was requested (matching `!!r.armed`, which is `false`
 * for a response with no `armed` field at all).
 */
export function reconcileResearchArmedState(response: ResearchArmResponse | undefined): boolean {
  return Boolean(response?.armed);
}

/** The state to paint when an arm request rejects: revert the optimistic flip. */
export function revertResearchArmedState(requestedArmed: boolean): boolean {
  return !requestedArmed;
}

/** True when the button's remembered session key is stale and needs a re-sync. */
export function hasResearchSessionKeyChanged(
  storedKey: string | undefined,
  currentKey: string,
): boolean {
  return storedKey !== currentKey;
}
