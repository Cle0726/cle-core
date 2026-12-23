import {
  createSplashController,
  takeDockedSplash,
  type MetreBrand,
  type SplashAssetResolver,
  type SplashController,
  type SplashControllerWindow,
  type SplashFxApi,
  type SplashMotion,
} from "./splash.ts";

// K6 boot replacement for legacy `laolao-splash.js`. Stays inert when
// `#laolao-splash` is absent (pure cle-core C7 baseline) or when the legacy
// script already claimed it (`dataset.laolaoSplashController === "1"`).

const ASSET_HOOK = "__pinkieAsset";
const METRE_BRAND_KEY = "__pinkieMetreBrand";
const SPLASH_ID = "laolao-splash";

export type SplashBootRoot = Record<string, unknown> & {
  document?: Document;
  sessionStorage?: Pick<Storage, "getItem" | "removeItem">;
  localStorage?: Pick<Storage, "getItem">;
  PinkieMotion?: SplashMotion;
  PinkieSplashFx?: SplashFxApi;
  [METRE_BRAND_KEY]?: MetreBrand;
};

function mountNow(root: SplashBootRoot): SplashController | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }
  const splash = doc.getElementById(SPLASH_ID);
  if (!splash) {
    return null;
  }
  // Legacy `laolao-splash.js` (or a previous install) already owns it.
  if (splash.dataset.laolaoSplashController === "1") {
    return null;
  }
  // Unlike a cold start, this route must uncover the live companion before
  // waiting for the motion provider or consulting session/local storage.
  const docked = takeDockedSplash(doc, root as unknown as SplashControllerWindow);
  if (docked) {
    splash.dataset.laolaoSplashNative = "1";
    return docked;
  }
  const motion = root.PinkieMotion;
  if (!motion) {
    return null;
  }
  const storage = root.sessionStorage;
  const local = root.localStorage;
  if (!storage || !local) {
    return null;
  }

  const resolveAsset: SplashAssetResolver | undefined =
    typeof root[ASSET_HOOK] === "function"
      ? (p) => String((root[ASSET_HOOK] as (path: string) => unknown)(p))
      : undefined;

  // Resolved lazily so either native `splash-fx-boot.ts` or legacy
  // `laolao-splash-fx.js` can provide `window.PinkieSplashFx` by the time
  // `startFx()` runs.
  const splashFx: SplashFxApi = {
    play: (opts) => root.PinkieSplashFx?.play?.(opts),
  };

  const metreBrand: MetreBrand | undefined = root[METRE_BRAND_KEY];

  const controller = createSplashController({
    document: doc,
    window: root as unknown as SplashControllerWindow,
    sessionStorage: storage,
    localStorage: local,
    motion,
    splashFx,
    metreBrand,
    resolveAsset,
  });
  if (controller) {
    splash.dataset.laolaoSplashNative = "1";
  }
  return controller;
}

export function installSplash(
  root: SplashBootRoot = globalThis as unknown as SplashBootRoot,
): SplashController | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }
  const mounted = mountNow(root);
  if (mounted) {
    return mounted;
  }
  // Legacy `laolao-splash.js` already owns it; never retry.
  if (doc.getElementById(SPLASH_ID)?.dataset.laolaoSplashController === "1") {
    return null;
  }
  // Module scripts can run while `readyState` is already "interactive" but
  // before later `<script defer>` (e.g. `laolao-motion.js`) has set
  // `PinkieMotion`, so retry on both DOMContentLoaded and load.
  if (doc.readyState !== "complete") {
    const win = root as unknown as Window;
    let done = false;
    const tryMount = () => {
      if (done) {
        return;
      }
      if (mountNow(root)) {
        done = true;
        doc.removeEventListener("DOMContentLoaded", tryMount);
        win.removeEventListener?.("load", tryMount);
      }
    };
    doc.addEventListener("DOMContentLoaded", tryMount, { once: true });
    win.addEventListener?.("load", tryMount, { once: true });
  }
  return null;
}
