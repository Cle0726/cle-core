import { describe, expect, it } from "vitest";
import {
  CLE_CORE_UI_ENGINES,
  CLE_CORE_UI_ENGINE_MAP,
  PINKIE_ENGINES_SYNC,
  chatResume,
  contextCompaction,
  biqiNotices,
  deepThink,
  hasCleCoreUiEngine,
  installPinkieEnginesSync,
  messageActions,
  modelDisplay,
  modelFamilyFolding,
  processCard,
  runStatusDescribe,
  sessionBoard,
  sessionTitles,
  motionPreference,
  friendlyError,
  tuningConfig,
  sideBySide,
  toolKind,
  toolStreamDisplay,
  pageWarmup,
  nightMode,
  motionTiming,
  pinkieIcons,
  laserSettings,
  quietPacing,
  platformSurface,
  whiteboard,
} from "./pinkie-engines.ts";

describe("pinkie-engines K6 unified barrel", () => {
  it("manifests all migrated K6 Control UI engines in frozen order", () => {
    expect(Object.isFrozen(CLE_CORE_UI_ENGINES)).toBe(true);
    expect(Object.isFrozen(CLE_CORE_UI_ENGINE_MAP)).toBe(true);
    // Count-independent: adding a new engine must not force every in-flight
    // PR to bump a hard-coded length. Keep a lower bound so accidental
    // deletions still fail, and require ids to be unique.
    expect(CLE_CORE_UI_ENGINES.length).toBeGreaterThanOrEqual(13);
    expect(new Set(CLE_CORE_UI_ENGINES).size).toBe(CLE_CORE_UI_ENGINES.length);
    expect(Object.keys(CLE_CORE_UI_ENGINE_MAP)).toEqual([...CLE_CORE_UI_ENGINES]);
    for (const id of CLE_CORE_UI_ENGINES) {
      expect(hasCleCoreUiEngine(id)).toBe(true);
      expect(typeof CLE_CORE_UI_ENGINE_MAP[id]).toBe("object");
      expect(Object.keys(CLE_CORE_UI_ENGINE_MAP[id]).length).toBeGreaterThan(0);
    }
    expect(hasCleCoreUiEngine("non-existent-engine")).toBe(false);
  });

  it("exposes live pure entrypoints across every K6 namespace without DOM globals", () => {
    expect(typeof chatResume.createChatResumeController).toBe("function");
    expect(typeof sessionTitles.messageText).toBe("function");
    expect(typeof contextCompaction.isCompactableSessionKey).toBe("function");
    expect(typeof toolStreamDisplay.classifyToolLabel).toBe("function");
    expect(typeof toolKind.ofCommand).toBe("function");
    expect(typeof modelDisplay.splitModelTier).toBe("function");
    expect(typeof messageActions.isReadonlySessionKey).toBe("function");
    expect(typeof motionPreference.rewriteReducedMotionQuery).toBe("function");
    expect(typeof friendlyError.friendlyRewriteError).toBe("function");
    expect(typeof tuningConfig.cleanTuningConfig).toBe("function");
    expect(typeof deepThink.resolveTierAsset).toBe("function");
    expect(typeof sideBySide.isSideBySideSessionKey).toBe("function");
    expect(typeof sessionBoard.createSessionBoard).toBe("function");
    expect(typeof runStatusDescribe.duration).toBe("function");
    expect(typeof modelFamilyFolding.nativeTierFor).toBe("function");
    expect(typeof processCard.transitionProcessRun).toBe("function");
    expect(typeof biqiNotices.translateBiqiNotice).toBe("function");
  });
});

