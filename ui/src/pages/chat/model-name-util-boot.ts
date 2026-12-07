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
  // Unlike the sibling boot installers, this bridge must stay writable and
  // configurable: `ui/injections/laolao-model-name-util.js` carries no
  // presence guard and unconditionally runs `ns.modelNameUtil =
  // Object.freeze(...)` whenever it loads. On the real page the native
  // bundle installs first, so a locked-down (non-writable/non-configurable)
  // property here made that later plain assignment throw
  // `TypeError: Cannot assign to read only property 'modelNameUtil'` in
  // strict mode, breaking page load for every C7 reverse-test scenario. The
  // two implementations are behavior-matched, so letting the legacy script
  // overwrite the native bridge afterward is harmless.
  Object.defineProperty(pinkie, "modelNameUtil", {
    value: MODEL_NAME_UTIL,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return true;
}
