import { describe, expect, it, vi } from "vitest";
import { FocusManager } from "./focus-manager.js";

function fakeAnchor(): HTMLElement {
  return { focus: vi.fn() } as unknown as HTMLElement;
}

describe("FocusManager", () => {
  it("starts with an empty stack", () => {
    const manager = new FocusManager();
    expect(manager.depth).toBe(0);
    expect(manager.topLayerId).toBeNull();
  });

  it("pushes a layer and tracks it as the top", () => {
    const manager = new FocusManager();
    const onDismiss = vi.fn();
    manager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss });
    expect(manager.depth).toBe(1);
    expect(manager.topLayerId).toBe("engine-menu");
    expect(manager.hasLayer("engine-menu")).toBe(true);
  });

  it("rejects pushing a layer id that is already open", () => {
    const manager = new FocusManager();
    manager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss: vi.fn() });
    expect(() =>
      manager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss: vi.fn() }),
    ).toThrow(/already open/);
  });

  it("dismissing the top layer calls onDismiss and restores anchor focus (#842)", () => {
    const manager = new FocusManager();
    const anchor = fakeAnchor();
    const onDismiss = vi.fn();
    manager.pushLayer({ id: "engine-menu", anchorEl: anchor, onDismiss });
    const dismissed = manager.popTopLayer();
    expect(dismissed).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(anchor.focus).toHaveBeenCalledTimes(1);
    expect(manager.depth).toBe(0);
  });

  it("popTopLayer on an empty stack returns false and touches nothing", () => {
    const manager = new FocusManager();
    expect(manager.popTopLayer()).toBe(false);
  });

  it("dismissLayer by id removes that layer wherever it sits, not just the top", () => {
    const manager = new FocusManager();
    const bottomDismiss = vi.fn();
    const topDismiss = vi.fn();
    manager.pushLayer({ id: "side-pane", anchorEl: null, onDismiss: bottomDismiss });
    manager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss: topDismiss });

    const removed = manager.dismissLayer("side-pane");

    expect(removed).toBe(true);
    expect(bottomDismiss).toHaveBeenCalledTimes(1);
    expect(topDismiss).not.toHaveBeenCalled();
    expect(manager.depth).toBe(1);
    expect(manager.topLayerId).toBe("engine-menu");
  });

  it("dismissLayer returns false for an id that is not open", () => {
    const manager = new FocusManager();
    expect(manager.dismissLayer("missing")).toBe(false);
  });

  it("handles a dismissed anchor that has no focus method without throwing", () => {
    const manager = new FocusManager();
    manager.pushLayer({
      id: "engine-menu",
      anchorEl: {} as HTMLElement,
      onDismiss: vi.fn(),
    });
    expect(() => manager.popTopLayer()).not.toThrow();
  });

  it("dismissAll unwinds every layer top to bottom, each restoring its own anchor", () => {
    const manager = new FocusManager();
    const order: string[] = [];
    const anchorA = fakeAnchor();
    const anchorB = fakeAnchor();
    manager.pushLayer({
      id: "side-pane",
      anchorEl: anchorA,
      onDismiss: () => order.push("side-pane"),
    });
    manager.pushLayer({
      id: "engine-menu",
      anchorEl: anchorB,
      onDismiss: () => order.push("engine-menu"),
    });

    manager.dismissAll();

    expect(order).toEqual(["engine-menu", "side-pane"]);
    expect(anchorB.focus).toHaveBeenCalledTimes(1);
    expect(anchorA.focus).toHaveBeenCalledTimes(1);
    expect(manager.depth).toBe(0);
  });

  it("allows re-pushing a layer id after it has been dismissed", () => {
    const manager = new FocusManager();
    manager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss: vi.fn() });
    manager.popTopLayer();
    expect(() =>
      manager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss: vi.fn() }),
    ).not.toThrow();
    expect(manager.depth).toBe(1);
  });
});

it("ignores an old dismissal handle after reopening the same layer", () => {
  const manager = new FocusManager();
  const layer = { id: "engine-menu", anchorEl: fakeAnchor(), onDismiss: vi.fn() };
  const first = manager.pushLayer(layer);
  manager.popTopLayer();
  const second = manager.pushLayer(layer);
  first.dismiss();
  expect(manager.topLayerId).toBe("engine-menu");
  expect(layer.onDismiss).toHaveBeenCalledTimes(1);
  expect(layer.anchorEl.focus).toHaveBeenCalledTimes(1);
  second.dismiss();
  expect(manager.depth).toBe(0);
});
