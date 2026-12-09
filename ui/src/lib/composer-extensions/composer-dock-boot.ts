/* K6 native boot for laolao-composer-dock.js. Publishes the shared composer
 * dock on the window so the run/work widgets can register their slots. When
 * another copy already owns the global, stay out of its way: never overwrite
 * it, and never tear down a dock this boot did not install. */

import { createComposerDock, mountComposerDock, type DockSlotKind } from "./dock.ts";

const GLOBAL_KEY = "__pinkieComposerDock";

type DockWindow = Window & Record<string, unknown>;

export interface InstallComposerDockOptions {
  win?: Window & Record<string, unknown>;
}

export interface PinkieComposerDockApi {
  track: (kind: DockSlotKind, el: HTMLElement | null, immediate?: boolean) => void;
  schedule: () => void;
}

export interface ComposerDockBootHandle {
  publicApi: Readonly<PinkieComposerDockApi>;
  dispose: () => void;
}

function resolveWindow(win?: DockWindow): DockWindow | null {
  if (win) {
    return win;
  }
  return typeof window === "undefined" ? null : (window as DockWindow);
}

/** Installs the composer dock and publishes its public API on
 * `window.__pinkieComposerDock`. Returns `null` when no window is available
 * or another dock already owns the global. */
export function installComposerDock(
  options?: InstallComposerDockOptions,
): ComposerDockBootHandle | null {
  const win = resolveWindow(options?.win);
  if (!win || win[GLOBAL_KEY]) {
    return null;
  }

  const dock = createComposerDock();
  const mount = mountComposerDock(dock, win);
  const publicApi = Object.freeze<PinkieComposerDockApi>({
    track: (kind, el, immediate) => dock.track(kind, el, immediate),
    schedule: () => dock.schedule(),
  });
  win[GLOBAL_KEY] = publicApi;

  let disposed = false;
  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    mount.dispose();
    dock.dispose();
    if (win && win[GLOBAL_KEY] === publicApi) {
      delete win[GLOBAL_KEY];
    }
  }

  return { publicApi, dispose };
}
