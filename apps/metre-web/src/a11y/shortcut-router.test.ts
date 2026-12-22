import { describe, expect, it } from "vitest";
import {
  ShortcutRouter,
  classifyShortcutAction,
  isImeEvent,
  type ShortcutKeyEvent,
  type ShortcutLayerDescriptor,
} from "./shortcut-router.js";

function key(partial: Partial<ShortcutKeyEvent> & { key: string }): ShortcutKeyEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    isComposing: false,
    ...partial,
  };
}

describe("isImeEvent", () => {
  it("is true while composing", () => {
    expect(isImeEvent(key({ key: "a", isComposing: true }))).toBe(true);
  });

  it("is true for the legacy 229 keyCode safety net", () => {
    expect(isImeEvent(key({ key: "Enter", keyCode: 229 }))).toBe(true);
  });

  it("is false for an ordinary key", () => {
    expect(isImeEvent(key({ key: "Enter" }))).toBe(false);
  });
});

describe("classifyShortcutAction", () => {
  it("lets IME composition through as 'none' regardless of the key", () => {
    expect(classifyShortcutAction(key({ key: "Escape", isComposing: true }))).toBe("none");
  });

  it("maps Escape to 'escape'", () => {
    expect(classifyShortcutAction(key({ key: "Escape" }))).toBe("escape");
  });

  it("maps Enter to 'submit'", () => {
    expect(classifyShortcutAction(key({ key: "Enter" }))).toBe("submit");
  });

  it("maps bare '?' to 'shortcut-help' only outside typing/editor/modal contexts without modifiers", () => {
    expect(classifyShortcutAction(key({ key: "?" }))).toBe("shortcut-help");
    expect(classifyShortcutAction(key({ key: "?", ctrlKey: true }))).not.toBe("shortcut-help");
    expect(classifyShortcutAction(key({ key: "?", altKey: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "?", repeat: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "?", isTypingTarget: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "?", isEditorTarget: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "?", isModalOpen: true }))).toBe("none");
  });

  it("maps Ctrl+/ (or Cmd+/) to 'shortcut-help'", () => {
    expect(classifyShortcutAction(key({ key: "/", ctrlKey: true }))).toBe("shortcut-help");
    expect(classifyShortcutAction(key({ key: "/", metaKey: true }))).toBe("shortcut-help");
  });

  it("maps Ctrl/Cmd+B to 'toggle-sidebar' case-insensitively", () => {
    expect(classifyShortcutAction(key({ key: "b", ctrlKey: true }))).toBe("toggle-sidebar");
    expect(classifyShortcutAction(key({ key: "B", metaKey: true }))).toBe("toggle-sidebar");
  });

  it("maps Ctrl/Cmd+K to 'command-palette'", () => {
    expect(classifyShortcutAction(key({ key: "k", metaKey: true }))).toBe("command-palette");
  });

  it("maps Ctrl/Cmd+N to 'new-session' without Shift/Alt", () => {
    expect(classifyShortcutAction(key({ key: "n", ctrlKey: true }))).toBe("new-session");
    expect(classifyShortcutAction(key({ key: "N", metaKey: true }))).toBe("new-session");
    expect(classifyShortcutAction(key({ key: "n", ctrlKey: true, shiftKey: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "n", ctrlKey: true, altKey: true }))).toBe("none");
  });

  it("maps Ctrl/Cmd+F to 'find-in-thread' outside editors and without Shift/Alt", () => {
    expect(classifyShortcutAction(key({ key: "f", ctrlKey: true }))).toBe("find-in-thread");
    expect(classifyShortcutAction(key({ key: "F", metaKey: true }))).toBe("find-in-thread");
    expect(classifyShortcutAction(key({ key: "f", ctrlKey: true, shiftKey: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "f", ctrlKey: true, altKey: true }))).toBe("none");
    expect(classifyShortcutAction(key({ key: "f", ctrlKey: true, isEditorTarget: true }))).toBe("none");
  });

  it("maps Ctrl/Cmd+1..9 to 'jump-session' but not +0", () => {
    expect(classifyShortcutAction(key({ key: "1", ctrlKey: true }))).toBe("jump-session");
    expect(classifyShortcutAction(key({ key: "9", metaKey: true }))).toBe("jump-session");
    expect(classifyShortcutAction(key({ key: "0", ctrlKey: true }))).toBe("none");
  });

  it("maps Ctrl+Tab to 'cycle-session' (not a Cmd+Tab OS shortcut)", () => {
    expect(classifyShortcutAction(key({ key: "Tab", ctrlKey: true }))).toBe("cycle-session");
    expect(classifyShortcutAction(key({ key: "Tab", metaKey: true }))).toBe("none");
  });

  it("returns 'none' for plain character input", () => {
    expect(classifyShortcutAction(key({ key: "a" }))).toBe("none");
  });
});

function layer(
  id: ShortcutLayerDescriptor["id"],
  isActive: boolean,
  handle: ShortcutLayerDescriptor["handle"] = () => true,
): ShortcutLayerDescriptor {
  return { id, isActive: () => isActive, handle };
}

