/**
 * K6 metre-stagefx boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-stagefx.js` (Metre's whole-page moments).
 *
 * Publishes `window.PinkieMetreStage = {turn, lights, melody, lowStaff, finishLine}`, the
 * contract the Metre scripts call at the moment itself:
 * `laolao-metre-home.js` (`turn` on session switch, `lights` on entering
 * home, `melody` / `finishLine` on the onboarding line) and `laolao-metre-backdrop.js`
 * (`lowStaff` when the home strip is shorter than 180px). Wires the typed
 * `createMetreStageFx` module (#219) to the real window / document; nothing is
 * drawn, observed or timed until one of them is called. Inert when a legacy
 * injection already owns `window.PinkieMetreStage`; the injection itself bails
 * out the same way when this bridge got there first.
 */
import { createMetreStageFx, isReducedMotionDefault, type MetreStageFx } from "./metre-stagefx.ts";

type MetreStageTarget = Record<string, unknown> & { document?: Document };

const GLOBAL_KEY = "PinkieMetreStage";

/** Installs the stage-FX bridge. Returns it, or null (no document / legacy owns it). */
export function installMetreStageFx(
  target: MetreStageTarget = globalThis as unknown as MetreStageTarget,
): MetreStageFx | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, GLOBAL_KEY)) {
    return null;
  }
  const win = target as unknown as Window;
  const stage = Object.freeze(
    createMetreStageFx({
      document: doc,
      window: win,
      // Same test as the injection's `reduced()`: Pinkie's own switch or the system setting.
      // The module's default only reads the media query.
      isReducedMotion: () =>
        doc.documentElement.hasAttribute("data-pinkie-reduce-motion") ||
        isReducedMotionDefault(win),
    }),
  );
  Object.defineProperty(target, GLOBAL_KEY, {
    value: stage,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  return stage;
}
