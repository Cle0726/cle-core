/**
 * K6-6 model-name-util boot: non-destructively installs the native
 * `joinVersionDigits`/`normalizeLabel` pair under the legacy
 * `window.Pinkie.modelNameUtil` reading bridge.
 *
 * Mirrors `installTokenFormat`'s non-destructive namespace pattern: scripts
 * that still read `window.Pinkie.modelNameUtil.joinVersionDigits` /
 * `.normalizeLabel` keep working without
 * `ui/injections/laolao-model-name-util.js`. A foreign (legacy-injection)
 * value is never overwritten.
 *
 * Source: ui/injections/laolao-model-name-util.js
 */
import { joinVersionDigits, normalizeModelLabel } from "./model-display.ts";

export type PinkieModelNameUtil = Readonly<{
  joinVersionDigits: typeof joinVersionDigits;
  normalizeLabel: typeof normalizeModelLabel;
}>;

const MODEL_NAME_UTIL: PinkieModelNameUtil = Object.freeze({
  joinVersionDigits,
  normalizeLabel: normalizeModelLabel,
});

/**
 * Returns true when the native registry was installed, false when a foreign
 * `modelNameUtil` value (the legacy injection, or anything else) was already
 * present under `target.Pinkie`.
 */
export function installModelNameUtil(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): boolean {
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie !== null &&
    existingPinkie !== undefined &&
    typeof existingPinkie !== "object"
  ) {
    return false;
  }
  const pinkie: Record<string, unknown> =
    existingPinkie !== null && existingPinkie !== undefined
      ? (existingPinkie as Record<string, unknown>)
      : {};
  if (Object.hasOwn(pinkie, "modelNameUtil")) {
    return false;
  }
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  Object.defineProperty(pinkie, "modelNameUtil", {
    value: MODEL_NAME_UTIL,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  return true;
}
