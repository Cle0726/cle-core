import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import type {
  StudyDeskHost,
  StudyGameFxHost,
  StudyGameHost,
  StudyLoadoutApi,
} from "../../lib/study-game-modes/types.ts";
/**
 * K6: native boot for the study-game world map (study-desk view `gamemap`,
 * 「上岸之书」), replacing `ui/injections/laolao-game-world.js` (+ `.css`).
 *
 * The map itself is the K6-22b port in `lib/study-game-modes/world.ts`; this
 * file only wires it to the page (same shape as game-exam-boot.ts, #611):
 *
 * - Published under the injection's existing name `window.__pinkieGameWorld`
 *   (`{ layout }`, as before) — no new global name. The bridge is a getter
 *   whose setter ignores writes (#432). cle-core's module runs before the
 *   deferred legacy scripts, so the injection's first-line
 *   `if (window.__pinkieGameWorld) return` guard makes it step aside. If
 *   something already owns the name, this stays inert.
 * - The study desk, game host, FX engine and loadout are read live from the
 *   names the other (still injected) pieces publish — `__pinkieStudyDesk`,
 *   `__pinkieGame`, `__pinkieGameFx`, `__pinkieLoadout` — and never written.
 *   The view is registered with the injection's own retry (every 150 ms, give
 *   up after 20 s); no DOM observer.
 * - The 3D book scene is registered with the FX engine when the view is
 *   registered (the desk is there, so this is a Pinkie page) and again on
 *   `pinkie:gamefx-ready`, as the injection listened. Unlike the injection it is
 *   not tried at install time: reading the lazy native `__pinkieGameFx` would
 *   create the FX engine on a bare cle-core page. The scene is only used by the
 *   `gamemap` view, which needs the desk, so nothing visible changes.
 */
import { createWorldMode, type WorldModeDeps } from "../../lib/study-game-modes/world.ts";

const BRIDGE = "__pinkieGameWorld";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
const LOADOUT = "__pinkieLoadout";
const FX_READY = "pinkie:gamefx-ready";
export const GAME_WORLD_RETRY_MS = 150;
export const GAME_WORLD_RETRY_LIMIT_MS = 20_000;

type WorldMode = ReturnType<typeof createWorldMode>;

/** What the injection published, frozen. */
export type GameWorldBridge = Readonly<Pick<WorldMode, "layout">>;

export type GameWorldTarget = {
  document?: Document;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  [key: string]: unknown;
};

export type GameWorldBootOptions = {
  /** Mode factory (tests). Defaults to {@link createWorldMode}. */
  create?: (deps: WorldModeDeps) => WorldMode;
  /** Desk host to register with; defaults to the live `window.__pinkieStudyDesk`. */
  desk?: () => StudyDeskHost | null;
};

export interface GameWorldBoot {
  bridge: GameWorldBridge;
  /** True once the `gamemap` view is registered with the desk. */
  registered: () => boolean;
  /** Stops the registration retry and the FX-ready listener. */
  dispose: () => void;
}

/**
 * Publish `window.__pinkieGameWorld` and register the `gamemap` view. Returns
 * null (and changes nothing) when there is no document or the name is taken.
 */
export function installGameWorld(
  target: GameWorldTarget = globalThis as unknown as GameWorldTarget,
  options: GameWorldBootOptions = {},
): GameWorldBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const live = <T>(key: string): T | null => (target[key] as T | undefined) ?? null;
  const desk = options.desk ?? (() => nativeGameHost(target) ?? live<StudyDeskHost>(DESK));
  const create = options.create ?? createWorldMode;
  // Getters, so each use sees whatever the other study-desk pieces have published by then.
  const mode = create({
    get desk() {
      return desk();
    },
    get game() {
      return live<StudyGameHost>(GAME);
    },
    get fx() {
      return live<StudyGameFxHost>(FX);
    },
    get loadout() {
      return live<StudyLoadoutApi>(LOADOUT);
    },
    document: doc,
  });
  const bridge: GameWorldBridge = Object.freeze({ layout: mode.layout });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieGameWorld = …` writes from the injection are ignored (#432).
    set: () => {},
  });

  const onFxReady = (): void => {
    mode.registerBookScene();
  };
  target.addEventListener?.(FX_READY, onFxReady);

  // register() also registers the book scene once the desk accepts the view.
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
    }, GAME_WORLD_RETRY_MS);
    giveUp = setTimeout(stop, GAME_WORLD_RETRY_LIMIT_MS);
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
