/**
 * K6 metre-fav boot: native replacement for super-pinkie's
 * `ui/injections/laolao-metre-fav.js` (star / favourite models in the Metre
 * engine menu and the native model picker).
 *
 * The behaviour itself lives in `createMetreFav` (`./metre-fav.ts`); this boot
 * only wires it to the page globals — `document`, `localStorage` and the shared
 * `Pinkie.domWatch` observer — and publishes the `window.Pinkie.metre.fav`
 * contract that `laolao-model-picker.js` still calls (`pickerFavs` /
 * `decoratePicker`).
 *
 * Inert when the legacy injection is loaded: the decision waits for
 * DOMContentLoaded (or runs at once if the document is already past
 * `loading`), by which time every deferred injection has already run, so an
 * existing `Pinkie.metre.fav` means the legacy copy owns it. Zero new observers
 * or timers (menus are discovered through `Pinkie.domWatch.watch`), no new
 * `window.__*`.
 *
 * Source: ui/injections/laolao-metre-fav.js
 */
import {
  KEY,
  createMetreFav,
  type MetreFavApi,
  type MetreFavDomWatch,
  type MetreFavStorage,
} from "./metre-fav.ts";

/** The globals this boot reads; `window` in production, a stub in tests. */
export interface MetreFavTarget {
  document: Document;
  localStorage?: MetreFavStorage;
  Pinkie?: unknown;
  [key: string]: unknown;
}

/** Shape of the legacy `window.Pinkie.metre.fav` contract. */
export interface MetreFavBridge {
  KEY: string;
  read: MetreFavApi["read"];
  toggle: MetreFavApi["toggle"];
  decorate: MetreFavApi["decorate"];
  pickerFavs: MetreFavApi["pickerFavs"];
  decoratePicker: MetreFavApi["decoratePicker"];
}

export interface MetreFavBoot {
  api: MetreFavApi;
  bridge: MetreFavBridge;
  dispose(): void;
}

interface MetreHost {
  pinkie: Record<string, unknown>;
  metre: Record<string, unknown>;
}

function resolveMetreHost(target: MetreFavTarget): MetreHost | null {
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie !== null &&
    existingPinkie !== undefined &&
    typeof existingPinkie !== "object"
  ) {
    return null;
  }
  const pinkie = (existingPinkie as Record<string, unknown> | null | undefined) ?? {};
  const existingMetre = pinkie.metre;
  if (existingMetre !== null && existingMetre !== undefined && typeof existingMetre !== "object") {
    return null;
  }
  const metre = (existingMetre as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(metre, "fav")) {
    return null;
  }
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  if (metre !== existingMetre) {
    pinkie.metre = metre;
  }
  return { pinkie, metre };
}

function resolveStorage(target: MetreFavTarget): MetreFavStorage | undefined {
  try {
    return target.localStorage;
  } catch {
    // Storage access can throw (blocked cookies, sandboxed frames): run without persistence.
    return undefined;
  }
}

/**
 * Installs immediately. Returns null when something else (the legacy
 * injection) already owns `Pinkie.metre.fav`.
 */
export function startMetreFav(target: MetreFavTarget): MetreFavBoot | null {
  const host = resolveMetreHost(target);
  if (!host) {
    return null;
  }
  const { pinkie, metre } = host;
  const watchHost = pinkie.domWatch as { watch?: unknown } | null | undefined;
  const domWatch =
    typeof watchHost?.watch === "function" ? (watchHost as MetreFavDomWatch) : undefined;
  const storage = resolveStorage(target);

  const api = createMetreFav({
    doc: target.document,
    win: target as unknown as Window,
    storage,
    isMetre: () => target.document.documentElement.getAttribute("data-laolao-mode") === "metre",
    domWatch,
  });

  const bridge: MetreFavBridge = {
    KEY,
    read: api.read,
    toggle: api.toggle,
    decorate: api.decorate,
    pickerFavs: api.pickerFavs,
    decoratePicker: api.decoratePicker,
  };
  metre.fav = bridge;

  api.attach();

  return {
    api,
    bridge,
    dispose() {
      api.detach();
      if (metre.fav === bridge) {
        delete metre.fav;
      }
    },
  };
}

/** Boot entry: decides at DOMContentLoaded, after every deferred injection has run. */
export function installMetreFav(target?: MetreFavTarget): () => void {
  const host =
    target ?? (typeof window !== "undefined" ? (window as unknown as MetreFavTarget) : undefined);
  const doc = host?.document;
  if (!host || !doc) {
    return () => {};
  }
  let boot: MetreFavBoot | null = null;
  const start = () => {
    boot = startMetreFav(host);
  };
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
  return () => {
    doc.removeEventListener("DOMContentLoaded", start);
    boot?.dispose();
    boot = null;
  };
}
