// apps/metre-web/src/components/context-menu/action-menu-state.test.ts
import { describe, expect, it } from "vitest";
import {
  INITIAL_ACTION_MENU_STATE,
  buildMessageMenuItems,
  buildSessionMenuItems,
  firstEnabledIndex,
  handleActionMenuKeydown,
  jumpActionMenuIndex,
  lastEnabledIndex,
  openActionMenu,
  stepActionMenuIndex,
  type ActionMenuItem,
} from "./action-menu-state.js";

const ITEMS: readonly ActionMenuItem[] = [
  { id: "a", label: "A", disabled: false },
  { id: "b", label: "B", disabled: true },
  { id: "c", label: "C", disabled: false },
  { id: "d", label: "D", disabled: true },
  { id: "e", label: "E", disabled: false },
];

const ALL_DISABLED: readonly ActionMenuItem[] = [
  { id: "a", label: "A", disabled: true },
  { id: "b", label: "B", disabled: true },
];

describe("firstEnabledIndex / lastEnabledIndex", () => {
  it("finds the first and last enabled item, skipping disabled ones", () => {
    expect(firstEnabledIndex(ITEMS)).toBe(0);
    expect(lastEnabledIndex(ITEMS)).toBe(4);
  });

  it("returns null when every item is disabled", () => {
    expect(firstEnabledIndex(ALL_DISABLED)).toBeNull();
    expect(lastEnabledIndex(ALL_DISABLED)).toBeNull();
  });

  it("returns null for an empty list", () => {
    expect(firstEnabledIndex([])).toBeNull();
    expect(lastEnabledIndex([])).toBeNull();
  });
});

describe("stepActionMenuIndex", () => {
  it("steps forward to the next enabled item, skipping disabled ones", () => {
    expect(stepActionMenuIndex(ITEMS, 0, "next")).toBe(2);
    expect(stepActionMenuIndex(ITEMS, 2, "next")).toBe(4);
  });

  it("wraps forward past the end back to the first enabled item", () => {
    expect(stepActionMenuIndex(ITEMS, 4, "next")).toBe(0);
  });

  it("steps backward to the previous enabled item, skipping disabled ones", () => {
    expect(stepActionMenuIndex(ITEMS, 4, "previous")).toBe(2);
    expect(stepActionMenuIndex(ITEMS, 2, "previous")).toBe(0);
  });

  it("wraps backward past the start back to the last enabled item", () => {
    expect(stepActionMenuIndex(ITEMS, 0, "previous")).toBe(4);
  });

  it("starts at the first enabled item when currentIndex is null (next)", () => {
    expect(stepActionMenuIndex(ITEMS, null, "next")).toBe(0);
  });

  it("starts at the last enabled item when currentIndex is null (previous)", () => {
    expect(stepActionMenuIndex(ITEMS, null, "previous")).toBe(4);
  });

  it("returns null when every item is disabled", () => {
    expect(stepActionMenuIndex(ALL_DISABLED, null, "next")).toBeNull();
  });
});

describe("jumpActionMenuIndex", () => {
  it("home jumps to the first enabled item", () => {
    expect(jumpActionMenuIndex(ITEMS, "home")).toBe(0);
  });

  it("end jumps to the last enabled item", () => {
    expect(jumpActionMenuIndex(ITEMS, "end")).toBe(4);
  });

  it("returns null when every item is disabled", () => {
    expect(jumpActionMenuIndex(ALL_DISABLED, "home")).toBeNull();
    expect(jumpActionMenuIndex(ALL_DISABLED, "end")).toBeNull();
  });
});

describe("openActionMenu", () => {
  it("opens with the first enabled item active and no pending confirm", () => {
    expect(openActionMenu(ITEMS)).toEqual({ activeIndex: 0, pendingConfirmId: null });
  });

  it("opens with a null active index when every item is disabled", () => {
    expect(openActionMenu(ALL_DISABLED)).toEqual({ activeIndex: null, pendingConfirmId: null });
  });
});

