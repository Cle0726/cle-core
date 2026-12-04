/* K6-22a: Study Game Core barrel.
 * Re-exports the six Study Game core modules and provides a small composer
 * that wires them together with their natural dependency order:
 * sig -> fx -> formStage -> hud -> stage.
 */

export * from "./types.ts";
export * from "./sig.ts";
export * from "./fx.ts";
export * from "./form-stage.ts";
export * from "./hud.ts";
export * from "./stage.ts";

import { createStudyGameFormStage } from "./form-stage.ts";
import { createStudyGameFx } from "./fx.ts";
import { createStudyGameHud } from "./hud.ts";
import { createStudyGameSig } from "./sig.ts";
import { createStudyGameStage } from "./stage.ts";
import type {
  BuddyRigLike,
  FormStageGameBridge,
  GsapLike,
  StudyGameClient,
  StudyGameDeskBridge,
  StudyGameDrillBridge,
  StudyGameFormStageApi,
  StudyGameFxEngine,
  StudyGameHandbookBridge,
  StudyGameLessonBridge,
  StudyGameLoadoutBridge,
  StudyGamePracticeBridge,
  StudyGameSigEngine,
  StudyGameStageApi,
  ThreeAddonsLike,
  ThreeLike,
} from "./types.ts";

export interface StudyGameCoreDeps {
  document?: Document;
  window?: Window;
  storage?: Storage;
  sessionStorage?: Storage;
  fetch?: typeof fetch;
  baseUrl?: string;
  artBaseUrl?: string;
  desk?: StudyGameDeskBridge | null;
  getDesk?: () => StudyGameDeskBridge | null;
  game?: FormStageGameBridge | null;
  getGame?: () => FormStageGameBridge | null;
  rig?: BuddyRigLike | null;
  getRig?: () => BuddyRigLike | null;
  loadout?: StudyGameLoadoutBridge | null;
  practice?: StudyGamePracticeBridge | null;
  lesson?: StudyGameLessonBridge | null;
  drill?: StudyGameDrillBridge | null;
  handbook?: StudyGameHandbookBridge | null;
  resolveAsset?: (path: string) => string;
  beijingHour?: () => number;
  attachWindowListeners?: boolean;
  gsap?: GsapLike | null;
  loadThree?: () => Promise<ThreeLike | null>;
  loadAddons?: () => Promise<ThreeAddonsLike | null>;
  defaultShakeTarget?: () => Element | null;
  autoApply?: boolean;
  audioGesture?: boolean;
  getResolutionScale?: () => number;
  random?: () => number;
  onError?: (message: string) => void;
}

export interface StudyGameCore {
  sig: StudyGameSigEngine;
  fx: StudyGameFxEngine;
  formStage: StudyGameFormStageApi;
  hud: StudyGameClient;
  stage: StudyGameStageApi;
}

/** Composes the six Study Game core engines in their natural dependency order. */
export function createStudyGameCore(deps: StudyGameCoreDeps = {}): StudyGameCore {
  const sig = createStudyGameSig({
    document: deps.document,
    window: deps.window,
    getResolutionScale: deps.getResolutionScale,
    random: deps.random,
  });

  const fx = createStudyGameFx({
    baseUrl: deps.baseUrl,
    document: deps.document,
    window: deps.window,
    storage: deps.storage,
    sig,
    gsap: deps.gsap,
    loadThree: deps.loadThree,
    loadAddons: deps.loadAddons,
    defaultShakeTarget: deps.defaultShakeTarget,
    autoApply: deps.autoApply,
    audioGesture: deps.audioGesture,
  });

  const formStage = createStudyGameFormStage({
    game: deps.game,
    getGame: deps.getGame,
    rig: deps.rig,
    getRig: deps.getRig,
    document: deps.document,
    window: deps.window,
    onError: deps.onError,
  });

  const hud = createStudyGameHud({
    baseUrl: deps.baseUrl,
    artBaseUrl: deps.artBaseUrl,
    desk: deps.desk,
    getDesk: deps.getDesk,
    fx,
    sig,
    formStage,
    loadout: deps.loadout,
    practice: deps.practice,
    lesson: deps.lesson,
    drill: deps.drill,
    handbook: deps.handbook,
    resolveAsset: deps.resolveAsset,
    beijingHour: deps.beijingHour,
    fetch: deps.fetch,
    sessionStorage: deps.sessionStorage,
    document: deps.document,
    window: deps.window,
    attachWindowListeners: deps.attachWindowListeners,
  });

  const stage = createStudyGameStage({
    game: hud,
    fx,
    desk: deps.desk ?? undefined,
    loadout: deps.loadout,
    storage: deps.storage,
    document: deps.document,
    window: deps.window,
  });

  return { sig, fx, formStage, hud, stage };
}
