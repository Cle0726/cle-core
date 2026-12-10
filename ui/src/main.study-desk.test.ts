/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as studyDeskStep from "./boot/660-study-desk.ts";
import * as vocabStep from "./boot/665-vocab-view.ts";
import { runBootModules } from "./boot/registry.ts";
import * as vocabWire from "./lib/study-desk-views/vocab-wire.ts";
import * as deskBoot from "./lib/study-desk/study-desk-boot.ts";

const STUDY_DESK = "./660-study-desk.ts";
const VOCAB = "./665-vocab-view.ts";

function runDeskBootSteps(): string[] {
  // Use the production registry runner and real installers. Feeding only
  // these entries avoids starting unrelated listeners in the unit test worker.
  return runBootModules({ [VOCAB]: vocabStep, [STUDY_DESK]: studyDeskStep });
}

function observeViewRegistration(boot: deskBoot.StudyDeskBoot) {
  return vi.spyOn(boot.controller, "registerView");
}

const liveBoots = new Map<deskBoot.StudyDeskBoot, ReturnType<typeof observeViewRegistration>>();
let legacyScript: HTMLScriptElement | undefined;

function observeDeskInstall() {
  const install = deskBoot.installStudyDesk;
  return vi.spyOn(deskBoot, "installStudyDesk").mockImplementation((...args) => {
    const boot = install(...args);
    if (boot && !liveBoots.has(boot)) {
      liveBoots.set(boot, observeViewRegistration(boot));
    }
    return boot;
  });
}

describe("Control UI Study Desk boot", () => {
  afterEach(() => {
    for (const boot of liveBoots.keys()) {
      boot.dispose();
    }
    liveBoots.clear();
    legacyScript?.remove();
    legacyScript = undefined;
    vi.restoreAllMocks();
  });

  it("registers vocab once on the same native Study Desk instance that step 660 created", () => {
    const install = observeDeskInstall();

    expect(runDeskBootSteps()).toEqual([STUDY_DESK, VOCAB]);

    expect(install).toHaveBeenCalledTimes(2);
    const [first, second] = install.mock.results.map((result) => result.value);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(liveBoots.size).toBe(1);
    expect(liveBoots.get(first!)).toHaveBeenCalledExactlyOnceWith(
      "vocab",
      expect.objectContaining({ title: "生词本", mount: expect.any(Function) }),
    );
  });

  it("does not register vocab when the native Study Desk yields to the legacy host", () => {
    legacyScript = document.createElement("script");
    legacyScript.type = "application/x-pinkie-legacy";
    legacyScript.src = "/laolao-study-desk.js";
    document.head.append(legacyScript);
    const install = observeDeskInstall();
    const registerVocab = vi.spyOn(vocabWire, "registerVocabView");

    expect(runDeskBootSteps()).toEqual([STUDY_DESK, VOCAB]);

    expect(install).toHaveBeenCalledTimes(2);
    expect(install.mock.results.map((result) => result.value)).toEqual([null, null]);
    expect(liveBoots.size).toBe(0);
    expect(registerVocab).not.toHaveBeenCalled();
  });
});