describe("installPinkieEnginesSync", () => {
  it("installs enginesSync on a fresh target with no pre-existing Pinkie", () => {
    const target: Record<string, unknown> = {};
    const result = installPinkieEnginesSync(target);
    expect(result).toBe(true);
    expect(typeof target.Pinkie).toBe("object");
    expect((target.Pinkie as Record<string, unknown>).enginesSync).toBe(PINKIE_ENGINES_SYNC);
  });

  it("preserves an existing target.Pinkie object and its runState/engines properties", () => {
    const existingRunState = { foo: "bar" };
    const existingEngines = Promise.resolve({});
    const target: Record<string, unknown> = {
      Pinkie: {
        runState: existingRunState,
        engines: existingEngines,
      },
    };
    const originalPinkie = target.Pinkie;

    const result = installPinkieEnginesSync(target);

    expect(result).toBe(true);
    expect(target.Pinkie).toBe(originalPinkie);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.runState).toBe(existingRunState);
    expect(pinkie.engines).toBe(existingEngines);
    expect(pinkie.enginesSync).toBe(PINKIE_ENGINES_SYNC);
  });

  it("is idempotent: a second call returns false and does not replace enginesSync", () => {
    const target: Record<string, unknown> = {};

    const first = installPinkieEnginesSync(target);
    const installedEnginesSync = (target.Pinkie as Record<string, unknown>).enginesSync;
    const second = installPinkieEnginesSync(target);

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect((target.Pinkie as Record<string, unknown>).enginesSync).toBe(installedEnginesSync);
  });

  it("does not overwrite a pre-existing enginesSync value set by someone else", () => {
    const sentinel = { sentinel: true };
    const target: Record<string, unknown> = {
      Pinkie: { enginesSync: sentinel },
    };

    const result = installPinkieEnginesSync(target);

    expect(result).toBe(false);
    expect((target.Pinkie as Record<string, unknown>).enginesSync).toBe(sentinel);
  });

  it("adds no window.__* globals to the target", () => {
    const target: Record<string, unknown> = {};
    installPinkieEnginesSync(target);
    const dunderKeys = Object.keys(target).filter((key) => key.startsWith("__"));
    expect(dunderKeys).toEqual([]);
  });

  it("exposes a frozen PINKIE_ENGINES_SYNC with all engines plus the manifest helpers", () => {
    expect(Object.isFrozen(PINKIE_ENGINES_SYNC)).toBe(true);
    expect(PINKIE_ENGINES_SYNC.chatResume).toBe(chatResume);
    expect(PINKIE_ENGINES_SYNC.sessionTitles).toBe(sessionTitles);
    expect(PINKIE_ENGINES_SYNC.contextCompaction).toBe(contextCompaction);
    expect(PINKIE_ENGINES_SYNC.toolStreamDisplay).toBe(toolStreamDisplay);
    expect(PINKIE_ENGINES_SYNC.toolKind).toBe(toolKind);
    expect(PINKIE_ENGINES_SYNC.modelDisplay).toBe(modelDisplay);
    expect(PINKIE_ENGINES_SYNC.messageActions).toBe(messageActions);
    expect(PINKIE_ENGINES_SYNC.friendlyError).toBe(friendlyError);
    expect(PINKIE_ENGINES_SYNC.tuningConfig).toBe(tuningConfig);
    expect(PINKIE_ENGINES_SYNC.deepThink).toBe(deepThink);
    expect(PINKIE_ENGINES_SYNC.sideBySide).toBe(sideBySide);
    expect(PINKIE_ENGINES_SYNC.sessionBoard).toBe(sessionBoard);
    expect(PINKIE_ENGINES_SYNC.runStatusDescribe).toBe(runStatusDescribe);
    expect(PINKIE_ENGINES_SYNC.modelFamilyFolding).toBe(modelFamilyFolding);
    expect(PINKIE_ENGINES_SYNC.processCard).toBe(processCard);
    expect(PINKIE_ENGINES_SYNC.biqiNotices).toBe(biqiNotices);
    expect(PINKIE_ENGINES_SYNC.CLE_CORE_UI_ENGINES).toBe(CLE_CORE_UI_ENGINES);
    expect(PINKIE_ENGINES_SYNC.CLE_CORE_UI_ENGINE_MAP).toBe(CLE_CORE_UI_ENGINE_MAP);
    expect(PINKIE_ENGINES_SYNC.hasCleCoreUiEngine).toBe(hasCleCoreUiEngine);
  });

  // K6-17 consolidation contract: eight engine registrations (motion-preference already landed via #120) landed in one PR
  // instead of nine serial rebases, so this single test covers every id's
  // ENGINES / MAP / SYNC wiring plus a live function from each namespace.
  it("registers the eight consolidated K6-17 engines across ENGINES, MAP, SYNC and exports", () => {
    const consolidated = [
      ["page-warmup", pageWarmup, pageWarmup.routeFromWarmup],
      ["night-mode", nightMode, nightMode.resolveNight],
      ["motion-timing", motionTiming, motionTiming.clampProgress],
      ["pinkie-icons", pinkieIcons, pinkieIcons.pinkieIconMarkup],
      ["laser-settings", laserSettings, laserSettings.loadLaserSettings],
      ["quiet-pacing", quietPacing, quietPacing.quietPollDelayFor],
      ["platform-surface", platformSurface, platformSurface.classifyRenderer],
      ["whiteboard", whiteboard, whiteboard.whiteboardBbox],
    ] as const;

    for (const [id, namespace, probe] of consolidated) {
      expect(CLE_CORE_UI_ENGINES).toContain(id);
      expect(hasCleCoreUiEngine(id)).toBe(true);
      expect(CLE_CORE_UI_ENGINE_MAP[id]).toBe(namespace);
      expect(typeof probe).toBe("function");
    }

    expect(PINKIE_ENGINES_SYNC.pageWarmup).toBe(pageWarmup);
    expect(PINKIE_ENGINES_SYNC.nightMode).toBe(nightMode);
    expect(PINKIE_ENGINES_SYNC.motionTiming).toBe(motionTiming);
    expect(PINKIE_ENGINES_SYNC.pinkieIcons).toBe(pinkieIcons);
    expect(PINKIE_ENGINES_SYNC.laserSettings).toBe(laserSettings);
    expect(PINKIE_ENGINES_SYNC.quietPacing).toBe(quietPacing);
    expect(PINKIE_ENGINES_SYNC.motionPreference).toBe(motionPreference);
    expect(PINKIE_ENGINES_SYNC.platformSurface).toBe(platformSurface);
    expect(PINKIE_ENGINES_SYNC.whiteboard).toBe(whiteboard);
  });
});
