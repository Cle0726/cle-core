import { describe, expect, it } from "vitest";
import {
  CLOSED_SLASH_MENU_STATE,
  closeSlashMenu,
  filterSlashCommands,
  moveSlashMenuHighlight,
  openSlashMenu,
  resolveHighlightedSlashCommand,
  setSlashMenuQuery,
  type SlashCommand,
} from "./slash-menu-state.ts";

const COMMANDS: readonly SlashCommand[] = [
  { id: "new-session", label: "新会话", hint: "开启一个新的会话" },
  { id: "git-commit", label: "提交代码", hint: "git commit" },
  { id: "git-status", label: "查看状态", hint: "git status" },
  { id: "rename", label: "重命名会话" },
];

describe("open/closeSlashMenu", () => {
  it("opens with an empty query and first item highlighted", () => {
    expect(openSlashMenu()).toEqual({ isOpen: true, query: "", highlightedIndex: 0 });
  });

  it("closes back to the shared closed state", () => {
    const open = openSlashMenu();
    expect(closeSlashMenu()).toBe(CLOSED_SLASH_MENU_STATE);
    expect(closeSlashMenu()).not.toBe(open);
  });
});

describe("filterSlashCommands", () => {
  it("returns everything for an empty or whitespace-only query", () => {
    expect(filterSlashCommands(COMMANDS, "")).toEqual(COMMANDS);
    expect(filterSlashCommands(COMMANDS, "   ")).toEqual(COMMANDS);
  });

  it("matches case-insensitively against id, label, and hint", () => {
    expect(filterSlashCommands(COMMANDS, "GIT").map((c) => c.id)).toEqual(["git-commit", "git-status"]);
    expect(filterSlashCommands(COMMANDS, "新会话").map((c) => c.id)).toEqual(["new-session"]);
  });

  it("requires every space-separated token to match, order-independent", () => {
    expect(filterSlashCommands(COMMANDS, "commit git").map((c) => c.id)).toEqual(["git-commit"]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filterSlashCommands(COMMANDS, "nonexistent-xyz")).toEqual([]);
  });
});

describe("setSlashMenuQuery", () => {
  it("is a no-op while closed", () => {
    expect(setSlashMenuQuery(CLOSED_SLASH_MENU_STATE, "git")).toBe(CLOSED_SLASH_MENU_STATE);
  });

  it("updates the query and resets the highlight while open", () => {
    const moved = moveSlashMenuHighlight(openSlashMenu(), "next", 4);
    expect(moved.highlightedIndex).toBe(1);
    const requeried = setSlashMenuQuery(moved, "git");
    expect(requeried).toEqual({ isOpen: true, query: "git", highlightedIndex: 0 });
  });
});

describe("moveSlashMenuHighlight", () => {
  it("is a no-op while closed", () => {
    expect(moveSlashMenuHighlight(CLOSED_SLASH_MENU_STATE, "next", 4)).toBe(CLOSED_SLASH_MENU_STATE);
  });

  it("is a no-op when there are no visible rows", () => {
    const open = openSlashMenu();
    expect(moveSlashMenuHighlight(open, "next", 0)).toBe(open);
  });

  it.each(["next", "previous"] as const)("moves %s from the displayed row after a list shrinks", (direction) => {
    const state = moveSlashMenuHighlight(openSlashMenu(), "previous", COMMANDS.length);
    const visible = COMMANDS.slice(0, 3);
    expect(resolveHighlightedSlashCommand(state, visible)).toBe(visible[2]);

    const moved = moveSlashMenuHighlight(state, direction, visible.length);
    expect(resolveHighlightedSlashCommand(moved, visible)).toBe(visible[direction === "next" ? 0 : 1]);
  });

  it("wraps forward past the last row to the first", () => {
    let state = openSlashMenu();
    state = moveSlashMenuHighlight(state, "next", 3); // 0 -> 1
    state = moveSlashMenuHighlight(state, "next", 3); // 1 -> 2
    state = moveSlashMenuHighlight(state, "next", 3); // 2 -> 0 (wrap)
    expect(state.highlightedIndex).toBe(0);
  });

  it("wraps backward past the first row to the last", () => {
    const state = moveSlashMenuHighlight(openSlashMenu(), "previous", 3);
    expect(state.highlightedIndex).toBe(2);
  });
});

describe("resolveHighlightedSlashCommand", () => {
  it("returns null while closed", () => {
    expect(resolveHighlightedSlashCommand(CLOSED_SLASH_MENU_STATE, COMMANDS)).toBeNull();
  });

  it("returns null when the filtered list is empty", () => {
    expect(resolveHighlightedSlashCommand(openSlashMenu(), [])).toBeNull();
  });

  it("returns the command at the highlighted index", () => {
    const state = moveSlashMenuHighlight(openSlashMenu(), "next", COMMANDS.length);
    expect(resolveHighlightedSlashCommand(state, COMMANDS)?.id).toBe("git-commit");
  });

  it("clamps a stale highlight to the last row after the list shrinks (e.g. query narrowed it)", () => {
    const state = { isOpen: true, query: "", highlightedIndex: 3 };
    const narrowed = filterSlashCommands(COMMANDS, "git");
    expect(resolveHighlightedSlashCommand(state, narrowed)?.id).toBe("git-status");
  });
});
