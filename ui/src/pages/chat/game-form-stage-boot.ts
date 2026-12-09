/**
 * K6: native boot for the study-game form stage (the WebGL form backdrop / avatar / camp
 * renderer), replacing `ui/injections/laolao-game-form-stage.js`.
 *
 * The renderer itself is the K6-22a port in `lib/study-game/form-stage.ts`; this file only
 * wires it to the page:
 *
 * - Published under the injection's existing name `window.__pinkieFormStage` with the shape
 *   the injection had (`{ has, mount, tone, LOOK }`, read by the still-injected battle and
 *   HUD) — no new global name. The bridge is frozen behind a getter whose setter ignores
 *   writes (#432). cle-core's module runs before the deferred legacy scripts, so the
 *   injection's first-line `if (window.__pinkieFormStage) return` guard makes it step aside.
 *   If something already owns the name, this stays inert.
 * - The game host (`__pinkieGame`, for the art manifest) and the buddy rig
 *   (`__pinkieBuddyRig`) are read live at each use and never written.
 * - A renderer that fails to start falls back to a still image, as before. The injection
 *   also created `window.__qaErrors` for the QA scripts; here the message goes to that
 *   array only when a QA script has already put it there, otherwise to the console.
 */
import { createStudyGameFormStage } from "../../lib/study-game/form-stage.ts";
import type {
  BuddyRigLike,
  FormStageGameBridge,
  StudyGameFormStageApi,
  StudyGameFormStageOptions,
} from "../../lib/study-game/types.ts";

const BRIDGE = "__pinkieFormStage";
const GAME = "__pinkieGame";
const RIG = "__pinkieBuddyRig";
const QA_ERRORS = "__qaErrors";

/** What the injection published, frozen. */
export type GameFormStageBridge = Readonly<
  Pick<StudyGameFormStageApi, "has" | "mount" | "tone" | "LOOK">
>;

export type GameFormStageTarget = {
  document?: Document;
  [key: string]: unknown;
};

export type GameFormStageBootOptions = {
  /** Renderer factory (tests). Defaults to {@link createStudyGameFormStage}. */
  create?: (options: StudyGameFormStageOptions) => StudyGameFormStageApi;
};

/**
 * Publish `window.__pinkieFormStage`. Returns the bridge, or null (changing nothing) when
 * there is no document or the name is already taken.
 */
export function installGameFormStage(
  target: GameFormStageTarget = globalThis as unknown as GameFormStageTarget,
  options: GameFormStageBootOptions = {},
): GameFormStageBridge | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const create = options.create ?? createStudyGameFormStage;
  const api = create({
    document: doc,
    window: target as unknown as Window,
    getGame: () => (target[GAME] as FormStageGameBridge | undefined) ?? null,
    getRig: () => (target[RIG] as BuddyRigLike | undefined) ?? null,
    onError: (message) => {
      const qa = target[QA_ERRORS];
      if (Array.isArray(qa)) {
        qa.push(message);
      } else {
        console.warn("[form-stage]", message);
      }
    },
  });
  const bridge: GameFormStageBridge = Object.freeze({
    has: api.has,
    mount: api.mount,
    tone: api.tone,
    LOOK: api.LOOK,
  });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieFormStage = …` writes from the injection are ignored (#432).
    set: () => {},
  });
  return bridge;
}
