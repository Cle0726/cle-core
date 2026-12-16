/**
 * K6 compaction-glyph boot: native replacement for super-pinkie
 * `ui/injections/laolao-compaction-glyph.js` (the "收束" knot animation shown in
 * the context-compaction notice).
 *
 * Publishes the single document-wide renderer as `window.__pinkieCompactionGlyph`
 * (`mount / setVisible / park / dispose / status`, the contract
 * `laolao-context-compact` calls) and `window.Pinkie.compactionGlyph`. The
 * canvas resolution follows `window.PinkieTuning.pixelRatio` when present. The
 * glyph is disposed on `pagehide`. Inert when a legacy injection owns the
 * global. Theme changes (night attributes on <html>) are followed through the
 * shared `Pinkie.domWatch` observer, resolved when a notice first mounts, so
 * no private MutationObserver is added.
 */
import {
  createCompactionGlyph,
  type CompactionGlyphHandle,
  type CompactionGlyphObserver,
} from "./compaction-glyph.ts";

type GlyphTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: () => void) => void;
  devicePixelRatio?: number;
  PinkieTuning?: { pixelRatio?: (cap?: number) => number };
  Pinkie?: unknown;
};

type DomWatchLike = {
  createObserver?: (callback: MutationCallback) => CompactionGlyphObserver;
};

const LEGACY_KEY = "__pinkieCompactionGlyph";

/** Installs the renderer. Returns it, or null (no document / legacy owns it). */
export function installCompactionGlyph(
  target: GlyphTarget = globalThis as unknown as GlyphTarget,
): CompactionGlyphHandle | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_KEY)) {
    return null;
  }
  const glyph = createCompactionGlyph({
    document: doc,
    window: target as unknown as Window,
    getPixelRatio: (cap) =>
      target.PinkieTuning?.pixelRatio
        ? target.PinkieTuning.pixelRatio(cap)
        : Math.min(cap, target.devicePixelRatio || 1),
    createObserver: (callback) =>
      (target.Pinkie as { domWatch?: DomWatchLike } | null | undefined)?.domWatch?.createObserver?.(
        callback,
      ),
  });
  Object.defineProperty(target, LEGACY_KEY, {
    value: glyph,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing === null || existing === undefined || typeof existing === "object") {
    const pinkie = existing ?? {};
    if (pinkie !== existing) {
      target.Pinkie = pinkie as never;
    }
    if (!Object.hasOwn(pinkie, "compactionGlyph")) {
      Object.defineProperty(pinkie, "compactionGlyph", {
        value: glyph,
        enumerable: true,
        configurable: true,
      });
    }
  }
  target.addEventListener?.("pagehide", () => glyph.dispose());
  return glyph;
}
