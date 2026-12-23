/**
 * Existing `LaolaoMetreCat` compatibility contract for deferred legacy cat.js.
 * Publish before that consumer runs; the original frames injection assigns
 * unconditionally, so leave the property writable and never replace an owner.
 */
import { ACTS, HEAD, OUTLINE, PALETTE, SIZE, STATES, draw } from "./metre-cat-frames.ts";

const KEY = "LaolaoMetreCat";

type CatFramesBridge = {
  SIZE: typeof SIZE;
  PALETTE: typeof PALETTE;
  OUTLINE: typeof OUTLINE;
  STATES: typeof STATES;
  ACTS: typeof ACTS;
  HEAD: typeof HEAD;
  draw: typeof draw;
};

export function installMetreCatFrames(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): CatFramesBridge | null {
  if (Object.hasOwn(target, KEY)) {
    return null;
  }
  // The legacy consumers read the frame tables. Keep their mutable copy
  // isolated from the native sprite cache and frame selection logic.
  const bridge = {
    ...structuredClone({ SIZE, PALETTE, OUTLINE, STATES, ACTS, HEAD }),
    draw,
  };
  Object.defineProperty(target, KEY, {
    value: bridge,
    writable: true,
    configurable: true,
    enumerable: true,
  });
  return bridge;
}
