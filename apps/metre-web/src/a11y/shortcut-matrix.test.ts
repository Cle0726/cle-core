// Full-coverage integration test for the K8-3 §3.4 B eight-layer keyboard
// shortcut priority stack, verified against "K8-3-FRONTEND-DESIGN.md".
//
// Scope note: this file is additive-only. "shortcut-router.ts" and
// "focus-manager.ts" are exercised exactly as written -- no production code
// is modified here. Because the concrete per-layer UI components (engine
// menu, side-pane, inline memory editor, etc.) are still PR-3/PR-4 work not
// yet landed, the per-layer behavior documented in the design table is
// modeled with small reference "ShortcutLayerDescriptor" fixtures so the
// *contract* between "ShortcutRouter" and "FocusManager" -- arbitration
// order, "hit the first match, stop", and precise focus return -- can be
// proven cell-by-cell today. No defect was found in either module while
// writing this: every case below passes against the existing implementation
// unmodified.
import { describe, expect, it, vi } from "vitest";
import {
  SHORTCUT_LAYER_PRIORITY,
  ShortcutRouter,
  classifyShortcutAction,
  isImeEvent,
  type ShortcutAction,
  type ShortcutKeyEvent,
  type ShortcutLayerDescriptor,
  type ShortcutLayerId,
} from "./shortcut-router.js";
import { FocusManager } from "./focus-manager.js";

function key(partial: Partial<ShortcutKeyEvent> & { key: string }): ShortcutKeyEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    isComposing: false,
    ...partial,
  };
}

function mod(k: string, overrides: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return key({ key: k, metaKey: true, ...overrides });
}

function ctrl(k: string, overrides: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return key({ key: k, ctrlKey: true, ...overrides });
}

function layer(
  id: ShortcutLayerId,
  active: boolean,
  handle: (action: ShortcutAction, event: ShortcutKeyEvent) => boolean = () => true,
): ShortcutLayerDescriptor {
  return { id, isActive: () => active, handle };
}

describe("8-layer priority arbitration (design doc §3.4 B, priority 1 -> 8)", () => {
  it("lists exactly the 8 documented layers in the documented order", () => {
    expect(SHORTCUT_LAYER_PRIORITY).toEqual([
      "ime",
      "lock-or-modal",
      "overlay",
      "workbench",
      "inline-edit",
      "assist",
      "side-pane",
      "workspace",
    ]);
  });

  it("resolves to workspace (priority 8) when nothing else is active", () => {
    const router = new ShortcutRouter();
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("workspace");
  });

  it("treats workspace's own isActive() as irrelevant -- it is always the implicit fallback", () => {
    const router = new ShortcutRouter();
    const isActiveSpy = vi.fn(() => false);
    router.registerLayer({ id: "workspace", isActive: isActiveSpy, handle: () => true });
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("workspace");
    expect(isActiveSpy).not.toHaveBeenCalled();
  });

  it("picks the single highest-priority active layer out of all six non-ime, non-workspace layers at once", () => {
    const router = new ShortcutRouter();
    const nonDefaultLayers: ShortcutLayerId[] = [
      "lock-or-modal",
      "overlay",
      "workbench",
      "inline-edit",
      "assist",
      "side-pane",
    ];
    for (const id of nonDefaultLayers) {
      router.registerLayer(layer(id, true));
    }
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("lock-or-modal");
  });

  it.each(SHORTCUT_LAYER_PRIORITY.filter((id) => id !== "ime" && id !== "workspace"))(
    "resolves to %s when it alone is active among the registered non-default layers",
    (activeId) => {
      const router = new ShortcutRouter();
      const others = SHORTCUT_LAYER_PRIORITY.filter(
        (id) => id !== "ime" && id !== "workspace" && id !== activeId,
      );
      for (const id of others) {
        router.registerLayer(layer(id, false));
      }
      router.registerLayer(layer(activeId, true));
      expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe(activeId);
    },
  );

  it("ime (priority 1) wins over every other layer, active or not, including lock-or-modal", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("lock-or-modal", true));
    expect(router.resolveActiveLayerId(key({ key: "a", isComposing: true }))).toBe("ime");
    expect(router.resolveActiveLayerId(key({ key: "a", keyCode: 229 }))).toBe("ime");
  });

  it("escalating activation: each newly active higher-priority layer overrides the previous resolution", () => {
    const climbOrder: ShortcutLayerId[] = [
      "side-pane",
      "assist",
      "inline-edit",
      "workbench",
      "overlay",
      "lock-or-modal",
    ];
    const activeFlags = new Map<ShortcutLayerId, boolean>(
      SHORTCUT_LAYER_PRIORITY.filter((id) => id !== "ime" && id !== "workspace").map((id) => [
        id,
        false,
      ]),
    );
    for (const id of climbOrder) {
      activeFlags.set(id, true);
      const router = new ShortcutRouter();
      for (const [layerId, isActive] of activeFlags) {
        router.registerLayer(layer(layerId, isActive));
      }
      expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe(id);
    }
  });
});

