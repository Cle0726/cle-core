import { describe, expect, it } from "vitest";
import {
  SHORTCUT_CHEAT_SHEET_GROUPS,
  flattenShortcutEntries,
} from "./shortcut-cheat-sheet.ts";

describe("SHORTCUT_CHEAT_SHEET_GROUPS", () => {
  it("has at least one group", () => {
    expect(SHORTCUT_CHEAT_SHEET_GROUPS.length).toBeGreaterThan(0);
  });

  it("gives every group a unique id", () => {
    const ids = SHORTCUT_CHEAT_SHEET_GROUPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every group at least one entry", () => {
    for (const group of SHORTCUT_CHEAT_SHEET_GROUPS) {
      expect(group.entries.length).toBeGreaterThan(0);
    }
  });

  it("gives every entry at least one key and a non-empty description", () => {
    for (const group of SHORTCUT_CHEAT_SHEET_GROUPS) {
      for (const entry of group.entries) {
        expect(entry.keys.length).toBeGreaterThan(0);
        expect(entry.description.length).toBeGreaterThan(0);
      }
    }
  });

  it("carries no third-party brand name in any description or group title", () => {
    const banned = /openclaw|claude|anthropic|gpt|openai/i;
    for (const group of SHORTCUT_CHEAT_SHEET_GROUPS) {
      expect(group.title).not.toMatch(banned);
      for (const entry of group.entries) {
        expect(entry.description).not.toMatch(banned);
      }
    }
  });

  it("describes how to open the sheet and keeps Escape as the close shortcut", () => {
    const help = SHORTCUT_CHEAT_SHEET_GROUPS.find((group) => group.id === "help");
    expect(help?.entries).toEqual([
      { keys: ["?"], description: "非输入态下打开快捷键一览" },
      { keys: ["Ctrl/Cmd", "/"], description: "打开快捷键一览（输入时也可用）" },
    ]);
    const dismiss = SHORTCUT_CHEAT_SHEET_GROUPS.find((group) => group.id === "dismiss");
    expect(dismiss?.entries).toContainEqual({
      keys: ["Esc"],
      description: "关闭当前最顶层浮层/弹窗，焦点归还触发锚点",
    });
  });

  it("covers the open-command-palette, in-thread find, and open-cheat-sheet shortcuts from the design spec", () => {
    const allEntries = flattenShortcutEntries();
    const hasCommandPalette = allEntries.some(
      (entry) => entry.keys.includes("K") && entry.description.includes("命令面板"),
    );
    const hasFindInThread = allEntries.some(
      (entry) => entry.keys.includes("F") && entry.description.includes("查找"),
    );
    const hasHelpOpen = allEntries.some((entry) => entry.keys.includes("?"));
    expect(hasCommandPalette).toBe(true);
    expect(hasFindInThread).toBe(true);
    expect(hasHelpOpen).toBe(true);
  });
});

describe("flattenShortcutEntries", () => {
  it("flattens all groups' entries into a single list, preserving group order", () => {
    const flattened = flattenShortcutEntries();
    const expectedCount = SHORTCUT_CHEAT_SHEET_GROUPS.reduce(
      (sum, group) => sum + group.entries.length,
      0,
    );
    expect(flattened.length).toBe(expectedCount);
    expect(flattened[0]).toEqual(SHORTCUT_CHEAT_SHEET_GROUPS[0]?.entries[0]);
  });

  it("accepts a custom groups list instead of the default", () => {
    const custom = [
      { id: "g", title: "组", entries: [{ keys: ["X"], description: "示例" }] },
    ];
    expect(flattenShortcutEntries(custom)).toEqual([{ keys: ["X"], description: "示例" }]);
  });

  it("returns an empty list for an empty groups input", () => {
    expect(flattenShortcutEntries([])).toEqual([]);
  });
});
