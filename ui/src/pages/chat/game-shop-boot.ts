/**
 * K6: native boot for the study-game shop, gacha, wardrobe and codex (study-desk views
 * `gameshop` / `gamegacha` / `gamewardrobe` / `gamecodex`), replacing
 * `ui/injections/laolao-game-shop.js` (+ `.css`).
 *
 * The views themselves are the K6-22b port in `lib/study-game-modes/shop.ts`; this file only
 * wires them to the page:
 *
 * - Published under the injection's existing name `window.__pinkieGameShop` with the shape
 *   the injection had (`{ RARITY, preview }`) — no new global name. The bridge is frozen
 *   behind a getter whose setter ignores writes (#432). cle-core's module runs before the
 *   deferred legacy scripts, so the injection's first-line `if (window.__pinkieGameShop)
 *   return` guard makes it step aside. If something already owns the name, this stays inert.
 * - Desk, game host, FX engine, loadout, battle stage and form stage are read live from the
 *   names the other study-desk pieces publish (`__pinkieStudyDesk`, `__pinkieGame`,
 *   `__pinkieGameFx`, `__pinkieLoadout`, `__pinkieGameStage`, `__pinkieFormStage`) and never
 *   written. The views register with the injection's own retry (every 150 ms, give up after
 *   20 s); the gacha scene is registered again on `pinkie:gamefx-ready`, as before. No DOM
 *   observer.
 * - The 3D gacha asks the FX engine for its WebGL renderer as `renderer()`. Neither the
 *   injected engine nor the native bridge has that name (they expose `_renderer()` /
 *   `getRenderer()`, and the injection also fell back to `window.__pinkieGameFxRenderer`),
 *   so the engine is handed over through a per-engine view that adds it.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createShopMode, type ShopModeDeps } from "../../lib/study-game-modes/shop.ts";
import type {
  StudyDeskHost,
  StudyFormStageHost,
  StudyGameFxHost,
  StudyGameHost,
  StudyLoadoutApi,
  StudyStageHost,
} from "../../lib/study-game-modes/types.ts";

const BRIDGE = "__pinkieGameShop";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
const FX_RENDERER = "__pinkieGameFxRenderer";
// The injected engine's name for its WebGL renderer.
const LEGACY_RENDERER = "_renderer";
const LOADOUT = "__pinkieLoadout";
const STAGE = "__pinkieGameStage";
const FORM_STAGE = "__pinkieFormStage";
const FX_READY = "pinkie:gamefx-ready";
export const GAME_SHOP_RETRY_MS = 150;
export const GAME_SHOP_RETRY_LIMIT_MS = 20_000;

type ShopMode = ReturnType<typeof createShopMode>;

/** What the injection published, frozen. */
export type GameShopBridge = Readonly<Pick<ShopMode, "RARITY" | "preview">>;

export type GameShopTarget = {
  document?: Document;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  [key: string]: unknown;
};

export type GameShopBootOptions = {
  /** Mode factory (tests). Defaults to {@link createShopMode}. */
  create?: (deps: ShopModeDeps) => ShopMode;
  /** Desk host to register with; defaults to the live `window.__pinkieStudyDesk`. */
  desk?: () => StudyDeskHost | null;
};

export interface GameShopBoot {
  bridge: GameShopBridge;
  /** True once the four views are registered with the desk. */
  registered: () => boolean;
  /** Stops the registration retry and the FX-ready listener. */
  dispose: () => void;
}

type FxLike = StudyGameFxHost & {
  getRenderer?: () => unknown;
  [LEGACY_RENDERER]?: () => unknown;
};

/**
 * Publish `window.__pinkieGameShop` and register the shop views. Returns null (and changes
 * nothing) when there is no document or the name is taken.
 */
export function installGameShop(
  target: GameShopTarget = globalThis as unknown as GameShopTarget,
  options: GameShopBootOptions = {},
): GameShopBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const live = <T>(key: string): T | null => (target[key] as T | undefined) ?? null;
  const desk = options.desk ?? (() => nativeGameHost(target) ?? live<StudyDeskHost>(DESK));
  const create = options.create ?? createShopMode;

  const fxViews = new WeakMap<object, StudyGameFxHost>();
  const fxView = (): StudyGameFxHost | null => {
    const engine = live<FxLike>(FX);
    if (!engine || typeof engine.renderer === "function") {
      return engine;
    }
    let view = fxViews.get(engine);
    if (!view) {
      view = Object.create(engine, {
        renderer: {
          value: () =>
            engine.getRenderer?.() ?? engine[LEGACY_RENDERER]?.() ?? target[FX_RENDERER] ?? null,
        },
      }) as StudyGameFxHost;
      fxViews.set(engine, view);
    }
    return view;
  };

  // Getters, so each use sees whatever the other study-desk pieces have published by then.
  const mode = create({
    get desk() {
      return desk();
    },
    get game() {
      return live<StudyGameHost>(GAME);
    },
    get fx() {
      return fxView();
    },
    get loadout() {
      return live<StudyLoadoutApi>(LOADOUT);
    },
    get stage() {
      return live<StudyStageHost>(STAGE);
    },
    get formStage() {
      return live<StudyFormStageHost>(FORM_STAGE);
    },
    document: doc,
  });
  const bridge: GameShopBridge = Object.freeze({ RARITY: mode.RARITY, preview: mode.preview });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieGameShop = …` writes from the injection are ignored (#432).
    set: () => {},
  });

  const onFxReady = (): void => void mode.registerGachaScene();
  target.addEventListener?.(FX_READY, onFxReady);
  mode.registerGachaScene();

  let registered = mode.register();
  let retry: ReturnType<typeof setInterval> | undefined;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    clearInterval(retry);
    clearTimeout(giveUp);
    retry = giveUp = undefined;
  };
  if (!registered) {
    retry = setInterval(() => {
      if (mode.register()) {
        registered = true;
        stop();
      }
    }, GAME_SHOP_RETRY_MS);
    giveUp = setTimeout(stop, GAME_SHOP_RETRY_LIMIT_MS);
  }
  return {
    bridge,
    registered: () => registered,
    dispose: () => {
      stop();
      target.removeEventListener?.(FX_READY, onFxReady);
    },
  };
}
