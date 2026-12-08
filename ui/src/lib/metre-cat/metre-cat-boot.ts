/**
 * K6 metre-cat boot: native replacement for the cat body of super-pinkie
 * `ui/injections/laolao-metre-cat.js` (+ `laolao-metre-cat-frames.js`, `.css`):
 * the pixel cat perched on the composer's top-right edge, Metre mode only.
 *
 * Starts `createMetreCat` (listens for `pinkie:run-view` etc. on window) and
 * publishes nothing on `window`. Inert when the legacy injection already ran
 * (it leaves its legacy global behind) so the two never both draw a cat.
 * The memory chip (`pinkie.metre.memory`) is not part of this boot.
 * Styles live in `ui/src/styles/metre-cat.css` (imported from `ui/src/styles.css`).
 */
import { createMetreCat, type MetreCatController } from "./metre-cat-controller.ts";

type CatTarget = Record<string, unknown> & { document?: Document };

const LEGACY_KEY = "__pinkieMetreCat";

/** Installs the perched cat. Returns the controller, or null (no document / legacy owns it). */
export function installMetreCat(
  target: CatTarget = globalThis as unknown as CatTarget,
): MetreCatController | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  if (target[LEGACY_KEY] !== undefined) {
    return null;
  }
  const win = target as unknown as Window;
  const controller = createMetreCat({
    doc,
    win,
    now: () => Date.now(),
    random: () => Math.random(),
    setTimeout: (handler, timeout) => win.setTimeout(handler, timeout),
    clearTimeout: (id) => win.clearTimeout(id),
  });
  controller.start();
  return controller;
}
