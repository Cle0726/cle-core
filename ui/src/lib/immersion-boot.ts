/**
 * N3a immersion boot: native replacement for super-pinkie
 * `ui/injections/laolao-immersion.js`.
 *
 * Creates the immersion controller with real DOM dependencies, starts it and
 * publishes the legacy reading bridge `window.__pinkieImmersion`
 * (`{ energy, pointer, sheen, floatMark, flyAway, fixBold }`). No visible change.
 *
 * Guard: when the legacy injection already owns `window.__pinkieImmersion`,
 * this installer is inert, so the effects never run twice.
 *
 * Scheduling mirrors the legacy injection: the thread observer comes from
 * `Pinkie.domWatch.createObserver` when present, and the 300ms tick goes to
 * `__pinkieQuiet.interval("immersion", ...)` first (idle/hidden suspend), then
 * `Pinkie.domWatch.poll`. Both are synchronous head scripts, so they exist by
 * the time this module runs. Intentional deviation: when neither quiet nor
 * domWatch exists, the legacy injection never ticks; this falls back to a plain
 * `setInterval` so immersion still works standalone.
 */
import { createImmersion, type Immersion } from "./immersion/index.ts";

type DomWatchLike = {
  createObserver?: (callback: MutationCallback) => MutationObserver;
  poll?: (fn: () => void, ms: number) => void;
};

type QuietLike = {
  interval?: (name: string, fn: () => void, ms: number) => unknown;
};

type ImmersionTarget = Record<string, unknown> & {
  document?: Document;
  matchMedia?: (query: string) => { matches: boolean };
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
  setTimeout?: (callback: () => void, ms: number) => number;
  clearTimeout?: (handle: number) => void;
  MutationObserver?: typeof MutationObserver;
  performance?: { now: () => number };
};

const KEY = "__pinkieImmersion";
const QUIET_KEY = "__pinkieQuiet";

let active: Immersion | null = null;

/** Installs the immersion bridge. Returns the controller, or null when inert. */
export function installImmersion(
  target: ImmersionTarget = globalThis as unknown as ImmersionTarget,
): Immersion | null {
  const doc = target.document;
  if (
    !doc?.documentElement ||
    Object.hasOwn(target, KEY) ||
    typeof target.matchMedia !== "function" ||
    typeof target.requestAnimationFrame !== "function" ||
    typeof target.MutationObserver !== "function"
  ) {
    return null;
  }
  const Observer = target.MutationObserver;
  const domWatch = (): DomWatchLike | undefined =>
    (target.Pinkie as { domWatch?: DomWatchLike } | undefined)?.domWatch;
  const immersion = createImmersion({
    doc,
    win: target as unknown as Window,
    matchMedia: (query) => target.matchMedia!(query),
    requestAnimationFrame: (callback) => target.requestAnimationFrame!(callback),
    cancelAnimationFrame: (handle) => target.cancelAnimationFrame?.(handle),
    now: () => target.performance?.now() ?? Date.now(),
    setTimeout: (callback, ms) => target.setTimeout!(callback, ms),
    clearTimeout: (handle) => target.clearTimeout?.(handle),
    observe: (node, options, callback) => {
      const create = domWatch()?.createObserver;
      const observer = typeof create === "function" ? create(callback) : new Observer(callback);
      observer.observe(node, options);
      return observer;
    },
    poll: (fn, ms) => {
      const quiet = target[QUIET_KEY] as QuietLike | undefined;
      if (typeof quiet?.interval === "function" && quiet.interval("immersion", fn, ms)) {
        return;
      }
      const watchPoll = domWatch()?.poll;
      if (typeof watchPoll === "function") {
        watchPoll(fn, ms);
      } else {
        target.setInterval?.(fn, ms);
      }
    },
  });
  Object.defineProperty(target, KEY, {
    value: {
      get energy() {
        return immersion.energy;
      },
      get pointer() {
        return immersion.pointer;
      },
      set pointer(value) {
        immersion.setPointer(value);
      },
      sheen: () => immersion.sheen(),
      floatMark: (x: number, y: number, kind: "heart" | "sparkle") =>
        immersion.floatMark(x, y, kind),
      flyAway: () => immersion.flyAway(),
      fixBold: (box: Element) => immersion.fixBold(box),
    },
    writable: false,
    enumerable: true,
    configurable: true,
  });
  immersion.start();
  active = immersion;
  return immersion;
}

/** Test hook: dispose and forget the installed controller. */
export function resetImmersionForTests(): void {
  active?.dispose();
  active = null;
}
