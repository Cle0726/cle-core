// Pure unit coverage for topbar-state.ts.

import { describe, expect, it } from "vitest";
import { TOPBAR_PANE_MODES, buildTopbarViewModel, topbarPaneLabel } from "./topbar-state.ts";

function baseInput() {
  return {
    sessionLabel: undefined as string | undefined,
    runningCount: 0,
    activePaneMode: null,
    locked: false,
  };
}

describe("topbar-state", () => {
  describe("TOPBAR_PANE_MODES / topbarPaneLabel", () => {
    it("lists exactly the three topbar-owned pane surfaces", () => {
      expect(TOPBAR_PANE_MODES).toStrictEqual(["score", "diff", "workbench"]);
    });

    it("gives each mode a distinct Chinese label", () => {
      const labels = TOPBAR_PANE_MODES.map((mode) => topbarPaneLabel(mode));
      expect(labels).toStrictEqual(["总谱", "差异", "工作台"]);
      expect(new Set(labels).size).toBe(3);
    });
  });

  describe("buildTopbarViewModel - title", () => {
    it("falls back to the default empty-session title when no label is given", () => {
      const model = buildTopbarViewModel(baseInput());
      expect(model.title).toBe("新会话");
      expect(model.titleHidden).toBe(false);
    });

    it("falls back to the default title for an empty-string label", () => {
      const model = buildTopbarViewModel({ ...baseInput(), sessionLabel: "" });
      expect(model.title).toBe("新会话");
    });

    it("uses the real session label when present", () => {
      const model = buildTopbarViewModel({ ...baseInput(), sessionLabel: "修复登录页 bug" });
      expect(model.title).toBe("修复登录页 bug");
      expect(model.titleHidden).toBe(false);
    });

    it("replaces a real session label with the locked placeholder while locked, never leaking it", () => {
      const model = buildTopbarViewModel({
        ...baseInput(),
        sessionLabel: "敏感项目名称",
        locked: true,
      });
      expect(model.title).toBe("Metre 已锁定");
      expect(model.title).not.toContain("敏感项目名称");
      expect(model.titleHidden).toBe(true);
    });
  });

  describe("buildTopbarViewModel - running pill", () => {
    it("hides the pill when nothing is running", () => {
      const model = buildTopbarViewModel({ ...baseInput(), runningCount: 0 });
      expect(model.runningLabel).toBeNull();
      expect(model.runningCount).toBe(0);
    });

    it("shows a Chinese running-count label when something is running", () => {
      const model = buildTopbarViewModel({ ...baseInput(), runningCount: 3 });
      expect(model.runningLabel).toBe("在跑 3");
      expect(model.runningCount).toBe(3);
    });

    it("clamps a negative count to zero and hides the pill", () => {
      const model = buildTopbarViewModel({ ...baseInput(), runningCount: -2 });
      expect(model.runningCount).toBe(0);
      expect(model.runningLabel).toBeNull();
    });
  });

  describe("buildTopbarViewModel - active pane", () => {
    it("reports null when the pane is closed", () => {
      const model = buildTopbarViewModel({ ...baseInput(), activePaneMode: null });
      expect(model.activeTopbarPane).toBeNull();
    });

    it.each(TOPBAR_PANE_MODES)("reports %s as active when the pane shows it", (mode) => {
      const model = buildTopbarViewModel({ ...baseInput(), activePaneMode: mode });
      expect(model.activeTopbarPane).toBe(mode);
    });

    it.each(["sessions", "compare", "memory-editor"] as const)(
      "reports null for the non-topbar pane surface %s, without claiming any button active",
      (mode) => {
        const model = buildTopbarViewModel({ ...baseInput(), activePaneMode: mode });
        expect(model.activeTopbarPane).toBeNull();
      },
    );
  });

  describe("buildTopbarViewModel - lock gating", () => {
    it("enables writes when unlocked", () => {
      const model = buildTopbarViewModel({ ...baseInput(), locked: false });
      expect(model.locked).toBe(false);
      expect(model.writeDisabled).toBe(false);
    });

    it("disables writes when locked", () => {
      const model = buildTopbarViewModel({ ...baseInput(), locked: true });
      expect(model.locked).toBe(true);
      expect(model.writeDisabled).toBe(true);
    });
  });
});
