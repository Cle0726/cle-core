import { afterEach, describe, expect, it } from "vitest";
import { installSidebarHelpersBoot } from "./sidebar-helpers-boot.ts";

describe("sidebar-helpers-boot", () => {
  afterEach(() => {
    delete (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie;
  });

  it("publishes all 8 frozen helper groups under window.Pinkie.sidebarHelpers", () => {
    const api = installSidebarHelpersBoot();
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);
    expect((window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.sidebarHelpers).toBe(
      api,
    );

    // 1. palette-sidebar-commands/shaping
    expect(api!.palette.paletteProjectMatch("新建项目")).toBe(true);
    expect(api!.palette.projectCommandPaletteItem("folder")?.id).toBe("pinkie-new-project");
    expect(
      api!.palette.mapSessionSearchResults(
        [
          { key: "agent:metre:1", title: "总谱" },
          { key: "agent:main:2", title: "无关" },
        ],
        "metre",
      ),
    ).toHaveLength(1);

    // 2. reasoning-review/text
    expect(api!.reasoningReview.reviewStatusText("ultra", "fixing", { issues: 2 })).toBe(
      "Ultra · 发现 2 处问题，正在修正",
    );
    expect(api!.reasoningReview.isTerminalReviewPhase("passed")).toBe(true);

    // 3. session-archive/choice
    expect(api!.sessionArchive.defaultArchiveChoiceForRunningChildren(0)).toBe("parent");
    expect(api!.sessionArchive.defaultArchiveChoiceForRunningChildren(2)).toBeNull();
    expect(api!.sessionArchive.archiveChildPromptCopy(3).title).toBe("还有 3 个子会话在跑");

    // 4. sidebar-connection/status
    expect(api!.connection.connectionState(true, 950)).toBe("slow");
    expect(api!.connection.connectionStateLabel("online", true)).toBe("在线");

    // 5. sidebar-project-naming/naming
    expect(api!.projectNaming.sameFolder("F:/Work/App/", "f:/work/app")).toBe(true);
    expect(api!.projectNaming.uniqueProjectName("项目", new Set(["项目"]))).toBe("项目 2");

    // 6. sidebar-tooltip/geometry
    const pos = api!.tooltip.tooltipPosition(
      { left: 10, top: 20, bottom: 40 },
      { width: 80, height: 24 },
      { width: 400, height: 300 },
    );
    expect(pos).toEqual({ left: 10, top: 46 });
    expect(
      api!.tooltip.isTextFullyShown("你好", "你好", [
        {
          scrollWidth: 40,
          clientWidth: 40,
          scrollHeight: 20,
          clientHeight: 20,
          overflowY: "visible",
        },
      ]),
    ).toBe(true);

    // 7. sidebar-effort
    expect(api!.effort.resolveEffortLevel("agent:metre:s1", "max", null)).toBe("max");

    // 8. sidebar-new-session-shortcut
    expect(
      api!.shortcut.isNewSessionShortcutEvent({
        key: "n",
        metaKey: false,
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        repeat: false,
        defaultPrevented: false,
        insideEditor: false,
      }),
    ).toBe(true);
  });

  it("stays inert when window.Pinkie.sidebarHelpers is already owned", () => {
    const existing = Object.freeze({ owner: "legacy" });
    (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie = {
      sidebarHelpers: existing,
    };
    expect(installSidebarHelpersBoot()).toBeNull();
    expect((window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.sidebarHelpers).toBe(
      existing,
    );
  });

  it("returns null when no window is supplied", () => {
    expect(installSidebarHelpersBoot(null)).toBeNull();
  });
});
