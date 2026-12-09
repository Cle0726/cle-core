/**
 * K6 cle-signature boot: native replacement for super-pinkie
 * `ui/injections/laolao-cle-signature.js` (the 「C.le.」 signature glyph geometry
 * shared by the signature and its particles).
 *
 * Publishes `CLE_SIGNATURE` from signature-geometry.ts as `window.CleSignature`
 * (`view / skew / strokes / outline / centerline / width`, the legacy contract)
 * and `window.Pinkie.cleSignature`. Pure geometry: nothing touches the DOM at boot.
 *
 * Coexistence holds in both load orders. When the legacy injection ran first
 * (an own `CleSignature` exists) this boot yields. When this boot runs first,
 * `CleSignature` is a non-configurable accessor with a no-op setter, so the
 * injection's later `window.CleSignature = {...}` is ignored without throwing,
 * even in strict mode.
 */
import { CLE_SIGNATURE, type CleSignatureGeometry } from "./signature-geometry.ts";

type SignatureTarget = Record<string, unknown>;

export interface InstallCleSignatureOptions {
  target?: SignatureTarget;
}

const LEGACY_KEY = "CleSignature";

/** Installs the geometry. Returns it, or null when a legacy injection already owns it. */
export function installCleSignature(
  options: InstallCleSignatureOptions = {},
): CleSignatureGeometry | null {
  const target = options.target ?? (globalThis as unknown as SignatureTarget);
  if (Object.hasOwn(target, LEGACY_KEY)) {
    return null;
  }
  const api = CLE_SIGNATURE;
  Object.defineProperty(target, LEGACY_KEY, {
    get: () => api,
    set: () => undefined,
    enumerable: true,
    configurable: false,
  });
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing === null || existing === undefined || typeof existing === "object") {
    const pinkie = existing ?? {};
    if (pinkie !== existing) {
      target.Pinkie = pinkie;
    }
    if (!Object.hasOwn(pinkie, "cleSignature")) {
      Object.defineProperty(pinkie, "cleSignature", {
        value: api,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return api;
}