type ClassificationCase = { label: string; event: ShortcutKeyEvent; expected: ShortcutAction };

const classificationCases: ClassificationCase[] = [
  { label: "Escape", event: key({ key: "Escape" }), expected: "escape" },
  { label: "Mod+Escape (modifier ignored)", event: mod("Escape"), expected: "escape" },
  { label: "Enter (no modifier)", event: key({ key: "Enter" }), expected: "submit" },
  { label: "Mod+Enter", event: mod("Enter"), expected: "submit" },
  { label: "Ctrl+Enter", event: ctrl("Enter"), expected: "submit" },
  { label: "bare ?", event: key({ key: "?" }), expected: "shortcut-help" },
  { label: "Mod+/", event: mod("/"), expected: "shortcut-help" },
  { label: "Ctrl+/", event: ctrl("/"), expected: "shortcut-help" },
  {
    label: "Mod+? (modifier on ? is not the documented combo)",
    event: mod("?"),
    expected: "none",
  },
  { label: "Mod+B", event: mod("b"), expected: "toggle-sidebar" },
  { label: "Mod+Shift+B", event: mod("b", { shiftKey: true }), expected: "toggle-sidebar" },
  { label: "Ctrl+B", event: ctrl("b"), expected: "toggle-sidebar" },
  { label: "Mod+K", event: mod("k"), expected: "command-palette" },
  { label: "Mod+N", event: mod("n"), expected: "new-session" },
  { label: "Mod+1", event: mod("1"), expected: "jump-session" },
  { label: "Mod+9", event: mod("9"), expected: "jump-session" },
  { label: "Mod+0 (outside the 1-9 range)", event: mod("0"), expected: "none" },
  { label: "Ctrl+Tab", event: ctrl("Tab"), expected: "cycle-session" },
  { label: "Ctrl+Shift+Tab", event: ctrl("Tab", { shiftKey: true }), expected: "cycle-session" },
  { label: "bare Tab (no modifier)", event: key({ key: "Tab" }), expected: "none" },
  {
    label: "Mod+Tab (metaKey, not ctrlKey, so no cycle-session)",
    event: mod("Tab"),
    expected: "none",
  },
  { label: "plain character 'a'", event: key({ key: "a" }), expected: "none" },
  { label: "bare digit '1' (no modifier)", event: key({ key: "1" }), expected: "none" },
  {
    label: "composing IME keystroke",
    event: key({ key: "a", isComposing: true }),
    expected: "none",
  },
  { label: "keyCode 229 IME keystroke", event: key({ key: "a", keyCode: 229 }), expected: "none" },
];

describe("key -> action classification matrix (full combo coverage per design table)", () => {
  it.each(classificationCases)("$label", ({ event, expected }) => {
    expect(classifyShortcutAction(event)).toBe(expected);
  });
});

