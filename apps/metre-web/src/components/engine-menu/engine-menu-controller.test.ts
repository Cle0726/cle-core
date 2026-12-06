import { describe, expect, it, vi } from "vitest";
import { FocusManager } from "../../a11y/focus-manager.js";
import { EngineMenuController, type EngineMenuAnchor } from "./engine-menu-controller.js";

function fakeAnchorEl(): HTMLElement {
  return { focus: vi.fn() } as unknown as HTMLElement;
}

function anchor(key: string, el: HTMLElement | null): EngineMenuAnchor {
  return { key, resolve: () => el };
}

describe("EngineMenuController", () => {
  it("starts closed with no anchor key", () => {
    const controller = new EngineMenuController({
      focusManager: new FocusManager(),
      onClose: vi.fn(),
    });
    expect(controller.isOpen).toBe(false);
    expect(controller.anchorKey).toBeNull();
  });

  it("open() pushes the 'engine-menu' focus layer and tracks the anchor key", () => {
    const focusManager = new FocusManager();
    const controller = new EngineMenuController({ focusManager, onClose: vi.fn() });
    controller.open(anchor("trigger-1", fakeAnchorEl()));
    expect(controller.isOpen).toBe(true);
    expect(controller.anchorKey).toBe("trigger-1");
    expect(focusManager.hasLayer("engine-menu")).toBe(true);
  });

  it("open() is a no-op when already open (does not push a second layer)", () => {
    const focusManager = new FocusManager();
    const controller = new EngineMenuController({ focusManager, onClose: vi.fn() });
    controller.open(anchor("trigger-1", fakeAnchorEl()));
    expect(() => controller.open(anchor("trigger-2", fakeAnchorEl()))).not.toThrow();
    expect(controller.anchorKey).toBe("trigger-1");
    expect(focusManager.depth).toBe(1);
  });

  it("close() dismisses the layer, restores focus to the live anchor element, and calls onClose (#842)", () => {
    const focusManager = new FocusManager();
    const onClose = vi.fn();
    const el = fakeAnchorEl();
    const controller = new EngineMenuController({ focusManager, onClose });
    controller.open(anchor("trigger-1", el));

    const closed = controller.close();

    expect(closed).toBe(true);
    expect(controller.isOpen).toBe(false);
    expect(controller.anchorKey).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(el.focus).toHaveBeenCalledTimes(1);
    expect(focusManager.hasLayer("engine-menu")).toBe(false);
  });

  it("close() when not open returns false and never calls onClose", () => {
    const onClose = vi.fn();
    const controller = new EngineMenuController({ focusManager: new FocusManager(), onClose });
    expect(controller.close()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("close() does not throw when the anchor resolves to null at dismiss time", () => {
    const focusManager = new FocusManager();
    const controller = new EngineMenuController({ focusManager, onClose: vi.fn() });
    controller.open(anchor("trigger-1", null));
    expect(() => controller.close()).not.toThrow();
    expect(controller.isOpen).toBe(false);
  });

  it("rebindAnchor updates the anchor key in place without closing or calling onClose (dynamic chip repaint)", () => {
    const focusManager = new FocusManager();
    const onClose = vi.fn();
    const controller = new EngineMenuController({ focusManager, onClose });
    controller.open(anchor("trigger-1", fakeAnchorEl()));

    controller.rebindAnchor(anchor("trigger-1-repainted", fakeAnchorEl()));

    expect(controller.isOpen).toBe(true);
    expect(controller.anchorKey).toBe("trigger-1-repainted");
    expect(onClose).not.toHaveBeenCalled();
    expect(focusManager.hasLayer("engine-menu")).toBe(true);
  });

  it("rebindAnchor is a no-op when the menu is not open", () => {
    const controller = new EngineMenuController({
      focusManager: new FocusManager(),
      onClose: vi.fn(),
    });
    controller.rebindAnchor(anchor("trigger-1", fakeAnchorEl()));
    expect(controller.isOpen).toBe(false);
    expect(controller.anchorKey).toBeNull();
  });

  it("closing restores focus to the element live at dismiss time, not the one captured at open() (anchorKey repaint continuity)", () => {
    const focusManager = new FocusManager();
    const controller = new EngineMenuController({ focusManager, onClose: vi.fn() });
    const staleEl = fakeAnchorEl();
    const freshEl = fakeAnchorEl();
    controller.open(anchor("trigger-1", staleEl));
    controller.rebindAnchor(anchor("trigger-1", freshEl));

    controller.close();

    expect(freshEl.focus).toHaveBeenCalledTimes(1);
    expect(staleEl.focus).not.toHaveBeenCalled();
  });

  it("being dismissed externally (e.g. FocusManager.dismissAll) still calls onClose and clears isOpen/anchorKey", () => {
    const focusManager = new FocusManager();
    const onClose = vi.fn();
    const controller = new EngineMenuController({ focusManager, onClose });
    controller.open(anchor("trigger-1", fakeAnchorEl()));

    focusManager.dismissAll();

    expect(controller.isOpen).toBe(false);
    expect(controller.anchorKey).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
