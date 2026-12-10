// Start the existing sidebar watcher after legacy deferred scripts expose domWatch.
// syncMoreButton is idempotent when the legacy layout also styles the native label.
import {
  startSideLayoutWatcher,
  type SideLayoutHandle,
  type SideLayoutWindow,
} from "../lib/side-layout/side-layout.ts";

const installed = new WeakSet<object>();

/**
 * Starts the side-layout watcher once per window. Returns a disposer, or
 * `null` when this window already has one.
 */
export function install(win: Window = window): SideLayoutHandle | null {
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
