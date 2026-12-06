// Unified right-side pane controller (K8-3 layer-5 assembly).
// Consolidates the independently-shipped right-pane surfaces -- sub-sessions
// (components/panes/all-sessions-store.ts), the K8-4 score (components/panes/
// score-store.ts), diff review (components/diff/), the workbench
// (components/workbench/), side-by-side answer compare (components/compare/)
// and the memory editor (components/memory-editor/) -- behind a single pure
// state controller that owns exactly one thing: which of those surfaces
// currently occupies the single right-hand pane, plus the #834 split/overlay
// geometry and the "side-pane" Esc-layer contract that make that occupancy
// consistent with the rest of the shell.
//
// This module owns no DOM and references no other components/** source --
// every input it needs (room width, saved panel width, topbar height) is
// injected, and every behavior it exposes (a ShortcutLayerDescriptor) is a
// plain descriptor the host wires into ShortcutRouter itself. No window./
// document. globals, no third-party brand names, zero re-implementation of
// pane-split-store's layout math -- it is imported and reused as-is.

import {
  computeSplitLayout,
  isOverlayClearOfTopbar,
  type SplitLayout,
} from "../components/panes/pane-split-store.ts";
import type {
  ShortcutAction,
  ShortcutKeyEvent,
  ShortcutLayerDescriptor,
} from "../a11y/shortcut-router.js";

/**
 * The six right-pane surfaces this controller arbitrates between, matching
 * K8-3-FRONTEND-DESIGN.md's PR-2/PR-3/PR-4 component territories 1:1. There
 * is intentionally no catch-all/"custom" variant -- a seventh surface needs
 * its own named addition here, not a stringly-typed escape hatch.
 */
export type PaneMode = "sessions" | "score" | "diff" | "workbench" | "compare" | "memory-editor";

export interface PaneControllerState {
  /** The surface currently shown in the pane, or null when the pane is closed. */
  readonly mode: PaneMode | null;
}

export const CLOSED_PANE_STATE: PaneControllerState = { mode: null };

/** Whether the pane is currently showing anything at all. */
export function isPaneOpen(state: PaneControllerState): boolean {
  return state.mode !== null;
}

/**
 * Opens `mode`, replacing whatever was shown before in one step -- switching
 * from one surface to another never passes through a closed intermediate
 * state, so a host driving this never has to special-case "already open,
 * just change mode" versus "opening from closed": both are this one call.
 */
export function openPane(mode: PaneMode): PaneControllerState {
  return { mode };
}

/** Closes the pane regardless of which surface was showing. Idempotent. */
export function closePane(): PaneControllerState {
  return CLOSED_PANE_STATE;
}

/**
 * Opens `mode` if the pane is closed or showing a different surface; closes
 * it if `mode` is already the one showing. Mirrors the common "click the
 * same nav item again to collapse it" affordance without the host needing
 * to read current state itself first.
 */
export function togglePane(state: PaneControllerState, mode: PaneMode): PaneControllerState {
  return state.mode === mode ? closePane() : openPane(mode);
}

/**
 * The #834 split/overlay geometry for the pane, reusing pane-split-store's
 * layout math verbatim. `topbarHeight`/`overlayInsetTop` are only
 * meaningful in "overlay" mode; dock mode has no overlay to clear, so the
 * guard is reported as satisfied (true) in that case -- there is nothing it
 * could violate.
 */
export interface PaneLayout extends SplitLayout {
  readonly clearsTopbar: boolean;
}

export function resolvePaneLayout(
  room: number,
  savedWidth: number | null,
  topbarHeight: number,
  overlayInsetTop: number,
): PaneLayout {
  const layout = computeSplitLayout(room, savedWidth);
  const clearsTopbar =
    layout.mode === "overlay" ? isOverlayClearOfTopbar(topbarHeight, overlayInsetTop) : true;
  return { ...layout, clearsTopbar };
}

export interface PaneControllerDeps {
  getState(): PaneControllerState;
  close(): void;
}

/**
 * Registers the pane as the "side-pane" ShortcutRouter layer (priority 7 of
 * 8 in shortcut-router.ts's SHORTCUT_LAYER_PRIORITY): active only while the
 * pane is open, and claims only Escape (closes the pane). Every other
 * action is released untouched so lower-priority "workspace" shortcuts
 * (jump-session, cycle-session, etc.) keep working while the pane is open,
 * and higher-priority layers (workbench, inline-edit, assist, overlay,
 * lock-or-modal) still win arbitration first when they are also active --
 * this descriptor does not know or care about them, the router's priority
 * order already guarantees it is asked last.
 */
export function createPaneShortcutLayer(deps: PaneControllerDeps): ShortcutLayerDescriptor {
  return {
    id: "side-pane",
    isActive: () => isPaneOpen(deps.getState()),
    handle: (action: ShortcutAction, _event: ShortcutKeyEvent): boolean => {
      if (action === "escape") {
        deps.close();
        return true;
      }
      return false;
    },
  };
}
