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
 * `window.__pinkieSidebarAutohide`. In the Pinkie index.html the entry module
 * sits in the head's native-assets slot, *before* the injection's `defer`
 * script, so module and defer scripts run in document order and this module
 * runs first. The flag is therefore only read once every deferred script has
 * run: at `DOMContentLoaded` (window `load` as a fallback when this module
 * runs after it), or at once when the document is already `complete`.
 * `readyState === "interactive"` is not enough: the entry module already sees
 * it while the injection is still queued. This boot only reads that flag; it
 * never writes it.
 *
 * The Pinkie index.html loads the entry as `assets/index-*.js?v=…` while the
 * lazy page chunks import `./index-*.js` without the query, so the entry
 * module is evaluated a second time once a page chunk loads. A module-level
 * guard alone would then start a second controller (two edge handles), so the
 * running boot is also kept on the window in the realm-wide
 * `Symbol.for("pinkie.sidebarAutohide.boot")` slot that every copy shares.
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
/** Realm-wide window slot for the running boot, shared by every copy of this module. */
export const SIDEBAR_AUTOHIDE_BOOT_KEY = Symbol.for("pinkie.sidebarAutohide.boot");

export interface SidebarAutohideBootOptions {
  doc?: Document;
  win?: SidebarAutohideWindow & Record<string, unknown>;
  poll?: (handler: () => void, ms: number) => TimerHandle;
}

export interface SidebarAutohideBoot {
  /** The running controller; null until the start decision and after stop(). */
  readonly controller: SidebarAutohideController | null;
  stop: () => void;
}

let installed: SidebarAutohideBoot | null = null;

function sharedBoot(win: object): SidebarAutohideBoot | null {
  const value: unknown = Reflect.get(win, SIDEBAR_AUTOHIDE_BOOT_KEY);
  return typeof value === "object" && value !== null ? (value as SidebarAutohideBoot) : null;
}

function release(win: object, boot: SidebarAutohideBoot): void {
  if (installed === boot) {
    installed = null;
  }
  if (Reflect.get(win, SIDEBAR_AUTOHIDE_BOOT_KEY) === boot) {
    Reflect.deleteProperty(win, SIDEBAR_AUTOHIDE_BOOT_KEY);
  }
}

/**
 * Returns the boot: running, or still waiting for the deferred scripts (its
 * `controller` is null until then). Null when the document is already
 * `complete` and the legacy injection owns the sidebar.
 */
export function installSidebarAutohide(
  options: SidebarAutohideBootOptions = {},
): SidebarAutohideBoot | null {
  if (installed) {
    return installed;
  }
  const doc = options.doc ?? document;
  const win = options.win ?? (window as unknown as SidebarAutohideWindow & Record<string, unknown>);
  const shared = sharedBoot(win);
  if (shared) {
    return shared;
  }
  let controller: SidebarAutohideController | null = null;
  let timer: TimerHandle | null = null;
  let decided = false;

  const unlisten = (): void => {
    doc.removeEventListener("DOMContentLoaded", decide);
    win.removeEventListener("load", decide);
  };
  function decide(): void {
    if (decided) {
      return;
    }
    decided = true;
    unlisten();
    if (win[LEGACY_SIDEBAR_AUTOHIDE_FLAG]) {
      release(win, boot);
      return;
    }
    const running = createSidebarAutohideController({ doc, win });
    controller = running;
    const reconcile = (): void => running.reconcile();
    timer = (options.poll ?? poll)(reconcile, SIDEBAR_AUTOHIDE_POLL_MS);
    reconcile();
  }

  const boot: SidebarAutohideBoot = {
    get controller() {
      return controller;
    },
    stop() {
      decided = true;
      unlisten();
      timer?.stop();
      timer = null;
      controller?.destroy();
      controller = null;
      release(win, boot);
    },
  };
  installed = boot;
  Object.defineProperty(win, SIDEBAR_AUTOHIDE_BOOT_KEY, {
    configurable: true,
    writable: true,
    value: boot,
  });
  if (doc.readyState === "complete") {
    decide();
    return installed;
  }
  doc.addEventListener("DOMContentLoaded", decide, { once: true });
  win.addEventListener("load", decide, { once: true });
  return boot;
}
