import { describe, expect, it } from "vitest";
import { SidebarController, buildSidebarVisibleState } from "./sidebar-controller.ts";
import type { SessionRow } from "../transport/rpc-types.ts";

function row(overrides: Partial<SessionRow> & { key: string }): SessionRow {
  return {
    label: "",
    updatedAt: 0,
    hasActiveRun: false,
    ...overrides,
  };
}

describe("buildSidebarVisibleState", () => {
  it("builds a tree, applies status + keyword filters, and groups by pin/archive", () => {
    const rows = [
      row({ key: "a", label: "Alpha", updatedAt: 3 }),
      row({ key: "a:subagent:1", label: "Alpha child", parentSessionKey: "a", updatedAt: 2 }),
      row({ key: "b", label: "Beta \u51fa\u9519", updatedAt: 1 }),
    ] as SessionRow[];
    const meta = new Map([["b", { archived: true }]]);
    const state = buildSidebarVisibleState(rows, "all", "", meta, new Set());

    expect(state.tree).toHaveLength(2);
    expect(state.visibleKeysInOrder).toEqual(["a", "a:subagent:1", "b"]);
    const groupIds = state.groups.map((g) => g.id);
    expect(groupIds).toEqual(["active", "archived"]);
  });

  it("keeps a matching descendant's ancestor chain visible under a keyword filter", () => {
    const rows = [
      row({ key: "a", label: "Alpha", updatedAt: 2 }),
      row({ key: "a:subagent:1", label: "needle", parentSessionKey: "a", updatedAt: 1 }),
    ] as SessionRow[];
    const state = buildSidebarVisibleState(rows, "all", "needle", new Map(), new Set());
    expect(state.visibleKeysInOrder).toEqual(["a", "a:subagent:1"]);
  });

  it("rolls up running + pending-descendant badge counts over the filtered tree", () => {
    const rows = [
      row({ key: "a", label: "Alpha", hasActiveRun: true, updatedAt: 2 }),
      row({ key: "a:subagent:1", label: "child", parentSessionKey: "a", updatedAt: 1 }),
    ] as SessionRow[];
    const state = buildSidebarVisibleState(rows, "all", "", new Map(), new Set(["a:subagent:1"]));
    const rootCounts = state.badgeCounts.get("a");
    expect(rootCounts).toEqual({ runningCount: 1, pendingDescendantCount: 1 });
  });
});

describe("SidebarController session tree + keyboard nav", () => {
  function makeController(): SidebarController {
    const controller = new SidebarController();
    controller.setSessions([
      row({ key: "a", label: "Alpha", updatedAt: 3 }),
      row({ key: "b", label: "Beta", updatedAt: 2 }),
      row({ key: "c", label: "Gamma", updatedAt: 1 }),
    ] as SessionRow[]);
    return controller;
  }

  it("exposes filter/keyword getters and setters", () => {
    const controller = makeController();
    expect(controller.getFilter()).toBe("all");
    controller.setFilter("running");
    expect(controller.getFilter()).toBe("running");
    controller.setKeyword("beta");
    expect(controller.getKeyword()).toBe("beta");
  });

  it("jumps to the Nth visible session via Ctrl/Cmd+digit", () => {
    const controller = makeController();
    expect(controller.jumpToVisibleIndex(2)).toBe("b");
    expect(controller.jumpToVisibleIndex(9)).toBeNull();
  });

  it("steps through the visible flat list for Ctrl+Tab, wrapping at the ends", () => {
    const controller = makeController();
    expect(controller.stepVisibleSession("c", "next")).toBe("a");
    expect(controller.stepVisibleSession("a", "previous")).toBe("c");
  });

  it("steps the nested tree focus for Arrow keys", () => {
    const controller = new SidebarController();
    controller.setSessions([
      row({ key: "a", label: "Alpha", updatedAt: 2 }),
      row({ key: "a:subagent:1", label: "child", parentSessionKey: "a", updatedAt: 1 }),
    ] as SessionRow[]);
    expect(controller.stepTreeFocus("a", "ArrowRight")).toBe("a:subagent:1");
    expect(controller.stepTreeFocus("a:subagent:1", "ArrowLeft")).toBe("a");
  });

  it("classifies a row's badge, honoring the controller's pending-session set", () => {
    const controller = makeController();
    controller.setPendingSessionKeys(new Set(["a"]));
    expect(controller.getRowBadge({ key: "a", label: "" } as SessionRow)).toBe("pending");
    expect(controller.getRowBadge({ key: "b", label: "" } as SessionRow)).toBe("idle");
  });
});

