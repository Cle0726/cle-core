/**
 * K6 dom-watch boot: native replacement for super-pinkie
 * `ui/injections/laolao-dom-watch.js`.
 *
 * Publishes the typed module as `window.Pinkie.domWatch`
 * (`createObserver` / `observe` / `watchTree` / `watch` / `every` / `poll` /
 * `placeInRail` / `stats`), the single sanctioned subtree-observer entry point that the not-yet
 * migrated injections (artifacts, ask-user, composer-*, classic-shell, …) and
 * the native modules migrated later read. No eager root observer is created.
 * The wrappers drop the module's trailing test-only `env` argument so callers
 * keep the injection's exact call signatures. A foreign `domWatch` (legacy
 * injection loaded first) is never overwritten.
 */
import {
  createObserver,
  every,
  observe,
  poll,
  placeInRail,
  stats,
  watch,
  watchTree,
  type DomWatchStats,
  type EveryOptions,
  type TimerHandle,
  type WatchHandle,
  type WatchOptions,
  type WatchTreeHandle,
  type WatchableObserver,
} from "./dom-watch.ts";

export type DomWatchApi = {
  createObserver: (callback: MutationCallback) => WatchableObserver;
  observe: (
    target: Node,
    callback: MutationCallback,
    options?: MutationObserverInit,
  ) => WatchableObserver;
  watchTree: (
    target: Node | null | undefined,
    callback: MutationCallback,
    options?: MutationObserverInit,
  ) => WatchTreeHandle;
  watch: (
    selector: string | null | undefined,
    handler: (nodes: Element[], batch: MutationRecord[]) => void,
    options?: WatchOptions,
  ) => WatchHandle;
  every: (ms: number, handler: () => void, options?: EveryOptions) => TimerHandle;
  poll: (handler: () => void, ms: number, options?: EveryOptions) => TimerHandle;
  placeInRail: <T extends Element>(rail: Element, element: T) => T;
  stats: () => DomWatchStats;
};

/** The frozen API object published on `window.Pinkie.domWatch`. */
export const DOM_WATCH_API: DomWatchApi = Object.freeze({
  createObserver: (callback) => createObserver(callback),
  observe: (target, callback, options) => observe(target, callback, options),
  watchTree: (target, callback, options) => watchTree(target, callback, options),
  watch: (selector, handler, options) => watch(selector, handler, options),
  every: (ms, handler, options) => every(ms, handler, options),
  poll: (handler, ms, options) => poll(handler, ms, options),
  placeInRail,
  stats: () => stats(),
});

/**
 * Returns true when the native API was installed, false when a foreign
 * `Pinkie.domWatch` (or a non-object `Pinkie`) already exists.
 */
export function installDomWatch(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): boolean {
  const existingPinkie = target.Pinkie;
  if (existingPinkie && typeof existingPinkie !== "object") {
    return false;
  }
  const pinkie: Record<string, unknown> =
    existingPinkie && typeof existingPinkie === "object"
      ? (existingPinkie as Record<string, unknown>)
      : {};
  // The legacy first-owner check is a truthiness check, including inherited
  // values. Falsey placeholders are not an installed owner.
  if (pinkie.domWatch) {
    return false;
  }
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  Object.defineProperty(pinkie, "domWatch", {
    value: DOM_WATCH_API,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  return true;
}
