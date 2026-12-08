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
 * `{ quiet, register, unregister, interval }`, sets `data-pinkie-quiet` on the
 * root and fires `pinkie:quiet-change {quiet}`. `rest-boot` already reads it.
 * Alias: `window.Pinkie.quiet`.
 *
 * Not migrated here (stays with the injection / quiet-pacing.ts): the global
 * setInterval pacing wrapper, the WebSocket proxy and the legacy script loader.
 *
 * Inert when a legacy injection already owns `__pinkieQuiet`, so the two never
 * run side by side. Must be installed before `installRest`.
 */

export const QUIET_CHANGE_EVENT = "pinkie:quiet-change";
export const QUIET_ATTR = "data-pinkie-quiet";
const QUIET_KEY = "__pinkieQuiet";
const MODE_ATTR = "data-laolao-mode";

export type QuietHooks = { suspend?: () => void; resume?: () => void };

export type QuietBridge = {
  readonly quiet: boolean;
  register: (name: string, hooks?: QuietHooks) => unknown;
  unregister: (name: string) => boolean;
  interval: (name: string, fn: () => void, ms: number) => boolean;
  /** Re-read the mode attribute now (the observer does this on its own). */
  _apply: () => void;
};

type QuietTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: () => void) => void;
  dispatchEvent?: (event: Event) => boolean;
};

type Rec = {
  suspend?: () => void;
  resume?: () => void;
  suspended: boolean;
};

let observer: MutationObserver | null = null;

/** Installs the quiet scheduler. Returns it, or null when legacy owns it / no DOM. */
export function installQuiet(
  target: QuietTarget = globalThis as unknown as QuietTarget,
): QuietBridge | null {
  const doc = target.document;
  if (!doc?.documentElement || Object.hasOwn(target, QUIET_KEY)) {
    return null;
  }
  const root = doc.documentElement;
  const modules = new Map<string, Rec>();
  let quiet = false;

  const call = (name: string, fn?: () => void): void => {
    try {
      fn?.();
    } catch (error) {
      console.warn("[pinkie-quiet]", name, error);
    }
  };

  const apply = (): void => {
    const next = root.getAttribute(MODE_ATTR) === "metre";
    if (next === quiet) {
      return;
    }
    quiet = next;
    root.toggleAttribute(QUIET_ATTR, quiet);
    for (const [name, rec] of modules) {
      if (quiet && !rec.suspended) {
        rec.suspended = true;
        call(name, rec.suspend);
      } else if (!quiet && rec.suspended) {
        rec.suspended = false;
        call(name, rec.resume);
      }
    }
    try {
      target.dispatchEvent?.(new CustomEvent(QUIET_CHANGE_EVENT, { detail: { quiet } }));
    } catch {
      // Listener failures must not break the scheduler.
    }
  };

  const bridge: QuietBridge = {
    get quiet() {
      return quiet;
    },
    register(name, hooks = {}) {
      const key = String(name);
      const rec: Rec = { suspend: hooks.suspend, resume: hooks.resume, suspended: false };
      modules.set(key, rec);
      if (quiet) {
        rec.suspended = true;
        call(key, rec.suspend);
      }
      return rec;
    },
    unregister(name) {
      return modules.delete(String(name));
    },
    interval(name, fn, ms) {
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
      modules.set(String(name), rec);
      if (quiet) {
        rec.suspended = true;
      } else {
        id = setInterval(fn, ms);
      }
      return true;
    },
    _apply: apply,
  };

  Object.defineProperty(target, QUIET_KEY, {
    value: Object.freeze(bridge),
    configurable: true,
    enumerable: true,
  });
  const pinkie = (target.Pinkie ?? (target.Pinkie = {})) as Record<string, unknown>;
  pinkie.quiet ??= bridge;

  if (typeof MutationObserver === "function") {
    observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: [MODE_ATTR] });
  }
  apply();
  return bridge;
}

export function resetQuietForTests(
  target: QuietTarget = globalThis as unknown as QuietTarget,
): void {
  observer?.disconnect();
  observer = null;
  delete target[QUIET_KEY];
}
