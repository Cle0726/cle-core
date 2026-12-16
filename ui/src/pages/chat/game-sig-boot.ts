/**
 * K6: native boot for the study-game signature motifs, replacing
 * `ui/injections/laolao-game-sig.js`.
 *
 * The motif engine is the K6-22a port in `lib/study-game/sig.ts`; this file
 * only publishes it under the injection's existing name
 * `window.__pinkieGameSig` (read by the FX engine every frame and by the
 * study-desk HUD) as a lazy, write-ignoring accessor — no new global name.
 * The engine has no creation side effects (its canvas is made on the first
 * `start()`), and cle-core's module runs before the deferred legacy script,
 * whose first line `if (window.__pinkieGameSig) return` then exits. If the
 * name is already taken this stays inert.
 */
import { createStudyGameSig } from "../../lib/study-game/sig.ts";
import type { StudyGameSigEngine, StudyGameSigOptions } from "../../lib/study-game/types.ts";

const BRIDGE = "__pinkieGameSig";
const FX_BRIDGE = "__pinkieGameFx";

/** The engine plus the injection's QA-only `_st` snapshot alias. */
export type GameSigBridge = StudyGameSigEngine & {
  _st: StudyGameSigEngine["getState"];
};

export type GameSigTarget = {
  document?: Document;
  [key: string]: unknown;
};

export type GameSigBootOptions = {
  /** Engine factory (tests). Defaults to {@link createStudyGameSig}. */
  create?: (options: StudyGameSigOptions) => StudyGameSigEngine;
};

type FxSettingsReader = { settings?: () => { res?: number } };

/**
 * Publish `window.__pinkieGameSig`. Returns false (and changes nothing) when
 * there is no document or the name is already taken.
 */
export function installGameSig(
  target: GameSigTarget = globalThis as unknown as GameSigTarget,
  options: GameSigBootOptions = {},
): boolean {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return false;
  }
  const create = options.create ?? createStudyGameSig;
  let bridge: GameSigBridge | null = null;
  const ensure = (): GameSigBridge => {
    if (bridge) {
      return bridge;
    }
    const engine = create({
      document: doc,
      window: target as unknown as Window,
      // As the injection: canvas resolution follows the FX tier's `res`.
      getResolutionScale: () =>
        (target[FX_BRIDGE] as FxSettingsReader | undefined)?.settings?.().res || 1,
    });
    bridge = { ...engine, _st: engine.getState };
    return bridge;
  };
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: ensure,
    // Late `window.__pinkieGameSig = {...}` writes from the injection are ignored (#432).
    set: () => {},
  });
  return true;
}
