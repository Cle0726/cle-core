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
 * late legacy assignment is ignored instead of throwing. `__pinkieMetreSkin`
 * and `__pinkieMetreWords` have no readers and are not republished.
 *
 * Inert when the legacy injection already ran (it loads synchronously in
 * <head>, before this module, and owns `__pinkieMetreSkin` /
 * `__pinkieMetreWords` / `__pinkieMetreShowsText`) and on a repeated boot.
 */
import { createMetreSkin, showsOwnText, type MetreSkinController } from "./metre-skin.ts";

export const METRE_SHOWS_TEXT_GLOBAL = "__pinkieMetreShowsText";

const OWNER_GLOBALS = ["__pinkieMetreSkin", "__pinkieMetreWords", METRE_SHOWS_TEXT_GLOBAL];

/**
 * Starts the native Metre skin. Returns its controller, or null when there is
 * no DOM, the legacy injection owns the skin, or it is already installed.
 */
export function installMetreSkin(
  target: Window = globalThis as unknown as Window,
): MetreSkinController | null {
  const doc = target.document;
  if (!doc?.documentElement || typeof target.MutationObserver !== "function") {
    return null;
  }
  if (OWNER_GLOBALS.some((name) => Object.hasOwn(target, name))) {
    return null;
  }
  const controller = createMetreSkin({
    doc,
    win: target,
    now: () => Date.now(),
    setTimeout: ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      target.setTimeout(handler, timeout, ...args)) as unknown as typeof setTimeout,
    clearTimeout: ((id?: number) => target.clearTimeout(id)) as unknown as typeof clearTimeout,
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      typeof target.requestAnimationFrame === "function"
        ? target.requestAnimationFrame(callback)
        : target.setTimeout(() => callback(Date.now()), 16),
  });
  controller.start();
  Object.defineProperty(target, METRE_SHOWS_TEXT_GLOBAL, {
    get: () => showsOwnText,
    set: () => {},
    enumerable: true,
    configurable: true,
  });
  return controller;
}
