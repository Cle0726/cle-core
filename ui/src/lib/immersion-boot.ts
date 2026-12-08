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
 */
import { createImmersion, type Immersion } from "./immersion/index.ts";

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
      const observer = new Observer(callback);
      observer.observe(node, options);
      return observer;
    },
    poll: (fn, ms) => {
      const domWatch = (
        target.Pinkie as { domWatch?: { poll?: (f: () => void, m: number) => void } } | undefined
      )?.domWatch;
      if (typeof domWatch?.poll === "function") {
        domWatch.poll(fn, ms);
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
