// Pure state machine: pinned/bookmarked messages for the active session.
// No DOM, no gateway access, no third-party brand names.

export interface PinTarget {
  readonly turnId: string;
  readonly sequence: number;
}

export interface PinnedItem extends PinTarget {
  readonly pinnedAt: number;
  readonly preview: string;
}

export type PinSortOrder = "sequence" | "recency";

export interface PinBarState {
  readonly items: readonly PinnedItem[];
}

export const EMPTY_PIN_BAR_STATE: PinBarState = Object.freeze({ items: Object.freeze([]) });

/**
 * Bookmarks are a convenience, not an archive -- cap growth rather than let
 * a long session accumulate pins without bound.
 */
export const MAX_PINNED_ITEMS = 50;

function isSameTarget(a: PinTarget, b: PinTarget): boolean {
  return a.turnId === b.turnId && a.sequence === b.sequence;
}

export function isPinned(state: PinBarState, target: PinTarget): boolean {
  return state.items.some((item) => isSameTarget(item, target));
}

/**
 * Pins a turn by `sequence`/`turnId`. A no-op if already pinned (idempotent).
 * Pinning beyond `MAX_PINNED_ITEMS` evicts the oldest pin by `pinnedAt`
 * (FIFO), so the newly pinned item is always retained.
 */
export function pinItem(
  state: PinBarState,
  target: PinTarget,
  preview: string,
  pinnedAt: number,
): PinBarState {
  if (isPinned(state, target)) {
    return state;
  }
  // Only existing pins are eviction candidates, even if the clock went backwards.
  const retained = state.items.length < MAX_PINNED_ITEMS
    ? state.items
    : state.items.toSorted((a, b) => a.pinnedAt - b.pinnedAt).slice(state.items.length - MAX_PINNED_ITEMS + 1);
  return { items: [...retained, { ...target, preview, pinnedAt }] };
}

/** Unpins a turn. A no-op (same reference) if it was not pinned. */
export function unpinItem(state: PinBarState, target: PinTarget): PinBarState {
  const next = state.items.filter((item) => !isSameTarget(item, target));
  if (next.length === state.items.length) {
    return state;
  }
  return { items: next };
}

/** Pins the target if absent, unpins it if present. */
export function togglePin(
  state: PinBarState,
  target: PinTarget,
  preview: string,
  pinnedAt: number,
): PinBarState {
  return isPinned(state, target) ? unpinItem(state, target) : pinItem(state, target, preview, pinnedAt);
}

/**
 * Returns a sorted copy (never mutates the input). "sequence" orders by the
 * message's position in the timeline (ascending, matching reading order);
 * "recency" orders most-recently-pinned first.
 */
export function sortPinnedItems(
  items: readonly PinnedItem[],
  order: PinSortOrder,
): readonly PinnedItem[] {
  if (order === "sequence") {
    return items.toSorted((a, b) => a.sequence - b.sequence);
  }
  return items.toSorted((a, b) => b.pinnedAt - a.pinnedAt);
}

/**
 * Finds the index of a pinned target within an already-rendered timeline
 * (anything carrying `sequence`), for scroll-to-jump. Returns -1 when the
 * target has scrolled out of the retained window (e.g. pruned by history)
 * so the caller can show a "消息已不在当前窗口" fallback instead of silently
 * jumping nowhere.
 */
export function findJumpIndex(
  timeline: readonly { readonly sequence: number }[],
  target: PinTarget,
): number {
  return timeline.findIndex((item) => item.sequence === target.sequence);
}

/**
 * Lock-screen redaction: while the session is locked, pinned previews must
 * never leak message content (same guarantee as the lock curtain itself,
 * K8-3 §3.2). Returns a copy with every preview masked; `turnId`/`sequence`
 * identity is preserved so pin/unpin and jump-to-target keep working once
 * unlocked. Only `locked === true` triggers redaction -- any other value is
 * treated as unlocked, matching the lock gate's own strict equality check.
 */
export function redactPinBarForLock(state: PinBarState, locked: boolean): PinBarState {
  if (locked !== true) {
    return state;
  }
  if (state.items.length === 0) {
    return state;
  }
  return {
    items: state.items.map((item) => ({ ...item, preview: "••••••" })),
  };
}
