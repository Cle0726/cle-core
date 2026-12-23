// K6 boot replacement for legacy `laolao-metre-brand.js`: installs the native
// metre brand module and publishes it on `window.__pinkieMetreBrand`. Stays
// inert when the legacy script (or an earlier call) already owns that slot.
import {
  createMetreBrand,
  type MetreBrandApi,
  type MetreBrandDisposable,
  type MetreBrandDocument,
  type MetreBrandMutationRecord,
  type MetreBrandObserveOptions,
  type MetreBrandWindow,
} from "./metre-brand.ts";

const BRAND_KEY = "__pinkieMetreBrand";

export interface DomWatchObserveLike {
  observe(
    target: Node,
    callback: (records: MetreBrandMutationRecord[]) => void,
    options?: MetreBrandObserveOptions,
  ): MetreBrandDisposable;
}

export type MetreBrandBootRoot = Record<string, unknown> & {
  document?: MetreBrandDocument;
  performance?: { now(): number };
  setTimeout?: (handler: () => void, timeoutMs?: number) => number;
  clearTimeout?: (handle: number) => void;
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
  Pinkie?: { domWatch?: DomWatchObserveLike };
};

export function installMetreBrand(
  root: MetreBrandBootRoot = globalThis as unknown as MetreBrandBootRoot,
): MetreBrandApi | null {
  if (root[BRAND_KEY] !== undefined) {
    return null;
  }
  const doc = root.document;
  if (!doc) {
    return null;
  }

  const api = createMetreBrand({
    doc,
    win: root as unknown as MetreBrandWindow,
    // The background pendulum and cat share the epoch beat, not the page-local clock.
    now: () => Date.now(),
    setTimeout: (fn, ms) => (root.setTimeout ?? globalThis.setTimeout)(fn, ms),
    clearTimeout: (id) => (root.clearTimeout ?? globalThis.clearTimeout)(id),
    requestAnimationFrame: (cb) =>
      root.requestAnimationFrame
        ? root.requestAnimationFrame(cb)
        : (root.setTimeout ?? globalThis.setTimeout)(() => cb(Date.now()), 16),
    cancelAnimationFrame: (id) => {
      if (root.cancelAnimationFrame) {
        root.cancelAnimationFrame(id);
      } else {
        (root.clearTimeout ?? globalThis.clearTimeout)(id);
      }
    },
    observe: (target, options, cb) => {
      const dw = root.Pinkie?.domWatch;
      if (dw?.observe) {
        return dw.observe(target, cb, options);
      }
      return { disconnect() {} };
    },
  });

  root[BRAND_KEY] = api;

  if (doc.readyState === "loading") {
    doc.addEventListener(
      "DOMContentLoaded",
      () => {
        api.start();
      },
      { once: true },
    );
  } else {
    api.start();
  }

  return api;
}
