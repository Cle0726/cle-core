import {
  ANCHOR,
  FACE,
  MUST,
  SPLASH_FX_TIMINGS,
  createBrowserSplashFxEnv,
  getSplashFxAssetUrls,
  isSplashFxSupported,
  mountSplashFx,
  type SplashFxAssetUrls,
  type SplashFxEnv,
  type SplashFxHandle,
  type SplashFxMountOptions,
} from "./splash-fx.ts";
// K6 boot replacement for legacy `laolao-splash-fx.js`: publishes
// `window.PinkieSplashFx` backed by the native `./splash-fx.ts` module, and
// keeps a legacy global intact. Both owners share the scoped progress handoff.
import { installSplashProgressOwnership } from "./splash-progress-ownership.ts";

const ASSET_HOOK = "__pinkieAsset";
const TEST_KEY = "_test";

export interface PinkieSplashFxPlayOptions {
  host?: HTMLElement | null;
  onImpact?: () => void;
}

export interface PinkieSplashFxHandle {
  readonly ready: Promise<void>;
  readonly active: boolean;
  finish(): Promise<void>;
  abort(): void;
}

export interface PinkieSplashFxTestMeta {
  readonly ANCHOR: typeof ANCHOR;
  readonly FACE: typeof FACE;
  readonly MUST: typeof MUST;
  readonly timings: {
    readonly FINISH: number;
    readonly EXIT_DELAY: number;
    readonly CHARGE: number;
    readonly IMPACT: number;
    readonly HOLE: number;
    readonly OPENING: number;
  };
}

export interface PinkieSplashFxApi {
  supported(): boolean;
  play(options?: PinkieSplashFxPlayOptions): PinkieSplashFxHandle | null;
  assetUrls(): SplashFxAssetUrls;
  readonly [TEST_KEY]: PinkieSplashFxTestMeta;
}

export type SplashFxBootRoot = Record<string, unknown> & {
  document?: Document;
  PinkieSplashFx?: unknown;
};

export function createPinkieSplashFx(
  root: SplashFxBootRoot = globalThis as unknown as SplashFxBootRoot,
): PinkieSplashFxApi {
  const resolveEnv = (): SplashFxEnv | null => {
    if (!root.document) {
      return null;
    }
    const env = createBrowserSplashFxEnv(root as unknown as Window, root.document);
    const resolveAsset = readAssetResolver();
    return resolveAsset ? { ...env, resolveAsset } : env;
  };

  const readAssetResolver = (): ((path: string) => string) | undefined => {
    if (typeof root[ASSET_HOOK] === "function") {
      return (path: string) => String((root[ASSET_HOOK] as (p: string) => unknown)(path));
    }
    return undefined;
  };

  return {
    supported(): boolean {
      const env = resolveEnv();
      return env ? isSplashFxSupported(env) : false;
    },
    play(options: PinkieSplashFxPlayOptions = {}): PinkieSplashFxHandle | null {
      if (!options.host) {
        return null;
      }
      const env = resolveEnv();
      if (!env) {
        return null;
      }
      const handle: SplashFxHandle | null = mountSplashFx(env, {
        host: options.host,
        onImpact: options.onImpact,
      } satisfies SplashFxMountOptions);
      if (!handle) {
        return null;
      }
      return {
        get ready() {
          return handle.ready;
        },
        get active() {
          return handle.active;
        },
        finish: () => handle.finish(),
        abort: () => handle.dispose(),
      };
    },
    assetUrls(): SplashFxAssetUrls {
      return getSplashFxAssetUrls(readAssetResolver());
    },
    [TEST_KEY]: {
      ANCHOR,
      FACE,
      MUST,
      timings: {
        FINISH: SPLASH_FX_TIMINGS.FINISH,
        EXIT_DELAY: SPLASH_FX_TIMINGS.EXIT_DELAY,
        CHARGE: SPLASH_FX_TIMINGS.CHARGE,
        IMPACT: SPLASH_FX_TIMINGS.IMPACT,
        HOLE: SPLASH_FX_TIMINGS.HOLE,
        OPENING: SPLASH_FX_TIMINGS.OPENING,
      },
    },
  };
}

export function installSplashFx(
  root: SplashFxBootRoot = globalThis as unknown as SplashFxBootRoot,
): PinkieSplashFxApi | null {
  installSplashProgressOwnership(root.document);
  // Legacy `laolao-splash-fx.js` or a previous install already owns the global.
  if (root.PinkieSplashFx !== undefined) {
    return null;
  }
  const api = createPinkieSplashFx(root);
  root.PinkieSplashFx = api;
  return api;
}
