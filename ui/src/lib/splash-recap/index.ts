/**
 * Barrel module for splash-recap: re-exports the public surface of the five
 * sibling modules and composes their controllers behind a single
 * `createSplashRecap` factory with explicit `mount`/`dispose` lifecycle.
 *
 * Importing this module has zero side effects — nothing runs until
 * `mount()` is called on the object `createSplashRecap` returns.
 */

export * from "./handoff-bootstrap.ts";
export * from "./splash-fx.ts";
export * from "./immersion.ts";
export * from "./recap.ts";

export {
  type SplashMode,
  SPLASH_MODE_IDS,
  type SplashModeDetails,
  SPLASH_MODE_DETAILS,
  isSplashMode,
  type SplashModeHandoff,
  parseSplashModeHandoff,
  resolveSessionRoutedMode,
  type ResolveSplashModeOptions,
  resolveSplashMode,
  computeInitialProgress,
  computeMinimumDurationMs,
  computeProgressValue,
  SPLASH_PLAIN_PHRASES,
  SPLASH_PARTY_PHRASES,
  type PhraseForElapsedOptions,
  phraseForElapsed,
  isAppShellMounted,
  type IsChatSurfaceActiveOptions,
  isChatSurfaceActive,
  type ResolveMountedReadyModeOptions,
  resolveMountedReadyMode,
  hasUsableChatFallbackContent,
  hasUsableNonChatContent,
  isLoginGateMounted,
  isMountFallbackVisible,
  type ComputeSplashReadyOptions,
  computeSplashReady,
  type SplashMotion,
  // Renamed: splash-fx.ts already exports a `SplashFxHandle` (the fx-canvas
  // handle); this is the splash controller's own narrower handle shape.
  type SplashFxHandle as SplashControllerFxHandle,
  type SplashFxApi,
  type MetreBrand,
  type SplashAssetResolver,
  type SplashControllerWindow,
  type CreateSplashControllerOptions,
  type SplashController,
  createSplashController,
} from "./splash.ts";

import { applySplashModeHandoff, type ApplySplashModeHandoffDeps } from "./handoff-bootstrap.ts";
import {
  createImmersionController,
  type CreateImmersionControllerOptions,
  type ImmersionController,
} from "./immersion.ts";
import { createRecapController, type RecapControllerDeps, type RecapController } from "./recap.ts";
import {
  createSplashController,
  type CreateSplashControllerOptions,
  type SplashController,
} from "./splash.ts";

export interface CreateSplashRecapDeps {
  /** Carried mode-switch handoff restore; omit to skip it. */
  handoff?: ApplySplashModeHandoffDeps;
  splash: CreateSplashControllerOptions;
  immersion: CreateImmersionControllerOptions;
  recap: RecapControllerDeps;
}

export interface SplashRecap {
  /** Runs the handoff restore, then mounts the splash, immersion, and recap controllers. */
  mount(): void;
  /** Tears down every controller created by `mount()`. Safe to call before `mount()` or more than once. */
  dispose(): void;
}

/**
 * Composes the splash, immersion, and recap controllers behind shared
 * injected deps. Nothing runs at module load or at construction time —
 * only `mount()` starts the controllers, and `dispose()` stops them.
 */
export function createSplashRecap(deps: CreateSplashRecapDeps): SplashRecap {
  let splashController: SplashController | null = null;
  let immersionController: ImmersionController | null = null;
  let recapController: RecapController | null = null;

  function mount(): void {
    if (deps.handoff) {
      applySplashModeHandoff(deps.handoff);
    }
    splashController = createSplashController(deps.splash);
    immersionController = createImmersionController(deps.immersion);
    immersionController.attach();
    recapController = createRecapController(deps.recap);
  }

  function dispose(): void {
    splashController?.dispose();
    immersionController?.detach();
    recapController?.dispose();
    splashController = null;
    immersionController = null;
    recapController = null;
  }

  return { mount, dispose };
}
