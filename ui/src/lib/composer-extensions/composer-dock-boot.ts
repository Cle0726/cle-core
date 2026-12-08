/**
 * K6 composer-dock boot: native replacement for super-pinkie
 * `ui/injections/laolao-composer-dock.js`.
 *
 * Starts the shared composer slot controller from `./dock.ts` (the run-status
 * bar and the deep-think work widget sit in one reserved slot above the input)
 * and wires its window signals (resize, session switch, mode change) through
 * `mountComposerDock`.
 *
 * `laolao-run-status.js` and `laolao-deep-think.js` still call
 * `window.__pinkieComposerDock.track(kind, el, immediate)` / `.schedule()`, so
 * the handle is published under that existing name (not a new global) as a
 * getter with a no-op setter. The native entry module runs before the deferred
 * injections, so when native installs first the legacy injection's own
 * `if (window.__pinkieComposerDock) return;` keeps it inert. A slot that is
 * already owned (legacy injection loaded first) is never overwritten.
 *
 * Source: ui/injections/laolao-composer-dock.js
 */
import {
  createComposerDock,
  mountComposerDock,
  type ComposerDockHandle,
  type DockSlotKind,
} from "./dock.ts";

export const COMPOSER_DOCK_SLOT = "__pinkieComposerDock";

/** The contract the legacy run-status / deep-think injections call. */
export interface ComposerDockBridge {
  track(kind: DockSlotKind, el: HTMLElement | null, immediate?: boolean): void;
  schedule(): void;
}

export interface ComposerDockBoot {
  bridge: ComposerDockBridge;
  dock: ComposerDockHandle;
  dispose(): void;
}

type DockTarget = Window & Record<string, unknown>;

/**
 * Installs the native dock, or returns null when `__pinkieComposerDock` is
 * already owned (or there is no document).
 */
export function installComposerDock(
  target: DockTarget = globalThis as unknown as DockTarget,
): ComposerDockBoot | null {
  if (!target.document || target[COMPOSER_DOCK_SLOT] != null) {
    return null;
  }
  const dock = createComposerDock();
  const bridge: ComposerDockBridge = Object.freeze({
    track: (kind: DockSlotKind, el: HTMLElement | null, immediate?: boolean) =>
      dock.track(kind, el, immediate),
    schedule: () => dock.schedule(),
  });
  Object.defineProperty(target, COMPOSER_DOCK_SLOT, {
    configurable: true,
    enumerable: false,
    get: () => bridge,
    set: () => {},
  });
  const mounted = mountComposerDock(dock, target);
  let disposed = false;
  return {
    bridge,
    dock,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      mounted.dispose();
      dock.dispose();
      if (target[COMPOSER_DOCK_SLOT] === bridge) {
        delete target[COMPOSER_DOCK_SLOT];
      }
    },
  };
}