describe("handleActionMenuKeydown: navigation", () => {
  it("ArrowDown navigates to the next enabled item and clears any pending confirm", () => {
    const state = { activeIndex: 0, pendingConfirmId: "x" };
    const outcome = handleActionMenuKeydown(ITEMS, state, { key: "ArrowDown" });
    expect(outcome).toEqual({
      type: "navigate",
      nextState: { activeIndex: 2, pendingConfirmId: null },
    });
  });

  it("ArrowUp navigates to the previous enabled item", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 4, pendingConfirmId: null }, { key: "ArrowUp" });
    expect(outcome).toEqual({
      type: "navigate",
      nextState: { activeIndex: 2, pendingConfirmId: null },
    });
  });

  it("Home jumps to the first enabled item", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 4, pendingConfirmId: null }, { key: "Home" });
    expect(outcome).toEqual({
      type: "navigate",
      nextState: { activeIndex: 0, pendingConfirmId: null },
    });
  });

  it("End jumps to the last enabled item", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 0, pendingConfirmId: null }, { key: "End" });
    expect(outcome).toEqual({
      type: "navigate",
      nextState: { activeIndex: 4, pendingConfirmId: null },
    });
  });
});

describe("handleActionMenuKeydown: Escape", () => {
  it("closes the menu and resets to the initial state", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 2, pendingConfirmId: "c" }, { key: "Escape" });
    expect(outcome).toEqual({ type: "close", nextState: INITIAL_ACTION_MENU_STATE });
  });
});

describe("handleActionMenuKeydown: Enter activation", () => {
  it("activates a non-destructive active item and resets state", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 0, pendingConfirmId: null }, { key: "Enter" });
    expect(outcome).toEqual({
      type: "activate",
      item: ITEMS[0],
      nextState: INITIAL_ACTION_MENU_STATE,
    });
  });

  it("is ignored when the active index is null", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: null, pendingConfirmId: null }, { key: "Enter" });
    expect(outcome).toEqual({ type: "ignored" });
  });

  it("is ignored when the active item is disabled (defensive; should not normally be reachable via navigation)", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 1, pendingConfirmId: null }, { key: "Enter" });
    expect(outcome).toEqual({ type: "ignored" });
  });

  it("ignores an unmapped key", () => {
    const outcome = handleActionMenuKeydown(ITEMS, { activeIndex: 0, pendingConfirmId: null }, { key: "a" });
    expect(outcome).toEqual({ type: "ignored" });
  });
});

describe("handleActionMenuKeydown: destructive double-confirm", () => {
  const destructive: readonly ActionMenuItem[] = [
    { id: "delete", label: "删除", disabled: false, destructive: true },
  ];

  it("first Enter on a destructive item sets pendingConfirmId instead of activating", () => {
    const outcome = handleActionMenuKeydown(destructive, { activeIndex: 0, pendingConfirmId: null }, { key: "Enter" });
    expect(outcome).toEqual({
      type: "confirm-pending",
      item: destructive[0],
      nextState: { activeIndex: 0, pendingConfirmId: "delete" },
    });
  });

  it("second Enter on the same pending destructive item activates it and resets state", () => {
    const outcome = handleActionMenuKeydown(destructive, { activeIndex: 0, pendingConfirmId: "delete" }, { key: "Enter" });
    expect(outcome).toEqual({
      type: "activate",
      item: destructive[0],
      nextState: INITIAL_ACTION_MENU_STATE,
    });
  });

  it("navigating away from a pending destructive item clears the pending confirm", () => {
    const outcome = handleActionMenuKeydown(destructive, { activeIndex: 0, pendingConfirmId: "delete" }, { key: "ArrowDown" });
    expect(outcome.type).toBe("navigate");
    if (outcome.type === "navigate") {
      expect(outcome.nextState.pendingConfirmId).toBeNull();
    }
  });
});

