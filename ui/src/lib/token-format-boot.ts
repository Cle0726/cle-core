/**
 * K6-17 token-format boot: non-destructively installs the frozen formatting
 * API under `window.Pinkie.tokenFormat`, matching the injection's reading
 * bridge. A foreign legacy value is never overwritten.
 */
import { TOKEN_FORMAT } from "./token-format.ts";

export function installTokenFormat(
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
  if (Object.hasOwn(pinkie, "tokenFormat")) {
    return false;
  }
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  Object.defineProperty(pinkie, "tokenFormat", {
    value: TOKEN_FORMAT,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  return true;
}
