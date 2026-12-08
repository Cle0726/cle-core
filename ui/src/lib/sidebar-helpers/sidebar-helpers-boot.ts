/**
 * K6 sidebar helpers boot: publishes the pure helper modules ported from super-pinkie
 * `ui/injections/laolao-sidebar.js` on `window.Pinkie.sidebarHelpers`, one shared copy
 * for the sidebar (and its legacy injection while it still runs):
 *
 * - `paletteCommands` — command-palette session / project item shaping
 * - `sessionArchive`  — archive-with-running-children prompt copy and choices
 * - `projectNaming`   — unique project / session / placement names, folder matching
 * - `state`           — per-mode sidebar state storage, legacy migration, lookups
 * - `tooltip`         — tooltip placement and truncation checks
 *
 * Pure JS: no DOM access, listeners or timers. Idempotent, keeps every other
 * `window.Pinkie` key, and inert when something else already owns `sidebarHelpers`.
 */
import * as paletteCommands from "../palette-sidebar-commands/shaping.ts";
import * as sessionArchive from "../session-archive/choice.ts";
import * as projectNaming from "../sidebar-project-naming/naming.ts";
import * as state from "../sidebar-state/state.ts";
import * as tooltip from "../sidebar-tooltip/geometry.ts";

export type SidebarHelpers = Readonly<{
  paletteCommands: Readonly<typeof paletteCommands>;
  sessionArchive: Readonly<typeof sessionArchive>;
  projectNaming: Readonly<typeof projectNaming>;
  state: Readonly<typeof state>;
  tooltip: Readonly<typeof tooltip>;
}>;

type HelpersTarget = { Pinkie?: unknown };

export const SIDEBAR_HELPERS: SidebarHelpers = Object.freeze({
  paletteCommands: Object.freeze({ ...paletteCommands }),
  sessionArchive: Object.freeze({ ...sessionArchive }),
  projectNaming: Object.freeze({ ...projectNaming }),
  state: Object.freeze({ ...state }),
  tooltip: Object.freeze({ ...tooltip }),
});

/** Publishes `Pinkie.sidebarHelpers`. Returns it, or null when `Pinkie` is unusable or owned elsewhere. */
export function installSidebarHelpers(
  win: HelpersTarget = window as unknown as HelpersTarget,
): SidebarHelpers | null {
  const existing = win.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing ?? {}) as Record<string, unknown>;
  if (Object.hasOwn(pinkie, "sidebarHelpers")) {
    return pinkie.sidebarHelpers === SIDEBAR_HELPERS ? SIDEBAR_HELPERS : null;
  }
  if (!Object.isExtensible(pinkie)) {
    return null;
  }
  if (pinkie !== existing) {
    win.Pinkie = pinkie;
  }
  Object.defineProperty(pinkie, "sidebarHelpers", {
    value: SIDEBAR_HELPERS,
    enumerable: true,
    configurable: true,
  });
  return SIDEBAR_HELPERS;
}
