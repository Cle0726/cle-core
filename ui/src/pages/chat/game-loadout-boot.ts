/**
 * K6: native boot for the study-game loadout (equipped hit / particle / ult / result / cover
 * styles, shelf emblems and "试一下" demos), replacing `ui/injections/laolao-game-loadout.js`
 * (+ `.css`).
 *
 * The behaviour is the K6-22b port in `lib/study-game-modes/loadout.ts`; this file only wires it
 * to the page:
 *
 * - Published under the injection's existing name `window.__pinkieLoadout` with the shape the
 *   injection had (`current`, `hit`, `burst`, `ultOf`, `result`, `emblem`, `demo`, `tagOf`,
 *   `canDemo`, `styleOf`, `tables`) — no new global name. The bridge is frozen behind a getter
 *   whose setter ignores writes (#432). cle-core's module runs before the deferred legacy
 *   scripts, so the injection's first-line `if (window.__pinkieLoadout) return` guard makes it
 *   step aside. If something already owns the name, this stays inert.
 * - Desk, game host and FX engine are read live from the names the other study-desk pieces
 *   publish (`__pinkieStudyDesk`, `__pinkieGame`, `__pinkieGameFx`) and never written, so a
 *   piece that appears later is picked up on the next call. No timers, no DOM observer.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createLoadoutMode, type LoadoutModeDeps } from "../../lib/study-game-modes/loadout.ts";
import type {
  StudyDeskHost,
  StudyGameFxHost,
  StudyGameHost,
  StudyLoadoutApi,
} from "../../lib/study-game-modes/types.ts";

const BRIDGE = "__pinkieLoadout";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";

/** What the injection published, frozen. */
export type GameLoadoutBridge = Readonly<StudyLoadoutApi>;

export type GameLoadoutTarget = {
  document?: Document;
  [key: string]: unknown;
};

export type GameLoadoutBootOptions = {
  /** Mode factory (tests). Defaults to {@link createLoadoutMode}. */
  create?: (deps: LoadoutModeDeps) => StudyLoadoutApi;
};

/**
 * Publish `window.__pinkieLoadout`. Returns the bridge, or null (changing nothing) when there is
 * no document or the name is taken.
 */
export function installGameLoadout(
  target: GameLoadoutTarget = globalThis as unknown as GameLoadoutTarget,
  options: GameLoadoutBootOptions = {},
): GameLoadoutBridge | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const live = <T>(key: string): T | null => (target[key] as T | undefined) ?? null;
  const create = options.create ?? createLoadoutMode;

  // Getters, so each call sees whatever the other study-desk pieces have published by then.
  const api = create({
    get desk() {
      return nativeGameHost(target) ?? live<StudyDeskHost>(DESK);
    },
    get game() {
      return live<StudyGameHost>(GAME);
    },
    get fx() {
      return live<StudyGameFxHost>(FX);
    },
    document: doc,
  });
  const bridge: GameLoadoutBridge = Object.freeze({ ...api });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieLoadout = …` writes from the injection are ignored (#432).
    set: () => {},
  });
  return bridge;
}
