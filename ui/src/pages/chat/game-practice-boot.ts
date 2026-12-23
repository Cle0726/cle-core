/**
 * K6: native boot for the study-game question bank (study-desk views
 * `gamepractice` and `gamepracset`, 「刷题」), replacing
 * `ui/injections/laolao-game-practice.js` (+ `.css`).
 *
 * The mode itself is the K6-22b port in `lib/study-game-modes/practice.ts`;
 * this file only wires it to the page (same shape as game-world-boot.ts, #621):
 *
 * - Published under the injection's existing name `window.__pinkieGamePractice`
 *   (`{ openSet, startPoint, letterChoices }`, as before) — no new global name.
 *   The bridge is a getter whose setter ignores writes (#432). cle-core's module
 *   runs before the deferred legacy scripts, so the injection's first-line
 *   `if (window.__pinkieGamePractice) return` guard makes it step aside. If
 *   something already owns the name, this stays inert.
 * - The study desk, game client, FX engine, battle stage and loadout are read
 *   live from the names the other pieces publish — `__pinkieStudyDesk`,
 *   `__pinkieGame`, `__pinkieGameFx`, `__pinkieGameStage`, `__pinkieLoadout` —
 *   and never written. Install only reads the desk; the lazy native game /
 *   stage bridges are first read when a practice page is used.
 * - Both views are registered with the injection's own retry (every 150 ms,
 *   give up after 20 s); no DOM observer.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createPracticeMode, type PracticeModeDeps } from "../../lib/study-game-modes/practice.ts";
import type {
  StudyDeskHost,
  StudyGameFxHost,
  StudyGameHost,
  StudyLoadoutApi,
  StudyStageHost,
} from "../../lib/study-game-modes/types.ts";

const BRIDGE = "__pinkieGamePractice";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
const STAGE = "__pinkieGameStage";
const LOADOUT = "__pinkieLoadout";
export const GAME_PRACTICE_RETRY_MS = 150;
export const GAME_PRACTICE_RETRY_LIMIT_MS = 20_000;

type PracticeMode = ReturnType<typeof createPracticeMode>;

/** What the injection published, frozen. */
export type GamePracticeBridge = Readonly<
  Pick<PracticeMode, "openSet" | "startPoint" | "letterChoices">
>;

export type GamePracticeTarget = {
  document?: Document;
  [key: string]: unknown;
};

export type GamePracticeBootOptions = {
  /** Mode factory (tests). Defaults to {@link createPracticeMode}. */
  create?: (deps: PracticeModeDeps) => PracticeMode;
  /** Desk host to register with; defaults to the live `window.__pinkieStudyDesk`. */
  desk?: () => StudyDeskHost | null;
};

export interface GamePracticeBoot {
  bridge: GamePracticeBridge;
  /** True once both practice views are registered with the desk. */
  registered: () => boolean;
  /** Stops the registration retry. */
  dispose: () => void;
}

/**
 * Publish `window.__pinkieGamePractice` and register the practice views.
 * Returns null (and changes nothing) when there is no document or the name is
 * taken.
 */
export function installGamePractice(
  target: GamePracticeTarget = globalThis as unknown as GamePracticeTarget,
  options: GamePracticeBootOptions = {},
): GamePracticeBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const live = <T>(key: string): T | null => (target[key] as T | undefined) ?? null;
  const desk = options.desk ?? (() => nativeGameHost(target) ?? live<StudyDeskHost>(DESK));
  const create = options.create ?? createPracticeMode;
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
    get stage() {
      return live<StudyStageHost>(STAGE);
    },
    get loadout() {
      return live<StudyLoadoutApi>(LOADOUT);
    },
    document: doc,
  });
  const bridge: GamePracticeBridge = Object.freeze({
    openSet: mode.openSet,
    startPoint: mode.startPoint,
    letterChoices: mode.letterChoices,
  });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieGamePractice = …` writes from the injection are ignored (#432).
    set: () => {},
  });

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
    }, GAME_PRACTICE_RETRY_MS);
    giveUp = setTimeout(stop, GAME_PRACTICE_RETRY_LIMIT_MS);
  }
  return {
    bridge,
    registered: () => registered,
    dispose: stop,
  };
}
