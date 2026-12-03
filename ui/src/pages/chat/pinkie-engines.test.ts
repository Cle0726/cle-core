import { describe, expect, it } from "vitest";
import {
  CLE_CORE_UI_ENGINES,
  CLE_CORE_UI_ENGINE_MAP,
  chatResume,
  contextCompaction,
  deepThink,
  hasCleCoreUiEngine,
  messageActions,
  modelDisplay,
  modelFamilyFolding,
  processCard,
  runStatusDescribe,
  sessionBoard,
  sessionTitles,
  sideBySide,
  toolStreamDisplay,
} from "./pinkie-engines.ts";

describe("pinkie-engines K6 unified barrel", () => {
  it("manifests all twelve migrated K6 Control UI engines in frozen order", () => {
    expect(Object.isFrozen(CLE_CORE_UI_ENGINES)).toBe(true);
    expect(Object.isFrozen(CLE_CORE_UI_ENGINE_MAP)).toBe(true);
    expect(CLE_CORE_UI_ENGINES).toHaveLength(12);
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
    expect(typeof modelDisplay.splitModelTier).toBe("function");
    expect(typeof messageActions.isReadonlySessionKey).toBe("function");
    expect(typeof deepThink.resolveTierAsset).toBe("function");
    expect(typeof sideBySide.isSideBySideSessionKey).toBe("function");
    expect(typeof sessionBoard.createSessionBoard).toBe("function");
    expect(typeof runStatusDescribe.duration).toBe("function");
    expect(typeof modelFamilyFolding.nativeTierFor).toBe("function");
    expect(typeof processCard.transitionProcessRun).toBe("function");
  });
});
