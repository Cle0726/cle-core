/**
 * K6-26 metre-thumbs boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-thumbs.js`.
 *
 * Attaches the #283 controller ({@link createMetreThumbs}): in Metre mode a click (or Enter /
 * Space) on an image thumbnail in the composer attachment strip opens the shared lightbox
 * (`__laolaoImageViewer.open`, installed by image-viewer-boot.ts or the legacy injection), and
 * the thumbnail `<img>`s become Tab-reachable buttons. Publishes the same
 * `window.Pinkie.metreThumbs` ({ thumbOf, arm, THUMB }) the legacy injection did.
 *
 * No new `window.__*` global, no MutationObserver, no timers. Decides at DOMContentLoaded,
 * after every deferred injection has run: inert when the legacy injection already owns
 * `Pinkie.metreThumbs`.
 */
import {
  THUMB,
  createMetreThumbs,
  type MetreThumbViewer,
  type MetreThumbs,
} from "./metre-thumbs.ts";

// Read-only: the lightbox bridge installed by image-viewer-boot.ts (or the legacy injection).
const VIEWER_KEY = "__laolaoImageViewer";

export type MetreThumbsTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener: Window["addEventListener"];
  removeEventListener: Window["removeEventListener"];
};

export type MetreThumbsBridge = Readonly<{
  thumbOf: MetreThumbs["thumbOf"];
  arm: MetreThumbs["arm"];
  THUMB: string;
}>;

export type MetreThumbsBoot = {
  bridge: MetreThumbsBridge;
  thumbs: MetreThumbs;
  dispose: () => void;
};

/** Attaches now. Returns null when the legacy injection already owns `Pinkie.metreThumbs`. */
export function startMetreThumbs(
  target: MetreThumbsTarget = globalThis as unknown as MetreThumbsTarget,
): MetreThumbsBoot | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie;
  if (existing !== undefined && existing !== null && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "metreThumbs")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }

  const thumbs = createMetreThumbs({
    doc,
    win: target as unknown as Window,
    getViewer: () => target[VIEWER_KEY] as MetreThumbViewer | null | undefined,
  });
  thumbs.attach();

  const bridge: MetreThumbsBridge = Object.freeze({
    thumbOf: thumbs.thumbOf,
    arm: thumbs.arm,
    THUMB,
  });
  // Native installed first, so it wins: a late legacy `Pinkie.metreThumbs = …` write is
  // ignored instead of throwing (same accessor form as image-viewer-boot.ts, #432).
  Object.defineProperty(pinkie, "metreThumbs", {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: true,
  });

  return {
    bridge,
    thumbs,
    dispose() {
      thumbs.detach();
      if (Object.getOwnPropertyDescriptor(pinkie, "metreThumbs")?.get?.() === bridge) {
        delete pinkie.metreThumbs;
      }
    },
  };
}

/** Boot entry: decides at DOMContentLoaded, after every deferred injection has run. */
export function installMetreThumbs(
  target: MetreThumbsTarget = globalThis as unknown as MetreThumbsTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", () => void startMetreThumbs(target), {
      once: true,
    });
  } else {
    startMetreThumbs(target);
  }
}
