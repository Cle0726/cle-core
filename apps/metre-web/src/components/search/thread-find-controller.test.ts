/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutRouter, type ShortcutAction, type ShortcutKeyEvent } from "../../a11y/shortcut-router.ts";
import { ThreadFindController } from "./thread-find-controller.ts";

function keyEvent(partial: Partial<ShortcutKeyEvent> & { key: string }): ShortcutKeyEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    isComposing: false,
    ...partial,
  };
}

describe("ThreadFindController", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("opens, restores focus on Escape, and refocuses on repeat Ctrl/Cmd+F", () => {
    const router = new ShortcutRouter();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    anchor.focus();

    const openStates: boolean[] = [];
    const onRefocus = vi.fn<() => void>();
    const controller = new ThreadFindController({
      router,
      onOpenChange: (open) => openStates.push(open),
      onRefocus,
      getActiveElement: () => anchor,
    });
    controller.connect();

    controller.open();
    expect(controller.isOpen).toBe(true);
    expect(openStates).toStrictEqual([true]);

    // Repeat Ctrl+F while already open refocuses the find bar instead of reopening.
    expect(router.dispatch(keyEvent({ key: "f", ctrlKey: true }))).toBe(true);
    expect(onRefocus).toHaveBeenCalledTimes(1);

    // Move focus elsewhere, then press Escape -> closes and restores focus to anchor.
    anchor.blur();
    expect(router.dispatch(keyEvent({ key: "Escape" }))).toBe(true);
    expect(controller.isOpen).toBe(false);
    expect(openStates).toStrictEqual([true, false]);
    expect(document.activeElement).toBe(anchor);

    controller.disconnect();
  });

  it("keeps the current reader viewport when returning focus on Escape", () => {
    const router = new ShortcutRouter();
    const anchor = document.createElement("button");
    const findInput = document.createElement("input");
    document.body.append(anchor, findInput);
    anchor.focus();
    const restoreFocus = vi.spyOn(anchor, "focus");
    const controller = new ThreadFindController({ router, onOpenChange: () => {} });
    controller.connect();
    try {
      controller.open();
      findInput.focus();
      expect(router.dispatch(keyEvent({ key: "Escape" }))).toBe(true);
      expect(restoreFocus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      expect(document.activeElement).toBe(anchor);
    } finally {
      restoreFocus.mockRestore();
      controller.disconnect();
    }
  });

  it("leaves focus alone for a context change or a removed opener", () => {
    const router = new ShortcutRouter();
    const anchor = document.createElement("button");
    const workspace = document.createElement("button");
    document.body.append(anchor, workspace);
    const controller = new ThreadFindController({ router, onOpenChange: () => {} });

    anchor.focus();
    controller.open();
    workspace.focus();
    expect(controller.close(false)).toBe(true);
    expect(document.activeElement).toBe(workspace);

    anchor.focus();
    controller.open();
    workspace.focus();
    anchor.remove();
    const restoreFocus = vi.spyOn(anchor, "focus");
    try {
      expect(controller.close()).toBe(true);
      expect(restoreFocus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(workspace);
    } finally {
      restoreFocus.mockRestore();
    }
  });

  it("delegates non-find workspace shortcuts while open and lets overlay outrank assist", () => {
    const router = new ShortcutRouter();
    const fallback = vi.fn<(action: ShortcutAction, event: ShortcutKeyEvent) => boolean>(() => true);
    const overlayDismiss = vi.fn<() => void>();
    let overlayOpen = false;

    router.registerLayer({
      id: "overlay",
      isActive: () => overlayOpen,
      handle: (action) => {
        if (action === "escape") {
          overlayOpen = false;
          overlayDismiss();
          return true;
        }
        return false;
      },
    });

    const controller = new ThreadFindController({
      router,
      onOpenChange: () => {},
      onFallbackAction: fallback,
    });
    controller.connect();
    controller.open();

    // Enter is left unhandled so the find input handles next/prev match itself.
    expect(router.dispatch(keyEvent({ key: "Enter" }))).toBe(false);
    expect(fallback).not.toHaveBeenCalled();

    // Sidebar / command palette / new session delegate to workspace fallback.
    expect(router.dispatch(keyEvent({ key: "b", ctrlKey: true }))).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(1);

    // When a higher-priority overlay is open, first Escape closes overlay only.
    overlayOpen = true;
    expect(router.dispatch(keyEvent({ key: "Escape" }))).toBe(true);
    expect(overlayDismiss).toHaveBeenCalledTimes(1);
    expect(controller.isOpen).toBe(true);

    // Second Escape closes the find bar.
    expect(router.dispatch(keyEvent({ key: "Escape" }))).toBe(true);
    expect(controller.isOpen).toBe(false);

    controller.disconnect();
  });
});
