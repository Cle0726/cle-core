import { describe, expect, it, vi } from "vitest";
import { FocusManager } from "../../a11y/focus-manager.js";
import { ShortcutRouter } from "../../a11y/shortcut-router.js";
import { ShortcutsHelpController } from "./shortcuts-help-controller.js";

function fakeAnchor(): HTMLElement {
  return { focus: vi.fn() } as unknown as HTMLElement;
}

function keyEvent(key: string): { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; isComposing: boolean } {
  return { key, metaKey: false, ctrlKey: false, shiftKey: false, isComposing: false };
}

describe("ShortcutsHelpController", () => {
  it("starts closed", () => {
    const controller = new ShortcutsHelpController({
      router: new ShortcutRouter(),
      focusManager: new FocusManager(),
    });
    expect(controller.isOpen).toBe(false);
  });

  it("connect() registers the overlay layer with the router", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    expect(router.isLayerRegistered("overlay")).toBe(true);
  });

  it("connect() is idempotent", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    expect(() => controller.connect()).not.toThrow();
    expect(router.isLayerRegistered("overlay")).toBe(true);
  });

  it("open() flips isOpen, notifies onOpenChange, and pushes a focus layer", () => {
    const focusManager = new FocusManager();
    const onOpenChange = vi.fn();
    const controller = new ShortcutsHelpController({
      router: new ShortcutRouter(),
      focusManager,
      onOpenChange,
    });
    controller.open();
    expect(controller.isOpen).toBe(true);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(focusManager.hasLayer("shortcuts-help")).toBe(true);
  });

  it("open() while already open is a no-op (does not push a second focus layer)", () => {
    const focusManager = new FocusManager();
    const controller = new ShortcutsHelpController({ router: new ShortcutRouter(), focusManager });
    controller.open();
    expect(() => controller.open()).not.toThrow();
    expect(focusManager.depth).toBe(1);
  });

  it("close() flips isOpen back, notifies onOpenChange, and restores anchor focus", () => {
    const focusManager = new FocusManager();
    const onOpenChange = vi.fn();
    const anchor = fakeAnchor();
    const controller = new ShortcutsHelpController({
      router: new ShortcutRouter(),
      focusManager,
      onOpenChange,
    });
    controller.setAnchor(anchor);
    controller.open();
    controller.close();
    expect(controller.isOpen).toBe(false);
    expect(onOpenChange).toHaveBeenNthCalledWith(2, false);
    expect(anchor.focus).toHaveBeenCalledTimes(1);
    expect(focusManager.depth).toBe(0);
  });

  it("close() while already closed is a no-op", () => {
    const onOpenChange = vi.fn();
    const controller = new ShortcutsHelpController({
      router: new ShortcutRouter(),
      focusManager: new FocusManager(),
      onOpenChange,
    });
    controller.close();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("toggle() opens when closed and closes when open", () => {
    const controller = new ShortcutsHelpController({
      router: new ShortcutRouter(),
      focusManager: new FocusManager(),
    });
    controller.toggle();
    expect(controller.isOpen).toBe(true);
    controller.toggle();
    expect(controller.isOpen).toBe(false);
  });

  it("dismissing via FocusManager (e.g. another layer taking over) also flips isOpen back", () => {
    const focusManager = new FocusManager();
    const onOpenChange = vi.fn();
    const controller = new ShortcutsHelpController({
      router: new ShortcutRouter(),
      focusManager,
      onOpenChange,
    });
    controller.open();
    focusManager.dismissLayer("shortcuts-help");
    expect(controller.isOpen).toBe(false);
    expect(onOpenChange).toHaveBeenNthCalledWith(2, false);
  });

  it("while open, the router dispatches Escape to this layer and it closes", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    controller.open();
    const handled = router.dispatch(keyEvent("Escape"));
    expect(handled).toBe(true);
    expect(controller.isOpen).toBe(false);
  });

  it("while open, a repeated '?' also closes it rather than falling through", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    controller.open();
    const handled = router.dispatch(keyEvent("?"));
    expect(handled).toBe(true);
    expect(controller.isOpen).toBe(false);
  });

  it("while closed, the router does not resolve to the overlay layer for Escape", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    expect(router.resolveActiveLayerId(keyEvent("Escape"))).not.toBe("overlay");
    const handled = router.dispatch(keyEvent("Escape"));
    expect(handled).toBe(false);
    expect(controller.isOpen).toBe(false);
  });

  it("ignores actions it does not own, leaving the layer unhandled", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    controller.open();
    const handled = router.dispatch(keyEvent("Tab"));
    expect(handled).toBe(false);
    expect(controller.isOpen).toBe(true);
  });

  it("disconnect() closes an open popup and unregisters the layer", () => {
    const router = new ShortcutRouter();
    const focusManager = new FocusManager();
    const controller = new ShortcutsHelpController({ router, focusManager });
    controller.connect();
    controller.open();
    controller.disconnect();
    expect(controller.isOpen).toBe(false);
    expect(focusManager.depth).toBe(0);
    expect(router.isLayerRegistered("overlay")).toBe(false);
  });

  it("disconnect() when never opened does not throw", () => {
    const router = new ShortcutRouter();
    const controller = new ShortcutsHelpController({ router, focusManager: new FocusManager() });
    controller.connect();
    expect(() => controller.disconnect()).not.toThrow();
  });
});
