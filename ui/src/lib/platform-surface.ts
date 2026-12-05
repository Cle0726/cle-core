/**
 * K6-17 platform-surface: pure WebGL renderer classification migrated from
 * super-pinkie `ui/injections/laolao-platform-surface.js` (20 lines).
 *
 * The injection probes WebGL once for rendering diagnostics, classifies
 * software renderers, and always keeps full visuals (`lite: false`). The
 * probe itself touches `document.createElement("canvas")`, so only the pure
 * classification lives here; a boot installer can call it with a renderer
 * string and preserve the read-only `window.__pinkieSurface` bridge.
 *
 * No DOM reads/writes at import time, no CSS, no window globals defined here.
 */

/** The retired lite-mode attribute / element id the injection removes. */
export const PLATFORM_SURFACE_LITE_ATTRIBUTE = "data-pinkie-lite";
export const PLATFORM_SURFACE_LITE_ELEMENT_ID = "pinkie-lite";

const SOFTWARE_RENDERER = /swiftshader|basic render driver|llvmpipe|software/i;

export type PlatformSurface = {
  software: boolean;
  renderer: string;
  /** Always false: both platforms keep the complete visuals. */
  lite: false;
};

/** Exact injection classification of a WebGL renderer string. */
export function classifyRenderer(renderer: string | number | null | undefined): PlatformSurface {
  if (renderer === null || renderer === undefined) {
    return { software: true, renderer: "unavailable", lite: false };
  }
  const text = String(renderer);
  return {
    software: SOFTWARE_RENDERER.test(text),
    renderer: text,
    lite: false,
  };
}