describe("priority 1: IME composition -- every action is released back to the input method, unconditionally", () => {
  it("isImeEvent is true while composing or when the input-method sentinel keyCode 229 is present", () => {
    expect(isImeEvent(key({ key: "a", isComposing: true }))).toBe(true);
    expect(isImeEvent(key({ key: "a", keyCode: 229 }))).toBe(true);
    expect(isImeEvent(key({ key: "a" }))).toBe(false);
  });

  it("resolves to 'ime' ahead of every other layer, active or not, across Escape/Enter/?/Mod+B/Mod+K/digits/Tab alike", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("lock-or-modal", true));
    router.registerLayer(layer("overlay", true));
    router.registerLayer(layer("workspace", true));

    const imeEvent = (overrides: Partial<ShortcutKeyEvent>) =>
      key({ key: "a", isComposing: true, ...overrides });

    for (const event of [
      imeEvent({ key: "Escape" }),
      imeEvent({ key: "Enter" }),
      imeEvent({ key: "?" }),
      imeEvent({ key: "b", metaKey: true }),
      imeEvent({ key: "k", metaKey: true }),
      imeEvent({ key: "5", metaKey: true }),
      imeEvent({ key: "Tab", ctrlKey: true }),
    ]) {
      expect(router.resolveActiveLayerId(event)).toBe("ime");
      expect(router.dispatch(event)).toBe(false);
    }
  });
});

describe("priority 2: lock-screen / approval modal blocks all pass-through (reverse assertions)", () => {
  it("Mod+K, bare ?, and Mod+1 are claimed by lock-or-modal and never reach the workspace layer underneath", () => {
    const router = new ShortcutRouter();
    const workspaceHandle = vi.fn(() => true);
    const lockHandle = vi.fn(() => true);
    router.registerLayer(layer("workspace", true, workspaceHandle));
    router.registerLayer(layer("lock-or-modal", true, lockHandle));

    for (const event of [mod("k"), key({ key: "?" }), mod("1")]) {
      expect(router.dispatch(event)).toBe(true);
    }

    expect(lockHandle).toHaveBeenCalledTimes(3);
    expect(workspaceHandle).not.toHaveBeenCalled();
  });

  it("a cancelable lock dialog closes on Escape without exposing the action to the approval modal underneath", () => {
    const router = new ShortcutRouter();
    const approvalHandle = vi.fn(() => true);
    const lockDialogDismiss = vi.fn();
    router.registerLayer(
      layer("lock-or-modal", true, (action) => {
        if (action === "escape") {
          lockDialogDismiss();
          return true;
        }
        return approvalHandle();
      }),
    );
    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(lockDialogDismiss).toHaveBeenCalledTimes(1);
    expect(approvalHandle).not.toHaveBeenCalled();
  });
});

