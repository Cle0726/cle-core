/**
 * K6-17 quiet boot: native replacement for the scheduler core of super-pinkie
 * `ui/injections/laolao-quiet.js`.
 *
 * Heavy modules register a `{ suspend, resume }` pair; when the app enters
 * Metre mode (`html[data-laolao-mode="metre"]`) every registered module is
 * suspended, and resumed on leaving it, without a reload. A module that
 * registers while already quiet is suspended on the spot.
 *
 * Publishes `window.__pinkieQuiet` with the same shape as the injection:
 * `{ quiet, register, unregister, interval, loadSignature, signatureMotion,
 * list }`, sets `data-pinkie-quiet` on the root and fires
 * `pinkie:quiet-change {quiet}`. `rest-boot` and `cle-signature` read it.
 * Alias: `window.Pinkie.quiet`.
 *
 * Backend half (same as the injection): every quiet change is reported to the
 * gateway with `pinkie.quiet.set {quiet}` through
 * `window.__laolaoSidebar.gwRequest`, renewed every 10 minutes while in Metre
 * (the gateway forgets after 30), and once more on
 * `pinkie:sidebar-gateway-ready`. `src/gateway/pinkie-metre-lock.ts` relies on it.
 *
 * Installs short-poll pacing on the browser timers, restoring delayed polls on
 * input, chat/agent activity and mode exit. Only inert vendor tags still
 * present in the document are activated, in order, on the classic path.
 *
 * Inert when a legacy injection already owns `__pinkieQuiet`, so the two never
 * run side by side. Must be installed before `installRest`.
 */

import { observe } from "./dom-watch/dom-watch.ts";
import { installQuietPacing } from "./quiet-pacing.ts";

export const QUIET_CHANGE_EVENT = "pinkie:quiet-change";
export const QUIET_ATTR = "data-pinkie-quiet";
export const QUIET_SET_METHOD = "pinkie.quiet.set";
export const GATEWAY_READY_EVENT = "pinkie:sidebar-gateway-ready";
/** The gateway drops the Metre flag after 30 minutes without a renewal. */
export const QUIET_RENEW_MS = 10 * 60_000;
const QUIET_REQUEST_TIMEOUT_MS = 8000;
const QUIET_KEY = "__pinkieQuiet";
const SIDEBAR_KEY = "__laolaoSidebar";
const MODE_ATTR = "data-laolao-mode";
const SPLASH_METRE_ATTR = "data-laolao-splash-metre";
// Only script types known to be inert: a marker on an already executable
// script must never cause it to run a second time.
const INERT_SELECTORS = [
  'script[type="application/x-pinkie-legacy"][src]',
  'script[type="application/x-pinkie-inert"][data-pinkie-inert][src]',
  'script[type="text/plain"][data-pinkie-inert][src]',
];
const SIGNATURE_SELECTOR = INERT_SELECTORS.map(
  (selector) => selector + "[data-pinkie-signature]",
).join(",");
const VENDOR_SELECTOR = INERT_SELECTORS.map(
  (selector) => selector + ":not([data-pinkie-signature])",
).join(",");
type MotionTickerOwner = { ticker?: { sleep?: () => void } };

export type QuietHooks = { suspend?: () => void; resume?: () => void };

export type QuietEntry = { name: string; suspended: boolean };

export type QuietBridge = {
  readonly quiet: boolean;
  register: (name: string, hooks?: QuietHooks) => unknown;
  unregister: (name: string) => boolean;
  interval: (name: string, fn: () => void, ms: number) => boolean;
  /** Activates the deferred signature script once; undefined when there is none. */
  loadSignature: () => Promise<void> | undefined;
  /** `window.gsap` as it was right after the signature script loaded. */
  readonly signatureMotion: unknown;
  list: () => QuietEntry[];
};

type QuietTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  dispatchEvent?: (event: Event) => boolean;
};

type Rec = {
  suspend?: () => void;
  resume?: () => void;
  suspended: boolean;
  dispose?: () => void;
};

type GwRequest = (method: string, params: unknown, timeout?: number) => unknown;

const PARSER_ENTRY = Symbol.for("pinkie.quiet.parser-entry.v1");
type ParserBridge = QuietBridge & {
  [PARSER_ENTRY]?: { entries: Map<string, Rec>; adopt: (owner: QuietBridge) => void };
};

let teardown: (() => void) | null = null;

