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
const PARSER_FALLBACK = Symbol.for("pinkie.splash.parser-fallback.v1");

type ParserFallback = { prepare(): void; stop(): void };

function getParserFallback(splash: HTMLElement): ParserFallback | undefined {
  const fallback = (splash as unknown as Record<symbol, Partial<ParserFallback> | undefined>)[
    PARSER_FALLBACK
  ];
  if (typeof fallback?.prepare === "function" && typeof fallback.stop === "function") {
    return fallback as ParserFallback;
  }
  return undefined;
}

export type SplashBootRoot = Record<string, unknown> & {
  document?: Document;
  sessionStorage?: Pick<Storage, "getItem" | "removeItem">;
  localStorage?: Pick<Storage, "getItem">;
  PinkieMotion?: SplashMotion;
  PinkieSplashFx?: SplashFxApi;
  [METRE_BRAND_KEY]?: MetreBrand;
};

function readStorage(storage: Pick<Storage, "getItem">, name: string): string | null {
  try {
    return storage.getItem(name);
  } catch {
    return null;
  }
}

function mountNow(root: SplashBootRoot): SplashController | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }
  const splash = doc.getElementById(SPLASH_ID);
  if (!splash) {
    return null;
  }
  const parser = getParserFallback(splash);
  // Legacy `laolao-splash.js` (or a previous install) already owns it.
  if (splash.dataset.laolaoSplashController === "1") {
    parser?.stop();
    return null;
  }
  // Unlike a cold start, this route must uncover the live companion before
  // waiting for the motion provider or consulting session/local storage.
  const docked = takeDockedSplash(doc, root as unknown as SplashControllerWindow);
  if (docked) {
    parser?.stop();
    splash.dataset.laolaoSplashNative = "1";
    return docked;
  }
  const motion = root.PinkieMotion;
  if (!motion) {
    return null;
  }
  let storage: SplashBootRoot["sessionStorage"];
  let local: SplashBootRoot["localStorage"];
  try {
    storage = root.sessionStorage;
    local = root.localStorage;
  } catch {
    // A denied storage getter must not discard the parser recovery path.
    return null;
  }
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

  parser?.prepare();
  let controller: SplashController | null;
  try {
    controller = createSplashController({
      document: doc,
      window: root as unknown as SplashControllerWindow,
      // WebViews may expose storage objects whose individual operations
      // throw. Keep the normal mode/source fallbacks usable in that case.
      sessionStorage: {
        getItem: (name) => readStorage(storage, name),
        removeItem: (name) => {
          try {
            storage.removeItem(name);
          } catch {
            // This handoff is trusted only while it remains readable.
          }
        },
      },
      localStorage: { getItem: (name) => readStorage(local, name) },
      motion,
      splashFx,
      metreBrand,
      resolveAsset,
    });
  } catch (error) {
    // Do not strand an unclaimed parser overlay if native boot aborts.
    if (parser) {
      delete splash.dataset.laolaoSplashController;
    }
    throw error;
  }
  if (controller) {
    parser?.stop();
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
