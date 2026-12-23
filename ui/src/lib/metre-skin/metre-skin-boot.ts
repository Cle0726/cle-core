/**
 * K6 metre-skin boot: native replacement for the JS half of super-pinkie
 * `ui/injections/laolao-metre-skin.js`. The 283 KB `laolao-metre-skin.css`
 * has no native counterpart yet and still ships from the injection.
 *
 * Starts the explicit-DI controller from `./metre-skin.ts` (decorative
 * stylesheet toggling, popover placement, tempo marks, title-hover pause,
 * "碧琪" -> "Metre" wording, startup splash guess) against the real window.
 * `main.ts` calls it right after the night boot, the earliest native slot,
 * the same timing night-mode accepted for its before-first-paint work.
 *
 * Contract kept for not-yet-migrated readers: `window.__pinkieMetreShowsText`
 * (read by `laolao-sidebar.js`). It is an accessor with a no-op setter, so a
 * late legacy assignment is ignored instead of throwing. The legacy guard name
 * `__pinkieMetreSkin` exposes the existing skin API and keeps its early guard.
 * `__pinkieMetreWords` is the existing word-rewriter API. The legacy script has
 * a second, unguarded IIFE; if it publishes its own words later, native hands
 * that observer lifecycle to the legacy owner rather than running both.
 *
 * Tempo marks, the word-rewrite scopes and the window title observe through the
 * shared `Pinkie.domWatch`, read on every call. This boot runs before
 * `installDomWatch()` in main.ts, so until that is published the same native
 * `dom-watch.ts` module is used directly; none of them is a private observer.
 *
 * Inert when the legacy injection already ran (it loads synchronously in
 * <head>, before this module, and owns `__pinkieMetreSkin` /
 * `__pinkieMetreWords` / `__pinkieMetreShowsText`) and on a repeated boot.
 */
import {
  createObserver as createDomObserver,
  watch as watchDom,
  type DomWatchEnv,
} from "../dom-watch/dom-watch.ts";
import {
  createMetreSkin,
  DECOR_STYLESHEET_PATTERN,
  rewriteWord,
  showsOwnText,
  tempoOf,
  tempoPeriod,
  type DomWatchObserver,
  type MetreSkinController,
} from "./metre-skin.ts";

export const METRE_SHOWS_TEXT_GLOBAL = "__pinkieMetreShowsText";

const LEGACY_SKIN_GLOBAL = "__pinkieMetreSkin";
const LEGACY_WORDS_GLOBAL = "__pinkieMetreWords";
const OWNER_GLOBALS = [LEGACY_SKIN_GLOBAL, LEGACY_WORDS_GLOBAL, METRE_SHOWS_TEXT_GLOBAL];

interface WordApi {
  word(text: string | null | undefined): string | null | undefined;
  attach(): void;
  detach(): void;
}

/** The part of `Pinkie.domWatch` the skin uses. */
interface SharedDomWatch {
  createObserver?: (callback: MutationCallback) => DomWatchObserver | null | undefined;
  watch?: (selector: string, handler: () => void) => { disconnect(): void } | null | undefined;
}

/**
 * Starts the native Metre skin. Returns its controller, or null when there is
 * no DOM, the legacy injection owns the skin, or it is already installed.
 */
export function installMetreSkin(
  target: Window = globalThis as unknown as Window,
): MetreSkinController | null {
  const doc = target.document;
  const win = target as Window & typeof globalThis;
  if (!doc?.documentElement || typeof win.MutationObserver !== "function") {
    return null;
  }
  if (OWNER_GLOBALS.some((name) => Object.hasOwn(target, name))) {
    return null;
  }
  const shared = (): SharedDomWatch | null | undefined =>
    (target as unknown as { Pinkie?: { domWatch?: SharedDomWatch } | null }).Pinkie?.domWatch;
  const env: DomWatchEnv = {
    doc,
    MutationObserverCtor: win.MutationObserver,
    requestAnimationFrame:
      typeof target.requestAnimationFrame === "function"
        ? (callback) => target.requestAnimationFrame(callback)
        : undefined,
  };
  const controller = createMetreSkin({
    doc,
    win,
    now: () => Date.now(),
    setTimeout: ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      target.setTimeout(handler, timeout, ...args)) as unknown as typeof setTimeout,
    clearTimeout: ((id?: number) => target.clearTimeout(id)) as unknown as typeof clearTimeout,
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      typeof target.requestAnimationFrame === "function"
        ? target.requestAnimationFrame(callback)
        : target.setTimeout(() => callback(Date.now()), 16),
    createObserver: (callback) =>
      shared()?.createObserver?.(callback) ?? createDomObserver(callback, env),
    watch: (selector, handler) =>
      shared()?.watch?.(selector, handler) ?? watchDom(selector, handler, {}, env),
  });
  controller.start();
  const skin = Object.freeze({
    native: true,
    DECOR: DECOR_STYLESHEET_PATTERN,
    apply: controller.apply,
    placePops: controller.placePops,
    tempoOf,
    tempoPeriod,
    syncTempo: controller.syncTempo,
    get on() {
      return controller.on;
    },
  });
  const words: WordApi = Object.freeze({
    word: (text: string | null | undefined) => rewriteWord(text, false),
    attach: controller.attachWords,
    detach: controller.detachWords,
  });
  const showsGetter = () => showsOwnText;
  const skinGetter = () => skin;
  const wordsGetter = () => words;
  const define = (
    name: string,
    getter: () => unknown,
    setter: (value: unknown) => void = () => {},
  ) =>
    Object.defineProperty(target, name, {
      get: getter,
      set: setter,
      enumerable: true,
      configurable: true,
    });
  define(METRE_SHOWS_TEXT_GLOBAL, showsGetter);
  define(LEGACY_SKIN_GLOBAL, skinGetter);
  define(LEGACY_WORDS_GLOBAL, wordsGetter, (value) => {
    if (!value || value === words || typeof value !== "object") {
      return;
    }
    const legacy = value as Partial<WordApi>;
    if (
      typeof legacy.word !== "function" ||
      typeof legacy.attach !== "function" ||
      typeof legacy.detach !== "function"
    ) {
      return;
    }
    // The old second IIFE can already have attached before assignment. Release
    // both word observers, restore native-owned text, then let legacy attach to
    // the original DOM, preserving its own restoration map.
    legacy.detach();
    controller.yieldWords();
    Object.defineProperty(target, LEGACY_WORDS_GLOBAL, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    legacy.attach();
  });
  const dispose = controller.dispose;
  controller.dispose = () => {
    dispose();
    for (const [name, getter] of [
      [METRE_SHOWS_TEXT_GLOBAL, showsGetter],
      [LEGACY_SKIN_GLOBAL, skinGetter],
      [LEGACY_WORDS_GLOBAL, wordsGetter],
    ] as const) {
      if (Object.getOwnPropertyDescriptor(target, name)?.get === getter) {
        Reflect.deleteProperty(target, name);
      }
    }
  };
  return controller;
}