describe("buildMessageMenuItems", () => {
  const baseContext = {
    isLocked: false,
    isRunning: false,
    pinned: false,
    supportsSideBySide: true,
    supportsRegenerate: true,
  };

  it("builds all six message actions enabled and unpinned by default", () => {
    const items = buildMessageMenuItems(baseContext);
    expect(items.map((item) => item.id)).toEqual([
      "copy-markdown",
      "copy-plain-text",
      "quote-reply",
      "toggle-pin",
      "side-by-side",
      "regenerate",
    ]);
    expect(items.every((item) => !item.disabled)).toBe(true);
    expect(items.find((item) => item.id === "toggle-pin")?.label).toBe("置顶");
  });

  it("relabels toggle-pin to cancel-pin when already pinned", () => {
    const items = buildMessageMenuItems({ ...baseContext, pinned: true });
    expect(items.find((item) => item.id === "toggle-pin")?.label).toBe("取消置顶");
  });

  it("disables every item when locked (no fake enabled buttons under a lock gate)", () => {
    const items = buildMessageMenuItems({ ...baseContext, isLocked: true });
    expect(items.every((item) => item.disabled)).toBe(true);
  });

  it("disables side-by-side when the engine lacks the capability", () => {
    const items = buildMessageMenuItems({ ...baseContext, supportsSideBySide: false });
    expect(items.find((item) => item.id === "side-by-side")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "copy-markdown")?.disabled).toBe(false);
  });

  it("disables regenerate while the turn is running, even if the capability is supported", () => {
    const items = buildMessageMenuItems({ ...baseContext, isRunning: true });
    expect(items.find((item) => item.id === "regenerate")?.disabled).toBe(true);
  });

  it("disables regenerate when the engine lacks the capability", () => {
    const items = buildMessageMenuItems({ ...baseContext, supportsRegenerate: false });
    expect(items.find((item) => item.id === "regenerate")?.disabled).toBe(true);
  });

  it("never marks a message-menu item destructive", () => {
    const items = buildMessageMenuItems(baseContext);
    expect(items.every((item) => item.destructive !== true)).toBe(true);
  });
});

describe("buildSessionMenuItems", () => {
  const baseContext = {
    isLocked: false,
    isRunning: false,
    pinned: false,
    archived: false,
    supportsExport: true,
  };

  it("builds all five session actions enabled by default", () => {
    const items = buildSessionMenuItems(baseContext);
    expect(items.map((item) => item.id)).toEqual(["rename", "toggle-pin", "archive", "export", "delete"]);
    expect(items.every((item) => !item.disabled)).toBe(true);
  });

  it("relabels toggle-pin and archive based on current state", () => {
    const items = buildSessionMenuItems({ ...baseContext, pinned: true, archived: true });
    expect(items.find((item) => item.id === "toggle-pin")?.label).toBe("取消置顶");
    expect(items.find((item) => item.id === "archive")?.label).toBe("取消归档");
  });

  it("disables every item when locked", () => {
    const items = buildSessionMenuItems({ ...baseContext, isLocked: true });
    expect(items.every((item) => item.disabled)).toBe(true);
  });

  it("disables archive and delete while the session has an active run, but leaves rename/pin/export enabled", () => {
    const items = buildSessionMenuItems({ ...baseContext, isRunning: true });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "delete")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "rename")?.disabled).toBe(false);
    expect(items.find((item) => item.id === "toggle-pin")?.disabled).toBe(false);
    expect(items.find((item) => item.id === "export")?.disabled).toBe(false);
  });

  it("disables export when the capability is unsupported", () => {
    const items = buildSessionMenuItems({ ...baseContext, supportsExport: false });
    expect(items.find((item) => item.id === "export")?.disabled).toBe(true);
  });

  it("marks delete as the only destructive session-menu item", () => {
    const items = buildSessionMenuItems(baseContext);
    const destructiveIds = items.filter((item) => item.destructive === true).map((item) => item.id);
    expect(destructiveIds).toEqual(["delete"]);
  });
});
