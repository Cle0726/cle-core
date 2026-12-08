import {
  createSplashController,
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
  if (doc.readyState === "loading" && !doc.getElementById(SPLASH_ID)) {
    doc.addEventListener(
      "DOMContentLoaded",
      () => {
        mountNow(root);
      },
      { once: true },
    );
  }
  return null;
}
