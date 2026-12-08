/**
 * K6 metre-brand boot: native replacement for super-pinkie's
 * `ui/injections/laolao-metre-brand.js` -- the small pixel "M" above the
 * Metre home / new-session prompt and the LED dot-matrix 关于 Metre page it
 * opens.
 *
 * The controller is `createMetreBrand()` in `metre-brand.ts` (Mac #177, never
 * mounted until now); this boot only supplies its host dependencies and starts
 * it at the same moment the injection did (on DOMContentLoaded, or right away
 * once the document has parsed):
 * - `.shell` is watched for child-list changes through the typed
 *   `dom-watch` observer (`watch()`, which adds `subtree: true`), the same
 *   handle the injection took from `Pinkie.domWatch.createObserver`;
 * - the root element's `data-laolao-mode` / `data-laolao-startup-home`
 *   attributes are watched with a plain `observe()` (no subtree), as before.
 *
 * Reading bridge kept for not-yet-migrated callers (`laolao-metre-backdrop`
 * reads `isOpen`, `laolao-metre-board` and `laolao-splash` call `mark()`):
 * `window.__pinkieMetreBrand = { mark, isOpen, open, close }`, the
 * injection's own name and shape -- no new global. Inert when the legacy
 * injection already owns `__pinkieMetreBrand`; when this boot runs first the
 * injection sees the slot taken (`if (window.__pinkieMetreBrand) return;`)
 * and stays inert itself, so the mark is never drawn twice.
 * Styles: `styles/metre-brand.css`.
 *
 * Source: ui/injections/laolao-metre-brand.js
 */
import { createObserver } from "../dom-watch/dom-watch.ts";
import {
  createMetreBrand,
  type MarkOptions,
  type MetreBrandApi,
  type MetreBrandDeps,
  type MetreBrandDocument,
} from "./metre-brand.ts";

const BRIDGE_KEY = "__pinkieMetreBrand";

/** The injection's public shape, read by the remaining legacy callers. */
export type MetreBrandBridge = {
  mark: (options?: MarkOptions) => string;
  readonly isOpen: boolean;
  open: () => boolean;
  close: () => void;
};

export type MetreBrandTarget = Record<string, unknown> & {
  document?: Document;
  devicePixelRatio?: number;
  performance?: { now(): number };
  MutationObserver?: typeof MutationObserver;
  matchMedia?: (query: string) => { matches: boolean } | undefined;
  getComputedStyle: (element: Element) => CSSStyleDeclaration;
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  setTimeout: (handler: () => void, timeoutMs?: number) => number;
  clearTimeout: (handle?: number) => void;
  requestAnimationFrame: (callback: (time: number) => void) => number;
  cancelAnimationFrame: (handle: number) => void;
};

export interface MetreBrandBoot {
  api: MetreBrandApi;
  bridge: MetreBrandBridge;
  dispose(): void;
}

/**
 * Installs the Metre brand mark/page. Returns null when a legacy
 * `__pinkieMetreBrand` already exists or there is no document to host it.
 */
export function installMetreBrand(
  target: MetreBrandTarget = globalThis as unknown as MetreBrandTarget,
): MetreBrandBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE_KEY)) {
    return null;
  }
  const env = { doc, MutationObserverCtor: target.MutationObserver };
  const deps: MetreBrandDeps = {
    doc: doc as unknown as MetreBrandDocument,
    win: {
      matchMedia: (query) => target.matchMedia?.(query),
      get devicePixelRatio() {
        return target.devicePixelRatio;
      },
      getComputedStyle: (element) => target.getComputedStyle(element),
      addEventListener: (type, listener) => target.addEventListener(type, listener),
      removeEventListener: (type, listener) => target.removeEventListener(type, listener),
    },
    now: () => target.performance?.now() ?? Date.now(),
    setTimeout: (handler, timeoutMs) => target.setTimeout(handler, timeoutMs),
    clearTimeout: (handle) => target.clearTimeout(handle),
    requestAnimationFrame: (callback) => target.requestAnimationFrame(callback),
    cancelAnimationFrame: (handle) => target.cancelAnimationFrame(handle),
    observe: (node, options, callback) => {
      const observer = createObserver((records) => callback(records), env);
      // Child-list watching of `.shell` covers its whole subtree, like the
      // injection's `domWatch.createObserver(...).watch(shell, {childList})`;
      // the root attribute watch stays shallow.
      if (options.childList) {
        observer.watch(node, options);
      } else {
        observer.observe(node, options);
      }
      return observer;
    },
  };
  const api = createMetreBrand(deps);
  const bridge: MetreBrandBridge = Object.freeze({
    mark: (options?: MarkOptions) => api.mark(options),
    get isOpen() {
      return api.isOpen;
    },
    open: () => api.open(),
    close: () => api.close(),
  });
  // Accessor with a no-op setter, as in image-viewer-boot: a late bare
  // `window.__pinkieMetreBrand = api` from a still-loaded injection stays
  // silent instead of throwing, and native keeps the slot.
  Object.defineProperty(target, BRIDGE_KEY, {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: true,
  });

  const begin = (): void => api.start();
  const waiting = doc.readyState === "loading";
  if (waiting) {
    doc.addEventListener("DOMContentLoaded", begin, { once: true });
  } else {
    begin();
  }

  return {
    api,
    bridge,
    dispose: () => {
      if (waiting) {
        doc.removeEventListener("DOMContentLoaded", begin);
      }
      api.dispose();
      if (Object.getOwnPropertyDescriptor(target, BRIDGE_KEY)?.get?.() === bridge) {
        delete target[BRIDGE_KEY];
      }
    },
  };
}
