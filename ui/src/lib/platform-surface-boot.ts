/**
 * K6-17 platform-surface boot: native replacement for super-pinkie
 * `ui/injections/laolao-platform-surface.js`.
 *
 * Probes WebGL once for rendering diagnostics, classifies software renderers
 * with the pure {@link classifyRenderer}, publishes the frozen result on the
 * legacy reading bridge `window.__pinkieSurface` (plus `window.Pinkie.surface`)
 * and retires the old lite-mode attribute / element. Both platforms always keep
 * the complete visuals (`lite: false`). Inert when a legacy injection already
 * owns `window.__pinkieSurface`.
 */
import {
  classifyRenderer,
  PLATFORM_SURFACE_LITE_ATTRIBUTE,
  PLATFORM_SURFACE_LITE_ELEMENT_ID,
  type PlatformSurface,
} from "./platform-surface.ts";

type SurfaceTarget = Record<string, unknown> & { document?: Document };

type GlLike = {
  getExtension: (name: string) => unknown;
  getParameter: (parameter: unknown) => unknown;
  RENDERER: unknown;
};

/** Reads the renderer string the way the injection does; null = no WebGL. */
function probeRenderer(doc: Document): string | null {
  try {
    const gl = doc.createElement("canvas").getContext("webgl") as GlLike | null;
    if (!gl) {
      return null;
    }
    const info = gl.getExtension("WEBGL_debug_renderer_info") as {
      UNMASKED_RENDERER_WEBGL: unknown;
    } | null;
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    (gl.getExtension("WEBGL_lose_context") as { loseContext?: () => void } | null)?.loseContext?.();
    return renderer;
  } catch {
    return null;
  }
}

/**
 * Installs the surface bridge. Returns the published value, or null when a
 * legacy `__pinkieSurface` already exists or there is no document.
 */
export function installPlatformSurface(
  target: SurfaceTarget = globalThis as unknown as SurfaceTarget,
  probe: (doc: Document) => string | null = probeRenderer,
): PlatformSurface | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, "__pinkieSurface")) {
    return null;
  }
  const surface = Object.freeze(classifyRenderer(probe(doc)));
  Object.defineProperty(target, "__pinkieSurface", {
    value: surface,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie === null ||
    existingPinkie === undefined ||
    typeof existingPinkie === "object"
  ) {
    const pinkie = (existingPinkie as Record<string, unknown> | null) ?? {};
    if (pinkie !== existingPinkie) {
      target.Pinkie = pinkie;
    }
    if (!Object.hasOwn(pinkie, "surface")) {
      Object.defineProperty(pinkie, "surface", {
        value: surface,
        enumerable: true,
        configurable: true,
      });
    }
  }
  // Retire the old memory/software-renderer switch, including cached markup.
  doc.documentElement?.removeAttribute(PLATFORM_SURFACE_LITE_ATTRIBUTE);
  doc.getElementById(PLATFORM_SURFACE_LITE_ELEMENT_ID)?.remove();
  return surface;
}
