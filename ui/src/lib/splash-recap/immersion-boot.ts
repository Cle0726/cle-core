// Boot adapter for splash-recap/immersion.ts (K6 distraction-free immersion helpers & controller).
// Publishes the frozen factory + pure helpers under window.Pinkie.splashImmersion
// without auto-attaching DOM listeners, timers, or MutationObservers; stays inert
// when another host already owns window.Pinkie.splashImmersion.

import {
  applySheen,
  bumpImmersionEnergy,
  computeBuddyProximity,
  computeCardRelativePointer,
  createImmersionController,
  createImmersionEnergyState,
  createThreadWatchState,
  currentImmersionMode,
  decayImmersionEnergy,
  fixBoldText,
  fixRecentBoldText,
  floatMark,
  flyAwayComposerText,
  isImmersionOff,
  latestAssistantBubble,
  markGroupEntering,
  shouldFloatHeart,
  tickThreadWatch,
  type BuddyProximity,
  type CreateImmersionControllerOptions,
  type FloatMarkKind,
  type FlyAwayDeps,
  type ImmersionController,
  type ImmersionEnergyState,
  type ImmersionMode,
  type ImmersionOffDeps,
  type ImmersionPointerState,
  type ThreadWatchResult,
  type ThreadWatchState,
} from "./immersion.ts";

export interface PinkieSplashImmersionApi {
  readonly version: 1;
  readonly createController: typeof createImmersionController;
  readonly isImmersionOff: typeof isImmersionOff;
  readonly currentImmersionMode: typeof currentImmersionMode;
  readonly createImmersionEnergyState: typeof createImmersionEnergyState;
  readonly decayImmersionEnergy: typeof decayImmersionEnergy;
  readonly bumpImmersionEnergy: typeof bumpImmersionEnergy;
  readonly computeCardRelativePointer: typeof computeCardRelativePointer;
  readonly computeBuddyProximity: typeof computeBuddyProximity;
  readonly shouldFloatHeart: typeof shouldFloatHeart;
  readonly floatMark: typeof floatMark;
  readonly flyAwayComposerText: typeof flyAwayComposerText;
  readonly createThreadWatchState: typeof createThreadWatchState;
  readonly tickThreadWatch: typeof tickThreadWatch;
  readonly markGroupEntering: typeof markGroupEntering;
  readonly latestAssistantBubble: typeof latestAssistantBubble;
  readonly applySheen: typeof applySheen;
  readonly fixBoldText: typeof fixBoldText;
  readonly fixRecentBoldText: typeof fixRecentBoldText;
}

export type {
  BuddyProximity,
  CreateImmersionControllerOptions,
  FloatMarkKind,
  FlyAwayDeps,
  ImmersionController,
  ImmersionEnergyState,
  ImmersionMode,
  ImmersionOffDeps,
  ImmersionPointerState,
  ThreadWatchResult,
  ThreadWatchState,
};

type PinkieHostWindow = {
  Pinkie?: Record<string, unknown>;
};

export function installSplashImmersionBoot(
  win: PinkieHostWindow | null = typeof window !== "undefined"
    ? (window as unknown as PinkieHostWindow)
    : null,
): PinkieSplashImmersionApi | null {
  if (!win) {
    return null;
  }
  const pinkie = (win.Pinkie ??= {});
  if (pinkie.splashImmersion) {
    return null;
  }
  const api: PinkieSplashImmersionApi = Object.freeze({
    version: 1,
    createController: createImmersionController,
    isImmersionOff,
    currentImmersionMode,
    createImmersionEnergyState,
    decayImmersionEnergy,
    bumpImmersionEnergy,
    computeCardRelativePointer,
    computeBuddyProximity,
    shouldFloatHeart,
    floatMark,
    flyAwayComposerText,
    createThreadWatchState,
    tickThreadWatch,
    markGroupEntering,
    latestAssistantBubble,
    applySheen,
    fixBoldText,
    fixRecentBoldText,
  });
  pinkie.splashImmersion = api;
  return api;
}
