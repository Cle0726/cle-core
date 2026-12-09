/**
 * K6 metre-skin boot: native replacement for the JS half of super-pinkie
 * `ui/injections/laolao-metre-skin.js`. The 283 KB `laolao-metre-skin.css`
 * has no native counterpart yet and still ships from the injection.
 *
 * Starts the explicit-DI controller from `./metre-skin.ts` (decorative
 * stylesheet toggling, popover placement, tempo marks, title-hover pause,
 * "碧琪" -> "Metre" wording, startup splash guess) against the real window.
 * `main.ts` calls it right after the night boot, the earliest native slot,
 * the same timing night-mode accepted for its before-first-paint work.
 *
 * Contract kept for not-yet-migrated readers: `window.__pinkieMetreShowsText`
 * (read by `laolao-sidebar.js`). It is an accessor with a no-op setter, so a
 * late legacy assignment is ignored instead of throwing. The legacy guard name
 * `__pinkieMetreSkin` is held the same way (no readers; an existing name, not a
 * new global), so a legacy injection that runs after this module stays inert.
 * `__pinkieMetreWords` has no readers and is not republished.
 *
 * Tempo marks, the word-rewrite scopes and the window title observe through the
 * shared `Pinkie.domWatch`, read on every call. This boot runs before
 * `installDomWatch()` in main.ts, so until that is published the same native
 * `dom-watch.ts` module is used directly; none of them is a private observer.
 *
 * Inert when the legacy injection already ran (it loads synchronously in
 * <head>, before this module, and owns `__pinkieMetreSkin` /
 * `__pinkieMetreWords` / `__pinkieMetreShowsText`) and on a repeated boot.
 */
import {
  createObserver as createDomObserver,
  watch as watchDom,
  type DomWatchEnv,
} from "../dom-watch/dom-watch.ts";
import {
  createMetreSkin,
  showsOwnText,
  type DomWatchObserver,
  type MetreSkinController,
} from "./metre-skin.ts";

export const METRE_SHOWS_TEXT_GLOBAL = "__pinkieMetreShowsText";

const LEGACY_SKIN_GLOBAL = "__pinkieMetreSkin";
const NATIVE_SKIN_MARK = Object.freeze({ native: true });

const OWNER_GLOBALS = [LEGACY_SKIN_GLOBAL, "__pinkieMetreWords", METRE_SHOWS_TEXT_GLOBAL];

/** The part of `Pinkie.domWatch` the skin uses. */
interface SharedDomWatch {
  createObserver?: (callback: MutationCallback) => DomWatchObserver | null | undefined;
  watch?: (selector: string, handler: () => void) => { disconnect(): void } | null | undefined;
}

/**
 * Starts the native Metre skin. Returns its controller, or null when there is
 * no DOM, the legacy injection owns the skin, or it is already installed.
 */
export function installMetreSkin(
  target: Window = globalThis as unknown as Window,
): MetreSkinController | null {
  const doc = target.document;
  const win = target as Window & typeof globalThis;
  if (!doc?.documentElement || typeof win.MutationObserver !== "function") {
    return null;
  }
  if (OWNER_GLOBALS.some((name) => Object.hasOwn(target, name))) {
    return null;
  }
  const shared = (): SharedDomWatch | null | undefined =>
    (target as unknown as { Pinkie?: { domWatch?: SharedDomWatch } | null }).Pinkie?.domWatch;
  const env: DomWatchEnv = {
    doc,
    MutationObserverCtor: win.MutationObserver,
    requestAnimationFrame:
      typeof target.requestAnimationFrame === "function"
        ? (callback) => target.requestAnimationFrame(callback)
        : undefined,
  };
  const controller = createMetreSkin({
    doc,
    win,
    now: () => Date.now(),
    setTimeout: ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      target.setTimeout(handler, timeout, ...args)) as unknown as typeof setTimeout,
    clearTimeout: ((id?: number) => target.clearTimeout(id)) as unknown as typeof clearTimeout,
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      typeof target.requestAnimationFrame === "function"
        ? target.requestAnimationFrame(callback)
        : target.setTimeout(() => callback(Date.now()), 16),
    createObserver: (callback) =>
      shared()?.createObserver?.(callback) ?? createDomObserver(callback, env),
    watch: (selector, handler) =>
      shared()?.watch?.(selector, handler) ?? watchDom(selector, handler, {}, env),
  });
  controller.start();
  Object.defineProperty(target, METRE_SHOWS_TEXT_GLOBAL, {
    get: () => showsOwnText,
    set: () => {},
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(target, LEGACY_SKIN_GLOBAL, {
    get: () => NATIVE_SKIN_MARK,
    set: () => {},
    enumerable: true,
    configurable: true,
  });
  return controller;
}