describe("ShortcutRouter.resolveActiveLayerId", () => {
  it("resolves to 'ime' during composition before consulting any layer", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("overlay", true));
    expect(router.resolveActiveLayerId(key({ key: "a", isComposing: true }))).toBe("ime");
  });

  it("falls back to 'workspace' when no layer claims to be active", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("overlay", false));
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("workspace");
  });

  it("picks the highest-priority active layer, ignoring lower-priority ones (命中即止)", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("side-pane", true));
    router.registerLayer(layer("overlay", true));
    router.registerLayer(layer("workbench", true));
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("overlay");
  });

  it("lock-or-modal outranks overlay (lock screen beats a menu, #2 over #3)", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("overlay", true));
    router.registerLayer(layer("lock-or-modal", true));
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("lock-or-modal");
  });
});

describe("ShortcutRouter.registerLayer", () => {
  it("rejects registering the same layer id twice", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("overlay", true));
    expect(() => router.registerLayer(layer("overlay", true))).toThrow(/already registered/);
  });

  it("the unregister function removes the layer so it stops being considered", () => {
    const router = new ShortcutRouter();
    const unregister = router.registerLayer(layer("overlay", true));
    expect(router.isLayerRegistered("overlay")).toBe(true);
    unregister();
    expect(router.isLayerRegistered("overlay")).toBe(false);
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("workspace");
  });
});

describe("ShortcutRouter.dispatch", () => {
  it("does not dispatch during IME composition", () => {
    const router = new ShortcutRouter();
    let called = false;
    router.registerLayer(
      layer("overlay", true, () => {
        called = true;
        return true;
      }),
    );
    const handled = router.dispatch(key({ key: "Escape", isComposing: true }));
    expect(handled).toBe(false);
    expect(called).toBe(false);
  });

  it("does not dispatch for keys the router does not arbitrate", () => {
    const router = new ShortcutRouter();
    let called = false;
    router.registerLayer(
      layer("workspace", true, () => {
        called = true;
        return true;
      }),
    );
    const handled = router.dispatch(key({ key: "a" }));
    expect(handled).toBe(false);
    expect(called).toBe(false);
  });

  it("dispatches only to the single highest-priority active layer", () => {
    const router = new ShortcutRouter();
    const seenBy: string[] = [];
    router.registerLayer(
      layer("side-pane", true, () => {
        seenBy.push("side-pane");
        return true;
      }),
    );
    router.registerLayer(
      layer("overlay", true, () => {
        seenBy.push("overlay");
        return true;
      }),
    );

    const handled = router.dispatch(key({ key: "Escape" }));

    expect(handled).toBe(true);
    expect(seenBy).toEqual(["overlay"]);
  });

  it("returns false when the resolved layer is not registered (e.g. workspace never wired up)", () => {
    const router = new ShortcutRouter();
    const handled = router.dispatch(key({ key: "Escape" }));
    expect(handled).toBe(false);
  });

  it("passes the classified action and the original event through to the handler", () => {
    const router = new ShortcutRouter();
    let receivedAction: string | null = null;
    let receivedKey: string | null = null;
    router.registerLayer(
      layer("workbench", true, (action, event) => {
        receivedAction = action;
        receivedKey = event.key;
        return true;
      }),
    );
    router.dispatch(key({ key: "k", metaKey: true }));
    expect(receivedAction).toBe("command-palette");
    expect(receivedKey).toBe("k");
  });

  it("a layer returning false still reports 'not handled' to the caller", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("overlay", true, () => false));
    expect(router.dispatch(key({ key: "Escape" }))).toBe(false);
  });
});

it("keeps a remounted layer active when its previous cleanup runs twice", () => {
  const router = new ShortcutRouter();
  const descriptor = layer("overlay", true);
  const oldCleanup = router.registerLayer(descriptor);
  oldCleanup();
  const cleanup = router.registerLayer(descriptor);
  oldCleanup();
  expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
  cleanup();
  expect(router.isLayerRegistered("overlay")).toBe(false);
});

describe("held Escape stays on the first dismissal", () => {
  it("requires a fresh press for each stacked overlay and the assist layer beneath", () => {
    const router = new ShortcutRouter();
    const stack = ["details", "menu"];
    const closed: string[] = [];
    router.registerLayer({
      id: "overlay",
      isActive: () => stack.length > 0,
      handle: () => {
        closed.push(stack.pop()!);
        return true;
      },
    });
    router.registerLayer(layer("assist", true, () => {
      closed.push("find");
      return true;
    }));
    const press = key({ key: "Escape" });
    const held = { ...press, repeat: true };
    expect(router.dispatch(press)).toBe(true);
    expect(router.dispatch(held)).toBe(true);
    expect(closed).toEqual(["menu"]);
    expect(router.dispatch(press)).toBe(true);
    expect(router.dispatch(held)).toBe(true);
    expect(closed).toEqual(["menu", "details"]);
    expect(router.dispatch(press)).toBe(true);
    expect(closed).toEqual(["menu", "details", "find"]);
  });

  it("preserves composition, local Escape ownership and higher priority modal handling", () => {
    const router = new ShortcutRouter();
    const held = key({ key: "Escape", repeat: true });
    router.registerLayer(layer("overlay", true));
    expect(router.dispatch({ ...held, keyCode: 229 })).toBe(false);
    expect(router.dispatch({ ...held, isLocalEscapeTarget: true })).toBe(false);
    let handled = false;
    router.registerLayer(layer("lock-or-modal", true, () => {
      handled = true;
      return true;
    }));
    expect(router.dispatch(held)).toBe(true);
    expect(handled).toBe(true);
  });
});
