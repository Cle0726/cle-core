// Layer-4 contract for ShortcutRouter: "workbench code editor / terminal"
// (K8-3-FRONTEND-DESIGN.md Section 4, table row 4). While focus sits inside
// the workbench (an editor pane or the embedded terminal), this layer
// claims Escape, Enter, "?" and Cmd/Ctrl+B for its own behavior;
// Cmd/Ctrl+K is claimed only when the injected focus policy says to keep it
// local, and digit keys (jump-session) are always released so the main
// workspace's "jump to Nth session" shortcut keeps working even while a
// workbench tab has focus.
//
// This module owns no DOM: every behavior is injected so the guard stays
// pure and testable under Node.

import type {
  ShortcutAction,
  ShortcutKeyEvent,
  ShortcutLayerDescriptor,
} from "../../a11y/shortcut-router.js";

export interface WorkbenchShortcutGuardDeps {
  isWorkbenchFocused(): boolean;
  allowCommandPaletteFromWorkbench(): boolean;
  handleEscape(): void;
  handleSubmit(): void;
  toggleOwnSidePanel(): void;
}

export function createWorkbenchShortcutGuard(
  deps: WorkbenchShortcutGuardDeps,
): ShortcutLayerDescriptor {
  return {
    id: "workbench",
    isActive: () => deps.isWorkbenchFocused(),
    handle: (action: ShortcutAction, _event: ShortcutKeyEvent): boolean => handleAction(deps, action),
  };
}

function handleAction(deps: WorkbenchShortcutGuardDeps, action: ShortcutAction): boolean {
  switch (action) {
    case "escape":
      deps.handleEscape();
      return true;
    case "submit":
      deps.handleSubmit();
      return true;
    case "shortcut-help":
      return true;
    case "toggle-sidebar":
      deps.toggleOwnSidePanel();
      return true;
    case "command-palette":
      return deps.allowCommandPaletteFromWorkbench();
    case "jump-session":
      return false;
    default:
      return false;
  }
}