describe("SidebarController command palette", () => {
  const candidates = [
    { id: "1", kind: "session" as const, label: "Alpha" },
    { id: "2", kind: "action" as const, label: "New session" },
  ];

  it("ranks candidates by the current query and resets selection on a new query", () => {
    const controller = new SidebarController();
    controller.stepPaletteSelection(candidates, "next");
    controller.setPaletteQuery("alp");
    expect(controller.getPaletteSelectedIndex()).toBeNull();
    const results = controller.getPaletteResults(candidates);
    expect(results[0]?.candidate.id).toBe("1");
  });

  it("steps the selected index, wrapping across the ranked results", () => {
    const controller = new SidebarController();
    controller.setPaletteQuery("");
    expect(controller.stepPaletteSelection(candidates, "next")).toBe(0);
    expect(controller.stepPaletteSelection(candidates, "previous")).toBe(1);
  });
});

describe("SidebarController in-page find", () => {
  const items = [
    { id: "1", text: "hello world" },
    { id: "2", text: "world peace" },
  ];

  it("finds matches for the current query and steps the active index", () => {
    const controller = new SidebarController();
    controller.setFindQuery("world");
    expect(controller.getFindMatches(items)).toHaveLength(2);
    expect(controller.stepFindMatch(items, "next")).toBe(0);
    expect(controller.stepFindMatch(items, "next")).toBe(1);
  });

  it("splits text for highlighting against the current query", () => {
    const controller = new SidebarController();
    controller.setFindQuery("world");
    expect(controller.splitForHighlight("hello world")).toEqual([
      { text: "hello ", isMatch: false },
      { text: "world", isMatch: true },
    ]);
  });

  it("exposes the static shortcut cheat sheet, grouped and flattened", () => {
    const controller = new SidebarController();
    expect(controller.getShortcutGroups().length).toBeGreaterThan(0);
    expect(controller.getFlattenedShortcuts().length).toBeGreaterThan(0);
  });
});

describe("SidebarController title inline edit (Escape protection)", () => {
  it("only consumes Escape for the session actually being edited", () => {
    const controller = new SidebarController();
    controller.beginTitleEdit("a", "Original");

    const consumed = controller.handleTitleEscape("a");
    expect(consumed.consumed).toBe(true);
    expect(consumed.state.editing).toBe(false);

    const notEditing = controller.handleTitleEscape("b");
    expect(notEditing.consumed).toBe(false);
  });

  it("commits a trimmed, non-empty draft and reports the committed title", () => {
    const controller = new SidebarController();
    controller.beginTitleEdit("a", "Original");
    controller.updateTitleDraft("a", "  Renamed  ");
    const result = controller.commitTitleEdit("a");
    expect(result?.committed).toBe("Renamed");
  });

  it("falls back to the original title when committing a blank draft", () => {
    const controller = new SidebarController();
    controller.beginTitleEdit("a", "Original");
    controller.updateTitleDraft("a", "   ");
    const result = controller.commitTitleEdit("a");
    expect(result?.committed).toBeNull();
    expect(result?.state.original).toBe("Original");
  });

  it("returns null operations for a session with no in-progress edit", () => {
    const controller = new SidebarController();
    expect(controller.updateTitleDraft("missing", "x")).toBeNull();
    expect(controller.commitTitleEdit("missing")).toBeNull();
    expect(controller.cancelTitleEdit("missing")).toBeNull();
  });

  it("redacts worktree chip paths to their last two segments", () => {
    const controller = new SidebarController();
    const chips = controller.getWorktreeChips({
      workdir: "C:\\Users\\jane\\Projects\\cle-core\\apps\\metre-web",
      branch: "win/k8-3",
      worktree: null,
    });
    expect(chips.workdir).toBe("\u2026\\apps\\metre-web");
    expect(chips.branch).toBe("win/k8-3");
    expect(chips.worktree).toBeNull();
  });
});

describe("SidebarController lock-screen redaction", () => {
  it("redacts the pinned summary preview only while locked", () => {
    const controller = new SidebarController();
    expect(controller.getPinnedSummaryPreview("secret body text")).toBe("secret body text");
    controller.setLocked(true);
    expect(controller.getPinnedSummaryPreview("secret body text")).toBe("\u4f1a\u8bdd\u5185\u5bb9\u5df2\u9501\u5b9a");
    controller.setLocked(false);
    expect(controller.getPinnedSummaryPreview("secret body text")).toBe("secret body text");
  });

  it("redacts every pin bar preview while locked, without losing identity", () => {
    const controller = new SidebarController();
    controller.pinMessage({ turnId: "t1", sequence: 1 }, "visible preview", 100);
    controller.setLocked(true);
    const locked = controller.getPinBarState();
    expect(locked.items[0]?.preview).toBe("\u2022\u2022\u2022\u2022\u2022\u2022");
    expect(locked.items[0]?.turnId).toBe("t1");
    controller.setLocked(false);
    expect(controller.getPinBarState().items[0]?.preview).toBe("visible preview");
  });
});

