/**
 * K6 metre-transition boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-transition.js` (Metre's pixel count-in cover).
 *
 * Publishes `window.PinkieMetreTransition = {play, leave}`, the contract
 * `laolao-mode-switcher` calls when it enters Metre (`play()`) and when it
 * leaves Metre for another mode (`leave(to)`). Wires the typed
 * `createMetreTransition` module (#233) to the real window / document; nothing
 * is drawn and no listener is added until the switcher calls it. Inert when a
 * legacy injection already owns `window.PinkieMetreTransition`; the injection
 * itself bails out the same way when this bridge got there first.
 */
import { createMetreTransition, type MetreTransition } from "./metre-transition.ts";

type MetreTransitionTarget = Record<string, unknown> & { document?: Document };

const GLOBAL_KEY = "PinkieMetreTransition";

/** Installs the transition bridge. Returns it, or null (no document / legacy owns it). */
export function installMetreTransition(
  target: MetreTransitionTarget = globalThis as unknown as MetreTransitionTarget,
): MetreTransition | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, GLOBAL_KEY)) {
    return null;
  }
  const transition = createMetreTransition({ win: target as unknown as Window, doc });
  Object.defineProperty(target, GLOBAL_KEY, {
    value: transition,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  return transition;
}
