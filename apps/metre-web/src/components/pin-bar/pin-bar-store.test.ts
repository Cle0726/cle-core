// Pure unit coverage for pin-bar-store.ts.

import { describe, expect, it } from "vitest";
import {
  EMPTY_PIN_BAR_STATE,
  MAX_PINNED_ITEMS,
  findJumpIndex,
  isPinned,
  pinItem,
  redactPinBarForLock,
  sortPinnedItems,
  togglePin,
  unpinItem,
  type PinBarState,
  type PinnedItem,
  type PinTarget,
} from "./pin-bar-store.ts";

function target(turnId: string, sequence: number): PinTarget {
  return { turnId, sequence };
}

describe("pin-bar-store", () => {
  describe("EMPTY_PIN_BAR_STATE", () => {
    it("starts with no items", () => {
      expect(EMPTY_PIN_BAR_STATE.items).toEqual([]);
    });
  });

  describe("isPinned", () => {
    it("is false against an empty state", () => {
      expect(isPinned(EMPTY_PIN_BAR_STATE, target("t1", 1))).toBe(false);
    });

    it("is true once a matching turnId+sequence pair is pinned", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      expect(isPinned(state, target("t1", 1))).toBe(true);
    });

    it("does not match when only the sequence differs", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      expect(isPinned(state, target("t1", 2))).toBe(false);
    });

    it("does not match when only the turnId differs", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      expect(isPinned(state, target("t2", 1))).toBe(false);
    });
  });

  describe("pinItem", () => {
    it("adds a new pinned item carrying the given preview and pinnedAt", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      expect(state.items).toEqual([{ turnId: "t1", sequence: 1, preview: "预览", pinnedAt: 100 }]);
    });

    it("is idempotent: pinning an already-pinned target returns the same reference", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      const again = pinItem(state, target("t1", 1), "换一段预览", 200);
      expect(again).toBe(state);
    });

    it("evicts the oldest pin by pinnedAt once MAX_PINNED_ITEMS is exceeded", () => {
      let state: PinBarState = EMPTY_PIN_BAR_STATE;
      for (let i = 0; i < MAX_PINNED_ITEMS; i += 1) {
        state = pinItem(state, target(`t${i}`, i), `预览${i}`, i);
      }
      expect(state.items).toHaveLength(MAX_PINNED_ITEMS);

      state = pinItem(state, target("newest", 999), "最新置顶", 999);

      expect(state.items).toHaveLength(MAX_PINNED_ITEMS);
      expect(isPinned(state, target("t0", 0))).toBe(false);
      expect(isPinned(state, target("t1", 1))).toBe(true);
      expect(isPinned(state, target("newest", 999))).toBe(true);
    });
  });

  describe("unpinItem", () => {
    it("removes a pinned item", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      const next = unpinItem(state, target("t1", 1));
      expect(next.items).toEqual([]);
    });

    it("returns the same reference when the target was never pinned", () => {
      expect(unpinItem(EMPTY_PIN_BAR_STATE, target("t1", 1))).toBe(EMPTY_PIN_BAR_STATE);
    });

    it("only removes the matching item, leaving others untouched", () => {
      let state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览一", 100);
      state = pinItem(state, target("t2", 2), "预览二", 200);
      const next = unpinItem(state, target("t1", 1));
      expect(next.items).toEqual([{ turnId: "t2", sequence: 2, preview: "预览二", pinnedAt: 200 }]);
    });
  });

  describe("togglePin", () => {
    it("pins the target when it is absent", () => {
      const state = togglePin(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      expect(isPinned(state, target("t1", 1))).toBe(true);
    });

    it("unpins the target when it is already present", () => {
      const pinned = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "预览", 100);
      const toggled = togglePin(pinned, target("t1", 1), "预览", 100);
      expect(isPinned(toggled, target("t1", 1))).toBe(false);
    });
  });

  describe("sortPinnedItems", () => {
    const items: readonly PinnedItem[] = [
      { turnId: "a", sequence: 3, preview: "A", pinnedAt: 20 },
      { turnId: "b", sequence: 1, preview: "B", pinnedAt: 10 },
      { turnId: "c", sequence: 2, preview: "C", pinnedAt: 30 },
    ];

    it("orders by sequence ascending", () => {
      const sorted = sortPinnedItems(items, "sequence");
      expect(sorted.map((item) => item.turnId)).toEqual(["b", "c", "a"]);
    });

    it("orders by recency, most-recently-pinned first", () => {
      const sorted = sortPinnedItems(items, "recency");
      expect(sorted.map((item) => item.turnId)).toEqual(["c", "a", "b"]);
    });

    it("never mutates the input array", () => {
      const before = [...items];
      sortPinnedItems(items, "sequence");
      sortPinnedItems(items, "recency");
      expect(items).toEqual(before);
    });

    it("returns a new array even when already sorted", () => {
      const sorted = sortPinnedItems(items, "sequence");
      expect(sorted).not.toBe(items);
    });
  });

  describe("findJumpIndex", () => {
    const timeline = [{ sequence: 10 }, { sequence: 20 }, { sequence: 30 }];

    it("returns the index of the matching sequence", () => {
      expect(findJumpIndex(timeline, target("t", 20))).toBe(1);
    });

    it("returns -1 when the target has scrolled out of the retained window", () => {
      expect(findJumpIndex(timeline, target("t", 999))).toBe(-1);
    });

    it("returns -1 against an empty timeline", () => {
      expect(findJumpIndex([], target("t", 10))).toBe(-1);
    });
  });

  describe("redactPinBarForLock", () => {
    it("returns the same reference unchanged when unlocked", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "敏感内容", 100);
      expect(redactPinBarForLock(state, false)).toBe(state);
    });

    it("returns the same empty-state reference when locked but nothing is pinned", () => {
      expect(redactPinBarForLock(EMPTY_PIN_BAR_STATE, true)).toBe(EMPTY_PIN_BAR_STATE);
    });

    it("masks every preview while locked, keeping turnId/sequence/pinnedAt intact", () => {
      let state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "敏感内容一", 100);
      state = pinItem(state, target("t2", 2), "敏感内容二", 200);

      const redacted = redactPinBarForLock(state, true);

      expect(redacted.items).toEqual([
        { turnId: "t1", sequence: 1, preview: "••••••", pinnedAt: 100 },
        { turnId: "t2", sequence: 2, preview: "••••••", pinnedAt: 200 },
      ]);
    });

    it("treats any non-true value as unlocked (defensive strict equality)", () => {
      const state = pinItem(EMPTY_PIN_BAR_STATE, target("t1", 1), "敏感内容", 100);
      expect(redactPinBarForLock(state, 1 as unknown as boolean)).toBe(state);
      expect(redactPinBarForLock(state, "true" as unknown as boolean)).toBe(state);
    });
  });
});

it("retains a new pin after a clock rollback at capacity", () => {
  let state = EMPTY_PIN_BAR_STATE;
  for (let i = 0; i < MAX_PINNED_ITEMS; i += 1) {
    state = pinItem(state, target(String(i), i), "existing", i + 100);
  }
  const newest = target("new", MAX_PINNED_ITEMS);
  const updated = pinItem(state, newest, "new", 50);
  expect(isPinned(updated, newest)).toBe(true);
  expect(isPinned(updated, target("0", 0))).toBe(false);
  expect(updated.items).toHaveLength(MAX_PINNED_ITEMS);
  expect(isPinned(state, target("0", 0))).toBe(true);
});