describe("SidebarController pin bar", () => {
  it("pins, sorts by sequence or recency, unpins, and toggles idempotently", () => {
    const controller = new SidebarController();
    controller.pinMessage({ turnId: "t2", sequence: 2 }, "second", 200);
    controller.pinMessage({ turnId: "t1", sequence: 1 }, "first", 100);

    const bySequence = controller.getPinBarState("sequence");
    expect(bySequence.items.map((i) => i.turnId)).toEqual(["t1", "t2"]);

    const byRecency = controller.getPinBarState("recency");
    expect(byRecency.items.map((i) => i.turnId)).toEqual(["t2", "t1"]);

    controller.unpinMessage({ turnId: "t1", sequence: 1 });
    expect(controller.getPinBarState().items).toHaveLength(1);

    controller.togglePinMessage({ turnId: "t1", sequence: 1 }, "first again", 300);
    expect(controller.getPinBarState().items).toHaveLength(2);
    controller.togglePinMessage({ turnId: "t1", sequence: 1 }, "first again", 300);
    expect(controller.getPinBarState().items).toHaveLength(1);
  });

  it("finds the jump index into a rendered timeline, or -1 when scrolled out", () => {
    const controller = new SidebarController();
    const timeline = [{ sequence: 1 }, { sequence: 2 }, { sequence: 3 }];
    expect(controller.findPinJumpIndex(timeline, { turnId: "x", sequence: 2 })).toBe(1);
    expect(controller.findPinJumpIndex(timeline, { turnId: "x", sequence: 99 })).toBe(-1);
  });
});

describe("SidebarController parent-return guard", () => {
  it("records and recalls a scroll/focus anchor for a parent session", () => {
    const controller = new SidebarController();
    expect(controller.peekReturnAnchor("parent")).toBeNull();
    controller.recordReturnAnchor("parent", { scrollTop: 42, focusKey: "child-1" });
    expect(controller.peekReturnAnchor("parent")).toEqual({ scrollTop: 42, focusKey: "child-1" });
    controller.clearReturnAnchor("parent");
    expect(controller.peekReturnAnchor("parent")).toBeNull();
  });

  it("clears every recorded anchor on a full resync", () => {
    const controller = new SidebarController();
    controller.recordReturnAnchor("a", { scrollTop: 1, focusKey: null });
    controller.recordReturnAnchor("b", { scrollTop: 2, focusKey: null });
    controller.clearAllReturnAnchors();
    expect(controller.peekReturnAnchor("a")).toBeNull();
    expect(controller.peekReturnAnchor("b")).toBeNull();
  });
});

describe("SidebarController session export", () => {
  it("exports a session and derives a filesystem-safe filename from its title", () => {
    const controller = new SidebarController();
    const input = {
      sessionTitle: "My / Session: Report?",
      threadId: "thread-1",
      items: [],
    };
    const { result, filename } = controller.exportSessionToFile(input, "markdown");
    expect(result.format).toBe("markdown");
    expect(filename).toBe("My Session Report.md");
  });

  it("delegates directly to exportSession for a plain call", () => {
    const controller = new SidebarController();
    const result = controller.exportSession(
      { sessionTitle: "T", threadId: "x", items: [] },
      "json",
    );
    expect(result.format).toBe("json");
  });
});

it("navigates the grouped order after pinning and archiving without reordering tree focus", () => {
  const controller = new SidebarController();
  controller.setSessions([
    row({ key: "recent", updatedAt: 3 }),
    row({ key: "active", updatedAt: 2 }),
    row({ key: "older", updatedAt: 1 }),
  ]);
  expect(controller.jumpToVisibleIndex(1)).toBe("recent");
  controller.setSessionMeta(new Map([
    ["recent", { archived: true }],
    ["older", { pinned: true }],
  ]));
  expect(controller.jumpToVisibleIndex(1)).toBe("older");
  expect(controller.stepVisibleSession("older", "next")).toBe("active");
  expect(controller.stepVisibleSession("older", "previous")).toBe("recent");
  expect(controller.stepTreeFocus("recent", "ArrowDown")).toBe("active");
});
