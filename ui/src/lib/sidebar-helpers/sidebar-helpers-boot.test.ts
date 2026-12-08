/* @vitest-environment jsdom */

// K6 sidebar helpers boot: the 5 laolao-sidebar.js pure helper namespaces on Pinkie.sidebarHelpers.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installSidebarHelpers,
  SIDEBAR_HELPERS,
  type SidebarHelpers,
} from "./sidebar-helpers-boot.ts";

type Target = { Pinkie?: unknown };
type WindowWithPinkie = Window & { Pinkie?: Record<string, unknown> };

const win = window as unknown as WindowWithPinkie;
let hadWindowPinkie = false;
let hadWindowHelpers = false;

beforeEach(() => {
  hadWindowPinkie = Object.hasOwn(win, "Pinkie");
  hadWindowHelpers = Boolean(win.Pinkie && Object.hasOwn(win.Pinkie, "sidebarHelpers"));
});

afterEach(() => {
  // isolate: false — undo only what these tests added to the shared window.
  if (!hadWindowPinkie) {
    delete win.Pinkie;
  } else if (!hadWindowHelpers && win.Pinkie?.sidebarHelpers === SIDEBAR_HELPERS) {
    delete win.Pinkie.sidebarHelpers;
  }
});

function helpersOf(target: Target): SidebarHelpers {
  return (target.Pinkie as { sidebarHelpers: SidebarHelpers }).sidebarHelpers;
}

describe("installSidebarHelpers", () => {
  it("publishes the 5 frozen namespaces on window.Pinkie.sidebarHelpers by default", () => {
    expect(installSidebarHelpers()).toBe(SIDEBAR_HELPERS);
    const helpers = helpersOf(win);
    expect(Object.isFrozen(helpers)).toBe(true);
    expect(Object.keys(helpers).toSorted()).toEqual([
      "paletteCommands",
      "projectNaming",
      "sessionArchive",
      "state",
      "tooltip",
    ]);
    for (const namespace of Object.values(helpers)) {
      expect(Object.isFrozen(namespace)).toBe(true);
    }
  });

  it("is idempotent and keeps existing Pinkie keys", () => {
    const pinkie = { other: 1 };
    const target: Target = { Pinkie: pinkie };
    expect(installSidebarHelpers(target)).toBe(SIDEBAR_HELPERS);
    expect(installSidebarHelpers(target)).toBe(SIDEBAR_HELPERS);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie.other).toBe(1);
    expect(helpersOf(target)).toBe(SIDEBAR_HELPERS);
  });

  it("is inert when sidebarHelpers is owned elsewhere or Pinkie is unusable", () => {
    const foreign = Object.freeze({});
    const owned: Target = { Pinkie: { sidebarHelpers: foreign } };
    expect(installSidebarHelpers(owned)).toBeNull();
    expect(helpersOf(owned)).toBe(foreign);
    expect(installSidebarHelpers({ Pinkie: 7 })).toBeNull();
    expect(installSidebarHelpers({ Pinkie: Object.freeze({}) })).toBeNull();
  });

  it("runs every namespace end-to-end through Pinkie.sidebarHelpers", () => {
    const target: Target = {};
    installSidebarHelpers(target);
    const { paletteCommands, sessionArchive, projectNaming, state, tooltip } = helpersOf(target);

    expect(paletteCommands.projectCommandPaletteItem("打开项目")?.action).toBe(
      "nav:pinkie-new-project",
    );
    expect(paletteCommands.projectCommandPaletteItem("天气")).toBeUndefined();
    expect(
      paletteCommands
        .mapSessionSearchResults(
          [{ key: "agent:project:a", title: "甲" }, { key: "agent:main:b" }],
          "project",
        )
        .map((item) => item.action),
    ).toEqual(["session:agent:project:a"]);

    expect(sessionArchive.archiveChildPromptCopy(2).title).toBe("还有 2 个子会话在跑");
    expect(sessionArchive.defaultArchiveChoiceForRunningChildren(0)).toBe("parent");
    expect(sessionArchive.defaultArchiveChoiceForRunningChildren(3)).toBeNull();
    expect(sessionArchive.isArchiveChildChoice("stop")).toBe(true);

    expect(projectNaming.uniqueProjectName("碧琪", new Set(["碧琪", "碧琪 2"]))).toBe("碧琪 3");
    expect(projectNaming.sameFolder("/Proj/", "/proj")).toBe(true);
    expect(projectNaming.findProjectByFolder("/proj", { 甲: "/Proj/" })).toBe("甲");
    expect(projectNaming.uniquePlacementProjectName("甲", { 甲: "/a" }, {})).toBe("甲（2）");

    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    const saved = { ...state.emptySidebarState(), projects: { 甲: ["agent:project:a"] } };
    state.writeSidebarModeState("project", saved, storage);
    expect(store.has(state.sidebarStateStorageKey("project"))).toBe(true);
    const read = state.readSidebarModeState("project", storage);
    expect(state.projectOfSession(read, "agent:project:a")).toBe("甲");
    expect(state.sidebarModeForSessionKey("agent:metre:x")).toBe("metre");
    expect(state.SIDEBAR_MODES).toContain("metre");

    expect(
      tooltip.tooltipPosition(
        { left: 10, top: 100, bottom: 120 },
        { width: 50, height: 20 },
        { width: 800, height: 600 },
      ),
    ).toEqual({ left: 10, top: 126 });
    expect(tooltip.isTextFullyShown("abc", "x  abc y", [])).toBe(true);
  });
});
