/**
 * K6: native boot for the study-game battle stage band + shared answer-page
 * SVG controls, replacing `ui/injections/laolao-game-stage.js` (+ `.css`).
 *
 * The stage itself is the K6-22a port in `lib/study-game/stage.ts`; this file
 * only wires it to the page. It is published under the injection's existing
 * name `window.__pinkieGameStage` (read by `laolao-game-practice.js`, which
 * still lives in injections) as a lazy, write-ignoring accessor — no new
 * global name:
 *
 * - Nothing is created until something reads the bridge. The first reader
 *   (the practice page, or the legacy injection's own
 *   `if (window.__pinkieGameStage) return` guard) creates it.
 * - cle-core's module runs before the deferred legacy scripts, so the legacy
 *   injection finds this bridge and returns. If something already owns the
 *   name, this stays inert.
 * - The game client (`__pinkieGame`), FX engine (`__pinkieGameFx`), study desk
 *   (`__pinkieStudyDesk`) and loadout (`__pinkieLoadout`) are resolved live at
 *   call time, as the injection did, so they may arrive after the stage.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createStudyGameStage } from "../../lib/study-game/stage.ts";
import type {
  StudyGameClient,
  StudyGameDeskBridge,
  StudyGameFxEngine,
  StudyGameLoadoutBridge,
  StudyGameStageApi,
  StudyGameStageOptions,
} from "../../lib/study-game/types.ts";

const BRIDGE = "__pinkieGameStage";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
const DESK = "__pinkieStudyDesk";
const LOADOUT = "__pinkieLoadout";

export type GameStageTarget = {
  document?: Document;
  localStorage?: Storage;
  [key: string]: unknown;
};

export type GameStageBootOptions = {
  /** Stage factory (tests). Defaults to {@link createStudyGameStage}. */
  create?: (options: StudyGameStageOptions) => StudyGameStageApi;
};

let active: StudyGameStageApi | null = null;

/** The stage created by the native bridge, or null before first use / when inert. */
export function getGameStage(): StudyGameStageApi | null {
  return active;
}

function readStorage(target: GameStageTarget): Storage | undefined {
  try {
    return target.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Publish `window.__pinkieGameStage`. Returns false (and changes nothing) when
 * there is no document or the name is already taken.
 */
export function installGameStage(
  target: GameStageTarget = globalThis as unknown as GameStageTarget,
  options: GameStageBootOptions = {},
): boolean {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return false;
  }
  const create = options.create ?? createStudyGameStage;
  const live = <T>(name: string) => (target[name] as T | undefined) ?? null;

  let bridge: StudyGameStageApi | null = null;
  const ensure = (): StudyGameStageApi => {
    if (bridge) {
      return bridge;
    }
    bridge = create({
      document: doc,
      window: target as unknown as Window,
      storage: readStorage(target),
      getGame: () => live<Pick<StudyGameClient, "art" | "portrait" | "fxForm">>(GAME),
      getFx: () => live<StudyGameFxEngine>(FX),
      getDesk: () => nativeGameHost(target) ?? live<Pick<StudyGameDeskBridge, "motion">>(DESK),
      // The stage reads `options.loadout` at burst/hit time; keep it live like the injection.
      get loadout() {
        return live<StudyGameLoadoutBridge>(LOADOUT);
      },
    });
    active = bridge;
    return bridge;
  };

  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: ensure,
    // Late `window.__pinkieGameStage = {...}` writes from the injection are ignored (#432).
    set: () => {},
  });
  return true;
}
