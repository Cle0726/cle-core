// Pure command-palette selection routing extracted from metre-app.ts (W0,
// K8-3 dispatch 12-07): maps a `<metre-command-palette>` selection between
// metre-app's own built-in live overlay actions and plain session jumps.
// Kept separate from command-palette.ts's fuzzy-match/ranking logic -- this
// module is about *what a selected id means to the live shell*, not about
// finding candidates.

import type { ActiveLiveOverlay } from "../metre-app/live-overlays.js";

export const PALETTE_ACTION_SHORTCUTS_HELP = "action:shortcuts-help";
export const PALETTE_ACTION_SETTINGS = "action:settings";
export const PALETTE_ACTION_EXPORT = "action:export";
export const PALETTE_ACTION_MEMORY = "action:memory";

export type CommandPaletteSelection =
  | { readonly kind: "open-overlay"; readonly overlay: Exclude<ActiveLiveOverlay, null> }
  | { readonly kind: "jump"; readonly key: string };

/** Routes a `<metre-command-palette>` selection between built-in live overlay
 * actions and session jumps. Pure and directly unit-testable. */
export function resolveCommandPaletteAction(commandId: string): CommandPaletteSelection {
  switch (commandId) {
    case PALETTE_ACTION_SHORTCUTS_HELP:
      return { kind: "open-overlay", overlay: "shortcuts-help" };
    case PALETTE_ACTION_SETTINGS:
      return { kind: "open-overlay", overlay: "settings" };
    case PALETTE_ACTION_EXPORT:
      return { kind: "open-overlay", overlay: "export" };
    case PALETTE_ACTION_MEMORY:
      return { kind: "open-overlay", overlay: "memory" };
    default:
      return { kind: "jump", key: commandId };
  }
}
