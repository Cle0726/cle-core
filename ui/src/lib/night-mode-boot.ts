/**
 * K6-17 night boot: native replacement for super-pinkie
 * `ui/injections/laolao-night.js`.
 *
 * Keeps `html[data-pinkie-night]` in step with the native colour scheme:
 *  - applied synchronously when the boot module runs from saved `themeMode`
 *    and system colour scheme; this is not a parser-time first-paint guarantee;
 *  - re-applied from `applyStartupPresentation` (the single writer of
 *    `data-theme-mode`) through {@link syncNightMode}. No MutationObserver is
 *    needed: the native theme controller calls us after it writes the attribute;
 *  - re-applied when the system colour scheme, `storage` or `pageshow` change;
 *  - tells the macOS shell about the appearance through
 *    `webkit.messageHandlers.laolaoWindowControl` and fires `pinkie:night`.
 *
 * Contract preserved for not-yet-migrated readers (`laolao-sidebar`,
 * `laolao-study-desk`, `laolao-metre-cat`): `window.__pinkieNight` with
 * `{ on, apply, setMode, toggle }`, plus the new `window.Pinkie.night` alias.
 * When a legacy injection already owns `window.__pinkieNight` this installer is
 * inert; both would write the same attribute anyway.
 */
import {
  NIGHT_SETTINGS_PREFIX,
  readSavedThemeMode,
  resolveNight,
  type ThemeMode,
} from "./night-mode.ts";

export type NightBridge = {
  readonly on: boolean;
  apply: () => void;
  setMode: (mode: string, element?: unknown) => boolean;
  toggle: (element?: unknown) => boolean;
};

type NightTarget = Record<string, unknown> & {
  document?: Document;
  location?: Location;
  localStorage?: Storage;
  matchMedia?: (query: string) => MediaQueryList;
  addEventListener?: (type: string, listener: () => void) => void;
  dispatchEvent?: (event: Event) => boolean;
};

let activeApply: (() => void) | null = null;

/** Candidate settings keys, in the exact order the injection scans them. */
export function nightSettingsKeys(
  location: Pick<Location, "protocol" | "host" | "hostname">,
  currentGateway: string | null,
): string[] {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const pageGateway = `${protocol}//${location.host}`;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const gateway = local ? `${protocol}//${location.hostname}:18789` : pageGateway;
  return [
    currentGateway ? `${NIGHT_SETTINGS_PREFIX}:${currentGateway.replace(/\/$/, "")}` : "",
    `${NIGHT_SETTINGS_PREFIX}:${gateway}`,
    `${NIGHT_SETTINGS_PREFIX}:${pageGateway}`,
    `${NIGHT_SETTINGS_PREFIX}:default`,
    NIGHT_SETTINGS_PREFIX,
  ];
}

/**
 * Installs the night bridge. Returns it, or null when a foreign
 * `__pinkieNight` already exists (legacy injection owns it) or there is no DOM.
 */
export function installNightMode(
  target: NightTarget = globalThis as unknown as NightTarget,
  readActiveMode?: () => ThemeMode,
): NightBridge | null {
  const doc = target.document;
  if (!doc?.documentElement || Object.hasOwn(target, "__pinkieNight")) {
    return null;
  }
  const root = doc.documentElement;
  const media =
    typeof target.matchMedia === "function"
      ? target.matchMedia("(prefers-color-scheme: dark)")
      : null;

  const savedMode =
    readActiveMode ??
    ((): ThemeMode => {
      try {
        const location = target.location;
        const storage = target.localStorage;
        if (!location || !storage) {
          return "dark";
        }
        const protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const currentGateway = storage.getItem(
          `openclaw.control.currentGateway.v1:${protocol}//${location.host}`,
        );
        return readSavedThemeMode(nightSettingsKeys(location, currentGateway), (key) =>
          storage.getItem(key),
        );
      } catch {
        return "dark";
      }
    });
  const resolve = (mode = savedMode()): boolean =>
    resolveNight({
      nativeMode: root.getAttribute("data-theme-mode"),
      savedMode: mode,
      systemDark: Boolean(media?.matches),
    });

  let published = false;
  let last: boolean | null = null;
  let lastMode: ThemeMode | null = null;
  const apply = (): void => {
    // A late foreign owner must not race the native writer or its listeners.
    if (published && target["__pinkieNight"] !== bridge) {
      return;
    }
    const mode = savedMode();
    const night = resolve(mode);
    if (night === last && mode === lastMode) {
      return;
    }
    last = night;
    lastMode = mode;
    root.toggleAttribute("data-pinkie-night", night);
    try {
      const handlers = (
        target as {
          webkit?: { messageHandlers?: Record<string, { postMessage?: (m: unknown) => void }> };
        }
      ).webkit?.messageHandlers;
      handlers?.laolaoWindowControl?.postMessage?.({ action: "appearance", dark: night, mode });
    } catch {
      // Not running inside the macOS shell.
    }
    target.dispatchEvent?.(new CustomEvent("pinkie:night", { detail: night }));
  };

  const setMode = (mode: string, element?: unknown): boolean => {
    if (published && target["__pinkieNight"] !== bridge) {
      return false;
    }
    if (mode !== "light" && mode !== "dark") {
      return false;
    }
    const shell = doc.querySelector?.("openclaw-app-shell") as {
      context?: { theme?: { setMode?: (mode: string, element?: unknown) => void } };
    } | null;
    const theme = shell?.context?.theme;
    if (typeof theme?.setMode !== "function") {
      return false;
    }
    theme.setMode(mode, element);
    return true;
  };

  const bridge: NightBridge = {
    get on() {
      return Boolean(last);
    },
    apply,
    setMode,
    toggle: (element) => setMode(resolve() ? "light" : "dark", element),
  };

  apply();
  // The synchronous initial notification can itself install a foreign bridge.
  if (Object.hasOwn(target, "__pinkieNight")) {
    return null;
  }
  media?.addEventListener?.("change", () => setTimeout(apply, 0));
  target.addEventListener?.("storage", apply);
  target.addEventListener?.("pageshow", apply);
  activeApply = apply;

  Object.defineProperty(target, "__pinkieNight", {
    value: bridge,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  published = true;
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie === null ||
    existingPinkie === undefined ||
    typeof existingPinkie === "object"
  ) {
    const pinkie: Record<string, unknown> =
      (existingPinkie as Record<string, unknown> | null) ?? {};
    if (pinkie !== existingPinkie) {
      target.Pinkie = pinkie;
    }
    if (!Object.hasOwn(pinkie, "night")) {
      Object.defineProperty(pinkie, "night", {
        // Keep both existing names in step if a deferred legacy script takes over.
        get: () => target["__pinkieNight"],
        enumerable: true,
        configurable: true,
      });
    }
  }
  return bridge;
}

/**
 * Called by the native theme publisher right after it writes
 * `data-theme-mode`; replaces the injection's MutationObserver.
 */
export function syncNightMode(): void {
  activeApply?.();
}

/** Test hook: forget the installed bridge. */
export function resetNightModeForTests(): void {
  activeApply = null;
}
