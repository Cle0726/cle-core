/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FocusManager } from "../../a11y/focus-manager.js";
import type { ActionMenuItem } from "./action-menu-state.js";
import "./metre-action-menu.js";

const items: readonly ActionMenuItem[] = [
  { id: "a", label: "A", disabled: true },
  { id: "b", label: "B", disabled: false },
  { id: "c", label: "C", disabled: true },
  { id: "d", label: "D", disabled: false },
  { id: "e", label: "E", disabled: false },
];

async function mount(initialItems = items, withManager = true) {
  const anchor = document.createElement("button");
  document.body.append(anchor);
  anchor.focus();
  const menu = document.createElement("metre-action-menu");
  menu.anchorEl = anchor;
  menu.focusManager = withManager ? new FocusManager() : null;
  menu.items = initialItems;
  document.body.append(menu);
  await menu.updateComplete;

  const root = menu.shadowRoot!;
  const rows = () => Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const stops = () => rows().filter((row) => row.tabIndex === 0);
  const press = async (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    root.activeElement!.dispatchEvent(event);
    await menu.updateComplete;
    return event;
  };
  return { anchor, menu, root, rows, stops, press };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("metre-action-menu keyboard focus", () => {
  it("exposes only the first enabled row to Tab without taking focus from the anchor", async () => {
    const { anchor, rows, stops } = await mount();
    expect(stops()).toEqual([rows()[1]]);
    expect(document.activeElement).toBe(anchor);
  });

  it("moves real focus and the sole tab stop together, skipping disabled rows and wrapping", async () => {
    const { menu, root, rows, stops, press } = await mount();
    const activated = vi.fn();
    menu.addEventListener("action-menu-activated", activated);
    rows()[1]!.focus();
    for (const [key, index] of [
      ["ArrowDown", 3],
      ["ArrowUp", 1],
      ["ArrowUp", 4],
      ["ArrowDown", 1],
      ["End", 4],
      ["Home", 1],
    ] as const) {
      expect((await press(key)).defaultPrevented).toBe(true);
      expect(root.activeElement).toBe(rows()[index]);
      expect(stops()).toEqual([rows()[index]]);
      expect(rows()[index]!.dataset.active).toBe("true");
    }
    expect(activated).not.toHaveBeenCalled();
  });

  it("navigates from a directly focused row, leaves Tab alone and returns focus on Escape", async () => {
    const { anchor, root, rows, stops, press } = await mount();
    rows()[3]!.focus();
    await press("ArrowDown");
    expect(root.activeElement).toBe(rows()[4]);
    expect((await press("Tab")).defaultPrevented).toBe(false);
    expect((await press("Escape")).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(anchor);
    expect(stops()).toHaveLength(0);
  });

  it("keeps keyboard navigation working when the focused row is disabled or removed", async () => {
    const { menu, root, rows, stops, press } = await mount();
    rows()[1]!.focus();
    await press("ArrowDown");
    expect(root.activeElement).toBe(rows()[3]);

    menu.items = items.map((item) => (item.id === "d" ? { ...item, disabled: true } : item));
    await menu.updateComplete;
    expect(root.activeElement).toBe(rows()[1]);
    expect(stops()).toEqual([rows()[1]]);
    await press("ArrowDown");
    expect(root.activeElement).toBe(rows()[4]);

    menu.items = items.slice(0, 3);
    await menu.updateComplete;
    expect(root.activeElement).toBe(rows()[1]);
    expect(stops()).toEqual([rows()[1]]);
  });

  it.each([
    { reason: "disabled", next: items.map((item) => ({ ...item, disabled: true })) },
    { reason: "removed", next: [] },
  ])("returns focus to the anchor when all rows are $reason", async ({ next }) => {
    const { anchor, menu, rows, stops } = await mount();
    rows()[1]!.focus();
    menu.items = next;
    await menu.updateComplete;
    expect(stops()).toHaveLength(0);
    expect(document.activeElement).toBe(anchor);

    menu.items = items;
    await menu.updateComplete;
    expect(stops()).toEqual([rows()[1]]);
    expect(document.activeElement).toBe(anchor);
  });

  it("does not pull focus back after the user leaves the menu", async () => {
    const { menu, rows, stops } = await mount();
    const outside = document.createElement("button");
    document.body.append(outside);
    rows()[3]!.focus();
    outside.focus();
    menu.items = items.slice(0, 3);
    await menu.updateComplete;
    expect(stops()).toEqual([rows()[1]]);
    expect(document.activeElement).toBe(outside);
  });

  it.each([true, false])("keeps Escape closed across late item updates (manager: %s)", async (withManager) => {
    const { anchor, menu, rows, stops, press } = await mount(items, withManager);
    rows()[1]!.focus();
    await press("Escape");
    expect(stops()).toHaveLength(0);

    menu.items = [...items];
    await menu.updateComplete;
    expect(stops()).toHaveLength(0);
    if (withManager) {
      expect(menu.focusManager?.depth).toBe(0);
      expect(document.activeElement).toBe(anchor);
    }

    menu.remove();
    document.body.append(menu);
    await menu.updateComplete;
    expect(stops()).toEqual([rows()[1]]);
    if (withManager) {
      expect(menu.focusManager?.depth).toBe(1);
      expect(document.activeElement).toBe(anchor);
    }
  });

  it("does not restore a tab stop when the focus manager dismisses a still-mounted menu", async () => {
    const { anchor, menu, rows, stops } = await mount();
    rows()[1]!.focus();
    expect(menu.focusManager?.popTopLayer()).toBe(true);
    await menu.updateComplete;
    expect(stops()).toHaveLength(0);
    expect(document.activeElement).toBe(anchor);

    menu.items = [];
    await menu.updateComplete;
    menu.items = items;
    await menu.updateComplete;
    expect(stops()).toHaveLength(0);
    expect(document.activeElement).toBe(anchor);
  });

  it("only creates a tab stop once enabled items are available", async () => {
    const { menu, rows, stops } = await mount([]);
    expect(stops()).toHaveLength(0);
    menu.items = items.filter((item) => item.disabled);
    await menu.updateComplete;
    expect(stops()).toHaveLength(0);
    menu.items = items;
    await menu.updateComplete;
    expect(stops()).toEqual([rows()[1]]);
  });
});

describe("destructive action confirmation", () => {
  const actions = [
    { id: "delete", label: "删除", disabled: false, destructive: true },
    { id: "rename", label: "重命名", disabled: false },
  ];

  it("requires a fresh Enter after arming even when the key is held", async () => {
    const { menu, rows, press } = await mount(actions);
    const activate = vi.fn();
    menu.addEventListener("action-menu-activated", activate);
    const row = rows()[0]!;
    row.focus();
    await press("Enter");
    const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    row.dispatchEvent(held);
    await menu.updateComplete;
    expect(activate).not.toHaveBeenCalled();
    expect(held.defaultPrevented).toBe(true);
    expect(row.dataset.pendingConfirm).toBe("true");
    await press("Enter");
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it.each(["lock", "replace"])("requires fresh confirmation after a menu %s", async (change) => {
    const { menu, rows, press } = await mount(actions);
    const activate = vi.fn();
    menu.addEventListener("action-menu-activated", activate);
    rows()[0]!.focus();
    await press("Enter");
    menu.items = actions.map((item) => ({ ...item }));
    await menu.updateComplete;
    expect(rows()[0]!.dataset.pendingConfirm).toBe("true");

    menu.items = change === "lock"
      ? actions.map((item) => ({ ...item, disabled: true }))
      : [actions[1]!];
    await menu.updateComplete;
    menu.items = actions;
    await menu.updateComplete;
    rows()[0]!.focus();
    await press("Enter");
    expect(activate).not.toHaveBeenCalled();
    expect(rows()[0]!.dataset.pendingConfirm).toBe("true");
    await press("Enter");
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it("disarms when focus moves directly to a different row", async () => {
    const { menu, rows, press } = await mount(actions);
    const activate = vi.fn();
    menu.addEventListener("action-menu-activated", activate);
    rows()[0]!.focus();
    await press("Enter");
    rows()[1]!.focus();
    rows()[0]!.focus();
    await press("Enter");
    expect(activate).not.toHaveBeenCalled();
    expect(rows()[0]!.dataset.pendingConfirm).toBe("true");
  });
});
