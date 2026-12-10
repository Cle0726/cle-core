import { afterEach, describe, expect, it, vi } from "vitest";

const { installStudyDesk, registerVocabView, otherBoot } = vi.hoisted(() => ({
  installStudyDesk: vi.fn<() => { controller: object } | null>(),
  registerVocabView: vi.fn(),
  otherBoot: () => undefined,
}));

vi.mock("./lib/study-desk/study-desk-boot.ts", () => ({ installStudyDesk }));
vi.mock("./lib/study-desk-views/vocab-wire.ts", () => ({ registerVocabView }));

// Boot the real entry point without leaving unrelated global listeners or timers
// in the non-isolated UI test worker.
vi.mock("./app/app-host.ts", () => ({}));
vi.mock("./lib/compaction-glyph/compaction-glyph-boot.ts", () => ({
  installCompactionGlyph: otherBoot,
}));
vi.mock("./lib/crew/crew-boot.ts", () => ({ installPinkieCrew: otherBoot }));
vi.mock("./lib/dom-watch/dom-watch-boot.ts", () => ({ installDomWatch: otherBoot }));
vi.mock("./lib/metre-library/metre-library-boot.ts", () => ({ installMetreLibrary: otherBoot }));
vi.mock("./lib/motion-boot.ts", () => ({ installPinkieMotion: otherBoot }));
vi.mock("./lib/night-mode-boot.ts", () => ({ installNightMode: otherBoot }));
vi.mock("./lib/page-warmup-boot.ts", () => ({ installPageWarmup: otherBoot }));
vi.mock("./lib/pinkie-icons-boot.ts", () => ({ installPinkieIcons: otherBoot }));
vi.mock("./lib/platform-surface-boot.ts", () => ({ installPlatformSurface: otherBoot }));
vi.mock("./lib/session-list-boot.ts", () => ({ installSessionListBridge: otherBoot }));
vi.mock("./lib/token-format-boot.ts", () => ({ installTokenFormat: otherBoot }));
vi.mock("./lib/tuning-config-boot.ts", () => ({ installPinkieTuning: otherBoot }));
vi.mock("./pages/chat/composer-bang-boot.ts", () => ({ installComposerBang: otherBoot }));
vi.mock("./pages/chat/first-person-boot.ts", () => ({ installFirstPerson: otherBoot }));
vi.mock("./pages/chat/image-viewer-boot.ts", () => ({ installImageViewer: otherBoot }));
vi.mock("./pages/chat/model-name-util-boot.ts", () => ({ installModelNameUtil: otherBoot }));
vi.mock("./pages/chat/pinkie-engines.ts", () => ({ installPinkieEnginesSync: otherBoot }));
vi.mock("./pages/chat/selection-actions-boot.ts", () => ({ installSelectionActions: otherBoot }));

describe("Control UI Study Desk boot", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    installStudyDesk.mockReset();
    registerVocabView.mockClear();
    vi.resetModules();
  });

  it("registers vocab exactly once with the native Study Desk controller", async () => {
    const controller = {};
    installStudyDesk.mockReturnValue({ controller });
    vi.stubGlobal("OPENCLAW_CONTROL_UI_BUILD_ID", "test");

    await import("./main.ts");

    expect(installStudyDesk).toHaveBeenCalledTimes(1);
    expect(registerVocabView).toHaveBeenCalledExactlyOnceWith(controller);
  });

  it("does not register vocab when the native Study Desk yields to the legacy host", async () => {
    installStudyDesk.mockReturnValue(null);
    vi.stubGlobal("OPENCLAW_CONTROL_UI_BUILD_ID", "test");

    await import("./main.ts");

    expect(installStudyDesk).toHaveBeenCalledTimes(1);
    expect(registerVocabView).not.toHaveBeenCalled();
  });
});
