import { describe, expect, it, vi } from "vitest";
import {
  CLOSED_PANE_STATE,
  closePane,
  createPaneShortcutLayer,
  isPaneOpen,
  openPane,
  resolvePaneLayout,
  togglePane,
  type PaneControllerState,
} from "./pane-controller.ts";

describe("pane state transitions", () => {
  it("starts closed", () => {
    expect(isPaneOpen(CLOSED_PANE_STATE)).toBe(false);
    expect(CLOSED_PANE_STATE.mode).toBeNull();
  });

  it("opens a surface from closed", () => {
    const state = openPane("score");
    expect(state).toEqual({ mode: "score" });
    expect(isPaneOpen(state)).toBe(true);
  });

  it("opening a different surface replaces the current one in one step (never passes through closed)", () => {
    const state = openPane("score");
    const next = openPane("diff");
    expect(next).toEqual({ mode: "diff" });
    expect(state).toEqual({ mode: "score" }); // original state object untouched (pure function)
  });

  it("closes regardless of which surface was open", () => {
    expect(closePane()).toEqual(CLOSED_PANE_STATE);
    expect(isPaneOpen(closePane())).toBe(false);
  });

  it("closePane is idempotent", () => {
    expect(closePane()).toEqual(closePane());
  });

  for (const mode of ["sessions", "score", "diff", "workbench", "compare", "memory-editor"] as const) {
    it(`opens "${mode}" and reports it as open`, () => {
      const state = openPane(mode);
      expect(state.mode).toBe(mode);
      expect(isPaneOpen(state)).toBe(true);
    });
  }
});

describe("togglePane", () => {
  it("opens the surface when the pane is closed", () => {
    expect(togglePane(CLOSED_PANE_STATE, "compare")).toEqual({ mode: "compare" });
  });

  it("opens the surface when a different one is currently open", () => {
    const state: PaneControllerState = { mode: "score" };
    expect(togglePane(state, "workbench")).toEqual({ mode: "workbench" });
  });

  it("closes when toggling the surface that is already open", () => {
    const state: PaneControllerState = { mode: "memory-editor" };
    expect(togglePane(state, "memory-editor")).toEqual(CLOSED_PANE_STATE);
  });
});

describe("resolvePaneLayout", () => {
  it("docks at >=920px room and reports the topbar guard as satisfied (nothing to clear in dock mode)", () => {
    const layout = resolvePaneLayout(1440, null, 48, 0);
    expect(layout.mode).toBe("dock");
    expect(layout.clearsTopbar).toBe(true);
  });

  it("overlays below 920px room and checks the topbar guard for real", () => {
    const layout = resolvePaneLayout(600, null, 48, 48);
    expect(layout.mode).toBe("overlay");
    expect(layout.clearsTopbar).toBe(true);
  });

  it("flags an overlay that would cover the topbar's hamburger button (#834)", () => {
    const layout = resolvePaneLayout(600, null, 48, 10);
    expect(layout.mode).toBe("overlay");
    expect(layout.clearsTopbar).toBe(false);
  });

  it("honors a saved dock width via the underlying pane-split-store math", () => {
    const layout = resolvePaneLayout(1440, 500, 48, 0);
    expect(layout.mode).toBe("dock");
    expect(layout.panelWidth).toBe(500);
  });
});

describe("createPaneShortcutLayer", () => {
  function makeDeps(initial: PaneControllerState) {
    let state = initial;
    const close = vi.fn(() => {
      state = closePane();
    });
    return {
      deps: { getState: () => state, close },
      getState: () => state,
      close,
    };
  }

  it("registers under the \"side-pane\" layer id", () => {
    const { deps } = makeDeps(CLOSED_PANE_STATE);
    const layer = createPaneShortcutLayer(deps);
    expect(layer.id).toBe("side-pane");
  });

  it("is inactive while the pane is closed", () => {
    const { deps } = makeDeps(CLOSED_PANE_STATE);
    const layer = createPaneShortcutLayer(deps);
    expect(layer.isActive()).toBe(false);
  });

  it("is active while the pane is open", () => {
    const { deps } = makeDeps({ mode: "score" });
    const layer = createPaneShortcutLayer(deps);
    expect(layer.isActive()).toBe(true);
  });

  it("handles escape by closing the pane and reports handled", () => {
    const { deps, close } = makeDeps({ mode: "diff" });
    const layer = createPaneShortcutLayer(deps);
    const event = { key: "Escape", metaKey: false, ctrlKey: false, shiftKey: false, isComposing: false };
    const handled = layer.handle("escape", event);
    expect(handled).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("releases every other action untouched so lower-priority layers keep working", () => {
    const { deps, close } = makeDeps({ mode: "workbench" });
    const layer = createPaneShortcutLayer(deps);
    const event = { key: "3", metaKey: true, ctrlKey: false, shiftKey: false, isComposing: false };
    const releasedActions = [
      "submit",
      "shortcut-help",
      "toggle-sidebar",
      "command-palette",
      "new-session",
      "jump-session",
      "cycle-session",
      "none",
    ] as const;
    for (const action of releasedActions) {
      expect(layer.handle(action, event)).toBe(false);
    }
    expect(close).not.toHaveBeenCalled();
  });
});