describe("priority 3: top-most overlay/popover (#842) -- Escape closes exactly one layer and returns focus precisely", () => {
  function overlayLayerBackedByFocusManager(focusManager: FocusManager): ShortcutLayerDescriptor {
    return {
      id: "overlay",
      isActive: () => focusManager.depth > 0,
      handle: (action) => {
        if (action !== "escape") {
          return false;
        }
        return focusManager.popTopLayer();
      },
    };
  }

  it("closes only the top-most of several nested popovers per Escape, restoring each anchor in turn, never skipping or double-closing", () => {
    const focusManager = new FocusManager();
    const router = new ShortcutRouter();
    router.registerLayer(overlayLayerBackedByFocusManager(focusManager));

    const anchorMenu = { focus: vi.fn() } as unknown as HTMLElement;
    const anchorFilter = { focus: vi.fn() } as unknown as HTMLElement;
    const anchorPreview = { focus: vi.fn() } as unknown as HTMLElement;
    const dismissMenu = vi.fn();
    const dismissFilter = vi.fn();
    const dismissPreview = vi.fn();

    focusManager.pushLayer({ id: "engine-menu", anchorEl: anchorMenu, onDismiss: dismissMenu });
    focusManager.pushLayer({
      id: "filter-menu",
      anchorEl: anchorFilter,
      onDismiss: dismissFilter,
    });
    focusManager.pushLayer({
      id: "preview-card",
      anchorEl: anchorPreview,
      onDismiss: dismissPreview,
    });

    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("overlay");

    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(dismissPreview).toHaveBeenCalledTimes(1);
    expect(anchorPreview.focus).toHaveBeenCalledTimes(1);
    expect(dismissFilter).not.toHaveBeenCalled();
    expect(dismissMenu).not.toHaveBeenCalled();
    expect(focusManager.depth).toBe(2);
    expect(focusManager.topLayerId).toBe("filter-menu");

    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(dismissFilter).toHaveBeenCalledTimes(1);
    expect(anchorFilter.focus).toHaveBeenCalledTimes(1);
    expect(dismissMenu).not.toHaveBeenCalled();
    expect(focusManager.depth).toBe(1);

    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(dismissMenu).toHaveBeenCalledTimes(1);
    expect(anchorMenu.focus).toHaveBeenCalledTimes(1);
    expect(focusManager.depth).toBe(0);
    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("workspace");
  });

  it("does not let Escape pass through to the workspace default once any popover is open", () => {
    const focusManager = new FocusManager();
    const router = new ShortcutRouter();
    const workspaceHandle = vi.fn(() => true);
    router.registerLayer(layer("workspace", true, workspaceHandle));
    router.registerLayer(overlayLayerBackedByFocusManager(focusManager));
    focusManager.pushLayer({ id: "engine-menu", anchorEl: null, onDismiss: vi.fn() });

    router.dispatch(key({ key: "Escape" }));
    expect(workspaceHandle).not.toHaveBeenCalled();
  });
});

describe("priority 4: workbench editor/terminal (Monaco/CodeMirror/xterm) keeps its own Escape/Enter, lets digits fall through", () => {
  it("claims escape/submit/shortcut-help for itself but reports jump-session as unhandled so digit keys reach the editor untouched", () => {
    const router = new ShortcutRouter();
    const workbenchHandle = vi.fn((action: ShortcutAction) => action !== "jump-session");
    router.registerLayer(layer("workbench", true, workbenchHandle));

    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(router.dispatch(key({ key: "Enter" }))).toBe(true);
    expect(router.dispatch(key({ key: "?" }))).toBe(true);
    expect(router.dispatch(mod("1"))).toBe(false);
    expect(workbenchHandle).toHaveBeenCalledTimes(4);
  });
});

describe("priority 5: inline edit (project-memory row, search box) -- Escape cancels only the edit, never the side-pane/total-score drawer", () => {
  it("Escape cancels the in-progress edit and restores its own field focus, without invoking the side-pane dismiss", () => {
    const router = new ShortcutRouter();
    const sidePaneDismiss = vi.fn();
    const cancelEdit = vi.fn();
    const fieldAnchor = { focus: vi.fn() } as unknown as HTMLElement;

    router.registerLayer(
      layer("side-pane", true, () => {
        sidePaneDismiss();
        return true;
      }),
    );
    router.registerLayer(
      layer("inline-edit", true, (action) => {
        if (action === "escape") {
          cancelEdit();
          fieldAnchor.focus();
          return true;
        }
        if (action === "toggle-sidebar") {
          return false;
        }
        return true;
      }),
    );

    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("inline-edit");
    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(cancelEdit).toHaveBeenCalledTimes(1);
    expect(fieldAnchor.focus).toHaveBeenCalledTimes(1);
    expect(sidePaneDismiss).not.toHaveBeenCalled();
  });

  it("Mod+B is reported unhandled by inline-edit so the outer main-sidebar toggle still runs", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("inline-edit", true, (action) => action !== "toggle-sidebar"));
    expect(router.resolveActiveLayerId(mod("b"))).toBe("inline-edit");
    expect(router.dispatch(mod("b"))).toBe(false);
  });
});

