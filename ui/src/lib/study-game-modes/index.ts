// Barrel exports & unified composer for Study Game Modes (K6-22b).
// Zero global window mutations, zero DOM observers, zero module-load side effects.

import { createBattleMode, type BattleModeDeps } from "./battle.ts";
import { createExamMode, type ExamModeDeps } from "./exam.ts";
import { createLoadoutMode, type LoadoutModeDeps } from "./loadout.ts";
import { createPracticeMode, type PracticeModeDeps } from "./practice.ts";
import { createShopMode, type ShopModeDeps } from "./shop.ts";
import type {
  StudyDrillHost,
  StudyFormStageHost,
  StudyModeBaseDeps,
  StudyRewardHost,
  StudyStageHost,
  StudyStorageLike,
} from "./types.ts";
import { createWorldMode, type WorldModeDeps } from "./world.ts";

export * from "./types.ts";
export * from "./loadout.ts";
export * from "./battle.ts";
export * from "./shop.ts";
export * from "./world.ts";
export * from "./exam.ts";
export * from "./practice.ts";

export interface StudyGameModesDeps extends StudyModeBaseDeps {
  stage?: StudyStageHost | null;
  formStage?: StudyFormStageHost | null;
  drill?: StudyDrillHost | null;
  reward?: StudyRewardHost | null;
  storage?: StudyStorageLike | null;
  sessionStorage?: StudyStorageLike | null;
  now?: () => number;
  perfNow?: () => number;
  random?: () => number;
}

export function createStudyGameModes(deps: StudyGameModesDeps = {}) {
  const loadoutDeps: LoadoutModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    random: deps.random,
  };
  const loadout = createLoadoutMode(loadoutDeps);

  const battleDeps: BattleModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    stage: deps.stage,
    formStage: deps.formStage,
    loadout,
    drill: deps.drill,
    reward: deps.reward,
    now: deps.now,
    perfNow: deps.perfNow,
    random: deps.random,
  };
  const battle = createBattleMode(battleDeps);

  const shopDeps: ShopModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    loadout,
    formStage: deps.formStage,
    stage: deps.stage,
    now: deps.now,
  };
  const shop = createShopMode(shopDeps);

  const worldDeps: WorldModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    loadout,
    random: deps.random,
  };
  const world = createWorldMode(worldDeps);

  const examDeps: ExamModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    storage: deps.storage,
    now: deps.now,
  };
  const exam = createExamMode(examDeps);

  const practiceDeps: PracticeModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    stage: deps.stage,
    loadout,
    sessionStorage: deps.sessionStorage,
    now: deps.now,
    perfNow: deps.perfNow,
    random: deps.random,
  };
  const practice = createPracticeMode(practiceDeps);

  function registerAll(): boolean {
    const results = [
      battle.register(),
      shop.register(),
      world.register(),
      exam.register(),
      practice.register(),
    ];
    return results.every(Boolean);
  }

  return {
    loadout,
    battle,
    shop,
    world,
    exam,
    practice,
    registerAll,
  };
}
