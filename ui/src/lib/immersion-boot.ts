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
  poll?: (fn: () => void, ms: number) => unknown;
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
  setInterval?: (callback: () => void, ms: number) => number;
  clearInterval?: (handle: number) => void;
  MutationObserver?: typeof MutationObserver;
  performance?: { now: () => number };
};

const KEY = "__pinkieImmersion";
const QUIET_KEY = "__pinkieQuiet";

let active: Immersion | null = null;
let unpublish: (() => void) | null = null;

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
  // The tick re-finds .chat-thread and re-creates the observer, so after dispose it
  // must never run again: guard it, and stop whatever timer we were handed back.
  // __pinkieQuiet.interval() returns only `true` (no handle), so there the guard is
  // what keeps a later resume() from reviving the controller.
  let disposed = false;
  const stops: Array<() => void> = [];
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
      const tick = () => {
        if (!disposed) {
          fn();
        }
      };
      const quiet = target[QUIET_KEY] as QuietLike | undefined;
      if (typeof quiet?.interval === "function" && quiet.interval("immersion", tick, ms)) {
        return;
      }
      const watchPoll = domWatch()?.poll;
      if (typeof watchPoll === "function") {
        const handle = watchPoll(tick, ms) as { stop?: () => void } | undefined;
        if (typeof handle?.stop === "function") {
          stops.push(() => handle.stop!());
        }
      } else if (typeof target.setInterval === "function") {
        const id = target.setInterval(tick, ms);
        stops.push(() => target.clearInterval?.(id));
      }
    },
  });
  const baseDispose = immersion.dispose;
  immersion.dispose = () => {
    disposed = true;
    for (const stop of stops.splice(0)) {
      stop();
    }
    baseDispose();
  };
  const bridge = {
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
    floatMark: (x: number, y: number, kind: "heart" | "sparkle") => immersion.floatMark(x, y, kind),
    flyAway: () => immersion.flyAway(),
    fixBold: (box: Element) => immersion.fixBold(box),
  };
  Object.defineProperty(target, KEY, {
    value: bridge,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  unpublish = () => {
    if (Object.getOwnPropertyDescriptor(target, KEY)?.value === bridge) {
      delete target[KEY];
    }
  };
  immersion.start();
  active = immersion;
  return immersion;
}

/** Test hook: dispose and forget the installed controller. */
export function resetImmersionForTests(): void {
  active?.dispose();
  active = null;
  // Drop our global too, so an `isolate: false` run cannot leak it into the next file.
  unpublish?.();
  unpublish = null;
}
