/**
 * K6 sidebar-autohide boot: native replacement for super-pinkie
 * `ui/injections/laolao-sidebar-autohide.js`.
 *
 * Starts the typed controller from `sidebar-autohide.ts` (#160) and keeps it
 * reconciled the way the injection did: once at start, then every 350ms
 * through the shared dom-watch poll (no MutationObserver). Styles live in
 * `ui/src/styles/sidebar-autohide.css`.
 *
 * Inert while the legacy injection is loaded: it marks itself with
 * `window.__pinkieSidebarAutohide`, and its `defer` script in the head runs
 * before this module (`main.ts` is the last script in index.html). This boot
 * only reads that flag; it never writes a window global.
 */
import { poll, type TimerHandle } from "../dom-watch/index.ts";
import {
  createSidebarAutohideController,
  type SidebarAutohideController,
  type SidebarAutohideWindow,
} from "./sidebar-autohide.ts";

export const SIDEBAR_AUTOHIDE_POLL_MS = 350;
/** Flag the legacy injection sets on window (read only, never written here). */
export const LEGACY_SIDEBAR_AUTOHIDE_FLAG = "__pinkieSidebarAutohide";

export interface SidebarAutohideBootOptions {
  doc?: Document;
  win?: SidebarAutohideWindow & Record<string, unknown>;
  poll?: (handler: () => void, ms: number) => TimerHandle;
}

export interface SidebarAutohideBoot {
  controller: SidebarAutohideController;
  stop: () => void;
}

let installed: SidebarAutohideBoot | null = null;

/** Returns the running boot, or null when the legacy injection owns the sidebar. */
export function installSidebarAutohide(
  options: SidebarAutohideBootOptions = {},
): SidebarAutohideBoot | null {
  if (installed) {
    return installed;
  }
  const doc = options.doc ?? document;
  const win = options.win ?? (window as unknown as SidebarAutohideWindow & Record<string, unknown>);
  if (win[LEGACY_SIDEBAR_AUTOHIDE_FLAG]) {
    return null;
  }
  const controller = createSidebarAutohideController({ doc, win });
  const reconcile = (): void => controller.reconcile();
  const timer = (options.poll ?? poll)(reconcile, SIDEBAR_AUTOHIDE_POLL_MS);
  const onReady = (): void => reconcile();
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    reconcile();
  }
  const boot: SidebarAutohideBoot = {
    controller,
    stop() {
      timer.stop();
      doc.removeEventListener("DOMContentLoaded", onReady);
      controller.destroy();
      if (installed === boot) {
        installed = null;
      }
    },
  };
  installed = boot;
  return boot;
}