/** Installs the quiet scheduler. Returns it, or null when legacy owns it / no DOM. */
export function installQuiet(
  target: QuietTarget = globalThis as unknown as QuietTarget,
): QuietBridge | null {
  const doc = target.document;
  const existing = target[QUIET_KEY] as ParserBridge | undefined;
  // Our configurable parser bridge holds the actual registration records.
  // Once sealed, a second boot must be inert just as it is with a legacy owner.
  const parser = Object.getOwnPropertyDescriptor(target, QUIET_KEY)?.configurable
    ? existing?.[PARSER_ENTRY]
    : undefined;
  if (!doc?.documentElement || (Object.hasOwn(target, QUIET_KEY) && !parser)) {
    return null;
  }
  const root = doc.documentElement;
  const modules = parser?.entries ?? new Map<string, Rec>();
  let quiet = false;
  const windowTarget = target as unknown as Window;
  const pacing =
    typeof windowTarget.setInterval === "function" &&
    typeof windowTarget.clearInterval === "function" &&
    typeof windowTarget.setTimeout === "function" &&
    typeof windowTarget.clearTimeout === "function" &&
    typeof windowTarget.addEventListener === "function" &&
    typeof windowTarget.removeEventListener === "function"
      ? installQuietPacing(windowTarget, () => quiet)
      : undefined;
  root.toggleAttribute(QUIET_ATTR, false);
  let renew: ReturnType<typeof setInterval> | 0 = 0;
  let signatureLoaded: Promise<void> | undefined;
  let signatureMotion: unknown;
  let legacyLoaded: Promise<void> | undefined;
  let disposed = false;
  const wantQuiet = () =>
    root.getAttribute(MODE_ATTR) === "metre" ||
    (!root.hasAttribute(MODE_ATTR) && root.hasAttribute(SPLASH_METRE_ATTR));

  const call = (name: string, fn?: () => void): void => {
    try {
      fn?.();
    } catch (error) {
      console.warn("[pinkie-quiet]", name, error);
    }
  };

  // Tell the gateway whether the page is in Metre. Read lazily: the sidebar
  // bridge arrives after this boot.
  const tell = (): void => {
    const sidebar = target[SIDEBAR_KEY] as Record<string, unknown> | null | undefined;
    const request = sidebar?.gwRequest;
    if (typeof request !== "function") {
      return;
    }
    try {
      const pending = (request as GwRequest).call(
        sidebar,
        QUIET_SET_METHOD,
        { quiet },
        QUIET_REQUEST_TIMEOUT_MS,
      );
      if (pending && typeof (pending as Promise<unknown>).catch === "function") {
        (pending as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // A gateway hiccup must not break the scheduler.
    }
  };

  const stopRenew = (): void => {
    if (renew) {
      clearInterval(renew);
    }
    renew = 0;
  };

  const syncEntries = (): void => {
    for (const [name, rec] of modules) {
      if (quiet && !rec.suspended) {
        rec.suspended = true;
        call(name, rec.suspend);
      } else if (!quiet && rec.suspended) {
        rec.suspended = false;
        call(name, rec.resume);
      }
    }
  };

  const apply = (): void => {
    const next = wantQuiet();
    if (next === quiet) {
      // The splash can resolve directly to a classic mode (false → false).
      if (!next && doc.readyState === "complete") {
        queueMicrotask(loadLegacy);
      }
      return;
    }
    quiet = next;
    // State already flipped, so exiting Metre explicitly wakes deferred polls.
    pacing?.wake(!quiet);
    root.toggleAttribute(QUIET_ATTR, quiet);
    syncEntries();
    try {
      target.dispatchEvent?.(new CustomEvent(QUIET_CHANGE_EVENT, { detail: { quiet } }));
    } catch {
      // Listener failures must not break the scheduler.
    }
    if (quiet) {
      stopLegacyMotion();
    } else {
      loadLegacy();
    }
    tell();
    stopRenew();
    if (quiet) {
      renew = setInterval(tell, QUIET_RENEW_MS);
    }
  };

  const activateScript = (entry: HTMLScriptElement): Promise<void> =>
    new Promise((resolve) => {
      const script = doc.createElement("script");
      // Dynamic classic scripts with async=false execute in insertion order.
      script.async = false;
      for (const name of ["integrity", "crossorigin", "referrerpolicy", "fetchpriority"]) {
        const value = entry.getAttribute(name);
        if (value !== null) {
          script.setAttribute(name, value);
        }
      }
      if (entry.nonce) {
        script.nonce = entry.nonce;
      }
      script.src = entry.src;
      script.addEventListener("load", () => resolve(), { once: true });
      script.addEventListener("error", () => resolve(), { once: true });
      entry.replaceWith(script);
    });

  const loadSignature = (): Promise<void> | undefined => {
    const entry = doc.querySelector<HTMLScriptElement>(SIGNATURE_SELECTOR);
    if (entry) {
      signatureLoaded = activateScript(entry).then(() => {
        signatureMotion = target.gsap;
      });
    }
    return signatureLoaded;
  };

  function stopLegacyMotion(): void {
    const vendors = target["__pinkieDeskVendors"] as { gsap?: MotionTickerOwner } | undefined;
    for (const gsap of [target.gsap as MotionTickerOwner | undefined, vendors?.gsap]) {
      call("gsap.sleep", () => gsap?.ticker?.sleep?.());
    }
  }

  function loadLegacy(): void {
    if (
      disposed ||
      legacyLoaded ||
      wantQuiet() ||
      (!root.hasAttribute(MODE_ATTR) && root.hasAttribute("data-laolao-splash-metre"))
    ) {
      return;
    }
    const scripts = [...root.ownerDocument.querySelectorAll<HTMLScriptElement>(VENDOR_SELECTOR)];
    const signature = loadSignature();
    if (!signature && !scripts.length) {
      return;
    }
    legacyLoaded = Promise.all([signature, ...scripts.map(activateScript)]).then(() => {
      // Vendor code may have installed its ticker after the mode changed.
      if (!disposed && wantQuiet()) {
        stopLegacyMotion();
      }
    });
  }

  const bridge: QuietBridge = {
    get quiet() {
      return quiet;
    },
    register(name, hooks = {}) {
      // A parser-time splash hint or a same-turn mode change must take effect
      // before any newly registered work starts, not on the next observer tick.
      if (wantQuiet() !== quiet) {
        apply();
      }
      const key = String(name);
      const rec: Rec = { suspend: hooks.suspend, resume: hooks.resume, suspended: false };
      modules.get(key)?.dispose?.();
      modules.set(key, rec);
      if (quiet) {
        rec.suspended = true;
        call(key, rec.suspend);
      }
      return rec;
    },
    unregister(name) {
      const key = String(name);
      modules.get(key)?.dispose?.();
      return modules.delete(key);
    },
    interval(name, fn, ms) {
      if (wantQuiet() !== quiet) {
        apply();
      }
      let id: ReturnType<typeof setInterval> | 0 = 0;
      const rec: Rec = {
        suspend: () => {
          if (id) {
            clearInterval(id);
          }
          id = 0;
        },
        resume: () => {
          if (!id) {
            id = setInterval(fn, ms);
          }
        },
        suspended: false,
      };
      rec.dispose = rec.suspend;
      modules.get(String(name))?.dispose?.();
      modules.set(String(name), rec);
      if (quiet) {
        rec.suspended = true;
      } else {
        id = setInterval(fn, ms);
      }
      return true;
    },
    loadSignature,
    get signatureMotion() {
      return signatureMotion;
    },
    list: () => [...modules].map(([name, rec]) => ({ name, suspended: rec.suspended })),
  };
  const frozen = Object.freeze(bridge);
  const publicBridge = (parser && existing) || frozen;
  parser?.adopt(frozen);

  // Same as the other native boots: readable accessor, assignments ignored
  // (a late strict-mode `window.__pinkieQuiet = …` must not throw).
  Object.defineProperty(target, QUIET_KEY, {
    get: () => publicBridge,
    set: () => undefined,
    enumerable: true,
    configurable: false,
  });
  const pinkie = (target.Pinkie ?? (target.Pinkie = {})) as Record<string, unknown>;
  pinkie.quiet ??= publicBridge;

  target.addEventListener?.(GATEWAY_READY_EVENT, tell);
  let observer: MutationObserver | null = null;
  if (typeof MutationObserver === "function") {
    observer = observe(root, apply, {
      attributes: true,
      attributeFilter: [MODE_ATTR, SPLASH_METRE_ATTR],
    });
  }
  doc.addEventListener("DOMContentLoaded", loadLegacy, { once: true });
  // The native module normally runs during interactive readiness, before
  // deferred classic scripts have finished. The legacy quiet loader waits
  // for DOMContentLoaded on a classic startup; preserve that boundary.
  // A genuinely late import may miss DOMContentLoaded, so also try at load.
  target.addEventListener?.("load", loadLegacy);
  if (doc.readyState === "complete") {
    queueMicrotask(loadLegacy);
  }
  teardown = () => {
    disposed = true;
    doc.removeEventListener("DOMContentLoaded", loadLegacy);
    target.removeEventListener?.("load", loadLegacy);
    observer?.disconnect();
    stopRenew();
    for (const rec of modules.values()) {
      rec.dispose?.();
    }
    pacing?.dispose();
    target.removeEventListener?.(GATEWAY_READY_EVENT, tell);
  };
  // A parser registration may already be suspended for a splash that
  // resolved back to classic before this module loaded (false → false).
  if (parser && !wantQuiet()) {
    syncEntries();
  }
  apply();
  return publicBridge;
}

/** Stops the observer, renewal timer and gateway listener of the last install. */
export function resetQuietForTests(): void {
  teardown?.();
  teardown = null;
}
