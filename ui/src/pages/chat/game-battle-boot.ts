/**
 * K6: native boot for the study-game battle layer (the arena over 背一背 / 讨伐 / 守关, and the
 * study-desk views `gameguard` / `gamehunt`), replacing `ui/injections/laolao-game-battle.js`
 * (+ `.css`).
 *
 * The behaviour is the K6-22a port in `lib/study-game-modes/battle.ts`; this file only wires it
 * to the page:
 *
 * - Published under the injection's existing name `window.__pinkieGameBattle` with the shape the
 *   injection had (`{ attach, arena, monsterEnemy, ultThreshold }`) — no new global name. The
 *   bridge is frozen behind a getter whose setter ignores writes (#432). cle-core's module runs
 *   before the deferred legacy scripts, so the injection's first-line
 *   `if (window.__pinkieGameBattle) return` guard makes it step aside. If something already owns
 *   the name, this stays inert.
 * - Desk, game host, FX engine, stage, form stage, loadout, drill and desk reward are read live
 *   from the names the other study-desk pieces publish and never written. The two views register
 *   with the injection's own retry (every 150 ms, give up after 20 s), and `pinkie:game-open`
 *   hands the guard route to the open pane, as before. No DOM observer.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createBattleMode, type BattleModeDeps } from "../../lib/study-game-modes/battle.ts";
import type {
  StudyDeskHost,
  StudyDrillHost,
  StudyFormStageHost,
  StudyGameFxHost,
  StudyGameHost,
  StudyLoadoutApi,
  StudyRewardHost,
  StudyStageHost,
} from "../../lib/study-game-modes/types.ts";

const BRIDGE = "__pinkieGameBattle";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
const STAGE = "__pinkieGameStage";
const FORM_STAGE = "__pinkieFormStage";
const LOADOUT = "__pinkieLoadout";
const DRILL = "__pinkieDrill";
const REWARD = "__pinkieDeskReward";
export const GAME_BATTLE_RETRY_MS = 150;
export const GAME_BATTLE_RETRY_LIMIT_MS = 20_000;

type BattleMode = ReturnType<typeof createBattleMode>;

/** What the injection published, frozen. */
export type GameBattleBridge = Readonly<
  Pick<BattleMode, "attach" | "arena" | "monsterEnemy" | "ultThreshold">
>;

export type GameBattleTarget = {
  document?: Document;
  addEventListener?: EventTarget["addEventListener"];
  removeEventListener?: EventTarget["removeEventListener"];
  [key: string]: unknown;
};

export type GameBattleBootOptions = {
  /** Mode factory (tests). Defaults to {@link createBattleMode}. */
  create?: (deps: BattleModeDeps) => BattleMode;
};

export interface GameBattleBoot {
  bridge: GameBattleBridge;
  /** True once `gameguard` / `gamehunt` are registered with the desk. */
  registered: () => boolean;
  /** Stops the registration retry and the `pinkie:game-open` listener. */
  dispose: () => void;
}

/**
 * Publish `window.__pinkieGameBattle` and register the battle views. Returns null (and changes
 * nothing) when there is no document or the name is taken.
 */
export function installGameBattle(
  target: GameBattleTarget = globalThis as unknown as GameBattleTarget,
  options: GameBattleBootOptions = {},
): GameBattleBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const live = <T>(key: string): T | null => (target[key] as T | undefined) ?? null;
  const create = options.create ?? createBattleMode;

  // Getters, so each use sees whatever the other study-desk pieces have published by then.
  const mode = create({
    get desk() {
      return nativeGameHost(target) ?? live<StudyDeskHost>(DESK);
    },
    get game() {
      return live<StudyGameHost>(GAME);
    },
    get fx() {
      return live<StudyGameFxHost>(FX);
    },
    get stage() {
      return live<StudyStageHost>(STAGE);
    },
    get formStage() {
      return live<StudyFormStageHost>(FORM_STAGE);
    },
    get loadout() {
      return live<StudyLoadoutApi>(LOADOUT);
    },
    get drill() {
      return live<StudyDrillHost>(DRILL);
    },
    get reward() {
      return live<StudyRewardHost>(REWARD);
    },
    document: doc,
  });
  const bridge: GameBattleBridge = Object.freeze({
    attach: mode.attach,
    arena: mode.arena,
    monsterEnemy: mode.monsterEnemy,
    ultThreshold: mode.ultThreshold,
  });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieGameBattle = …` writes from the injection are ignored (#432).
    set: () => {},
  });

  const unbind =
    typeof target.addEventListener === "function"
      ? mode.bindOpenEvent(target as unknown as EventTarget)
      : () => {};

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
    }, GAME_BATTLE_RETRY_MS);
    giveUp = setTimeout(stop, GAME_BATTLE_RETRY_LIMIT_MS);
  }
  return {
    bridge,
    registered: () => registered,
    dispose: () => {
      stop();
      unbind();
    },
  };
}
