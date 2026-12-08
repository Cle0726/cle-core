/**
 * K6 side-layout boot: wires the already-migrated `startSideLayoutWatcher()`
 * (#152, ./side-layout.ts) into the running app instead of adding a second
 * implementation. Its stylesheet, `styles/side-layout.css` (same rules as
 * laolao-side-layout.css minus `!important`), is imported from styles.css.
 *
 * The legacy laolao-side-layout.js publishes no global and has no guard, so
 * there is nothing to yield to: when both run, `syncMoreButton()` is
 * idempotent (it only adds a class and `type="button"` to the native "更多"
 * label and drops stray copies), and each watcher only schedules that one
 * rAF-coalesced sync.
 *
 * Timing matches the injection: it started at DOMContentLoaded (or at once
 * when the document was already parsed). main.ts runs before
 * DOMContentLoaded, when the sidebar nav may not be rendered yet, so this
 * waits for DOMContentLoaded, falls back to `load` when it already fired,
 * and starts at once only when the document is complete. The shared
 * `Pinkie.domWatch.createObserver` is read at that moment, as the injection
 * did. No timers, no observer of its own, no global.
 */
import {
  startSideLayoutWatcher,
  type SideLayoutHandle,
  type SideLayoutWindow,
} from "./side-layout.ts";

const installed = new WeakSet<object>();

/**
 * Starts the side-layout watcher once per window. Returns a disposer, or
 * `null` when this window already has one.
 */
export function installSideLayout(win: Window = window): SideLayoutHandle | null {
  if (installed.has(win)) {
    return null;
  }
  installed.add(win);
  const doc = win.document;
  let handle: SideLayoutHandle | null = null;
  let disposed = false;

  const start = (): void => {
    doc.removeEventListener("DOMContentLoaded", start);
    win.removeEventListener("load", start);
    if (handle || disposed) {
      return;
    }
    handle = startSideLayoutWatcher(win as unknown as SideLayoutWindow);
  };

  if (doc.readyState === "complete") {
    start();
  } else {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
    win.addEventListener("load", start, { once: true });
  }

  return {
    dispose(): void {
      disposed = true;
      doc.removeEventListener("DOMContentLoaded", start);
      win.removeEventListener("load", start);
      handle?.dispose();
    },
  };
}
