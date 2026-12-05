/**
 * K6-17 icons boot: non-destructively installs the native frozen icon registry
 * under the legacy `window.PinkieIcons` reading bridge.
 *
 * Many legacy injections read `window.PinkieIcons.markup/node/names` at render
 * time. Installing the native value only when absent preserves that contract
 * and never clobbers a real legacy value loaded earlier.
 */
import { PINKIE_ICONS } from "./pinkie-icons.ts";

/**
 * Returns true when the native registry was installed, false when a foreign
 * `PinkieIcons` value was already present.
 */
export function installPinkieIcons(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): boolean {
  if (Object.hasOwn(target, "PinkieIcons")) {
    return false;
  }
  Object.defineProperty(target, "PinkieIcons", {
    value: PINKIE_ICONS,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  return true;
}