describe("priority 6: conversational assist layer (slash menu, reply pill, ask_user card) -- closes the top-most assist element first", () => {
  it("closes assist UI elements in strict LIFO order, one Escape at a time", () => {
    const focusManager = new FocusManager();
    const router = new ShortcutRouter();
    router.registerLayer({
      id: "assist",
      isActive: () => focusManager.depth > 0,
      handle: (action) => (action === "escape" ? focusManager.popTopLayer() : false),
    });

    const closeSlash = vi.fn();
    const closeReplyPill = vi.fn();
    focusManager.pushLayer({ id: "slash-menu", anchorEl: null, onDismiss: closeSlash });
    focusManager.pushLayer({ id: "reply-pill", anchorEl: null, onDismiss: closeReplyPill });

    router.dispatch(key({ key: "Escape" }));
    expect(closeReplyPill).toHaveBeenCalledTimes(1);
    expect(closeSlash).not.toHaveBeenCalled();

    router.dispatch(key({ key: "Escape" }));
    expect(closeSlash).toHaveBeenCalledTimes(1);
    expect(focusManager.depth).toBe(0);
  });
});

describe("priority 7: side-pane / total-score overlay (#834) -- Escape closes it and returns focus to the trigger button", () => {
  it("Escape dismisses the side-pane and restores focus to the button that opened it", () => {
    const router = new ShortcutRouter();
    const focusManager = new FocusManager();
    const triggerButton = { focus: vi.fn() } as unknown as HTMLElement;
    const onDismiss = vi.fn();
    focusManager.pushLayer({ id: "side-pane", anchorEl: triggerButton, onDismiss });

    router.registerLayer({
      id: "side-pane",
      isActive: () => focusManager.hasLayer("side-pane"),
      handle: (action) => {
        if (action !== "escape") {
          return false;
        }
        return focusManager.popTopLayer();
      },
    });

    expect(router.resolveActiveLayerId(key({ key: "Escape" }))).toBe("side-pane");
    expect(router.dispatch(key({ key: "Escape" }))).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(triggerButton.focus).toHaveBeenCalledTimes(1);
    expect(focusManager.hasLayer("side-pane")).toBe(false);
  });

  it("Mod+B is reported unhandled by side-pane so the outer main-sidebar toggle still runs", () => {
    const router = new ShortcutRouter();
    router.registerLayer(layer("side-pane", true, (action) => action === "escape"));
    expect(router.dispatch(mod("b"))).toBe(false);
  });
});

describe("priority 8: main workspace default -- every classified action reaches it when no other layer is active", () => {
  it("dispatches every documented action type to the workspace layer when nothing else is registered", () => {
    const router = new ShortcutRouter();
    const seen: ShortcutAction[] = [];
    router.registerLayer(
      layer("workspace", true, (action) => {
        seen.push(action);
        return true;
      }),
    );

    const events = [
      key({ key: "Escape" }),
      key({ key: "Enter" }),
      key({ key: "?" }),
      mod("/"),
      mod("b"),
      mod("k"),
      mod("n"),
      mod("5"),
      ctrl("Tab"),
    ];
    for (const event of events) {
      expect(router.dispatch(event)).toBe(true);
    }
    expect(seen).toEqual([
      "escape",
      "submit",
      "shortcut-help",
      "shortcut-help",
      "toggle-sidebar",
      "command-palette",
      "new-session",
      "jump-session",
      "cycle-session",
    ]);
  });

  it("plain character input and unmodified digits are never dispatched to any layer (classified as 'none')", () => {
    const router = new ShortcutRouter();
    const handle = vi.fn(() => true);
    router.registerLayer(layer("workspace", true, handle));
    expect(router.dispatch(key({ key: "a" }))).toBe(false);
    expect(router.dispatch(key({ key: "5" }))).toBe(false);
    expect(handle).not.toHaveBeenCalled();
  });
});
