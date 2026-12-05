import { describe, expect, it } from "vitest";
import {
  mapSessionSearchResults,
  paletteProjectMatch,
  projectCommandPaletteItem,
} from "./shaping.js";

describe("paletteProjectMatch", () => {
  it("matches Chinese project/folder keywords", () => {
    expect(paletteProjectMatch("我的项目")).toBe(true);
    expect(paletteProjectMatch("文件夹在哪")).toBe(true);
  });

  it("matches English project/folder keywords case-insensitively", () => {
    expect(paletteProjectMatch("new Project")).toBe(true);
    expect(paletteProjectMatch("FOLDER search")).toBe(true);
  });

  it("is false for queries without any project/folder keyword", () => {
    expect(paletteProjectMatch("hello world")).toBe(false);
  });

  it("treats null/undefined/empty query as non-matching", () => {
    expect(paletteProjectMatch(undefined)).toBe(false);
    expect(paletteProjectMatch(null)).toBe(false);
    expect(paletteProjectMatch("")).toBe(false);
  });
});

describe("mapSessionSearchResults", () => {
  const agentId = "agent-1";

  it("maps a matching item to a palette session item with the agent-scoped key prefix", () => {
    const results = [{ key: "agent:agent-1:sess-a", title: "Alpha" }];
    expect(mapSessionSearchResults(results, agentId)).toEqual([
      {
        id: "session-agent:agent-1:sess-a",
        label: "Alpha",
        icon: "messageSquare",
        category: "chats",
        action: "session:agent:agent-1:sess-a",
      },
    ]);
  });

  it("filters out items belonging to a different agent", () => {
    const results = [
      { key: "agent:agent-1:sess-a", title: "Mine" },
      { key: "agent:agent-2:sess-b", title: "Not mine" },
    ];
    const mapped = mapSessionSearchResults(results, agentId);
    expect(mapped).toHaveLength(1);
    expect(mapped[0].label).toBe("Mine");
  });

  it("falls back to 新会话 when the item has no title", () => {
    const results = [{ key: "agent:agent-1:sess-a" }];
    expect(mapSessionSearchResults(results, agentId)[0].label).toBe("新会话");
  });

  it("drops items with a missing/malformed key", () => {
    const results = [{ title: "No key" }, { key: "", title: "Empty key" }];
    expect(mapSessionSearchResults(results, agentId)).toEqual([]);
  });

  it("returns an empty array for an empty results list", () => {
    expect(mapSessionSearchResults([], agentId)).toEqual([]);
  });
});

describe("projectCommandPaletteItem", () => {
  it("returns the new-project command item when the query matches", () => {
    expect(projectCommandPaletteItem("新建项目")).toEqual({
      id: "pinkie-new-project",
      label: "打开文件夹建项目…",
      icon: "folder",
      category: "navigation",
      action: "nav:pinkie-new-project",
    });
  });

  it("returns undefined when the query does not match", () => {
    expect(projectCommandPaletteItem("hello")).toBeUndefined();
    expect(projectCommandPaletteItem(undefined)).toBeUndefined();
  });
});
