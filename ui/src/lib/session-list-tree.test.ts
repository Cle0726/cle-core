// K6-2: display rules for the session list, ported from
// super-pinkie/ui/injections/laolao-session-list.js.
//
// Pure functions only (no DOM, no gateway). The title rules already live in
// ./session-titles.ts; this module adds the *display* layer on top of them:
// which title a row shows, its running/waiting/error state, and the calendar
// grouping labels. Kept byte-for-byte compatible with the injection copy so the
// two can be compared side by side until the injection is deleted.
import { describe, expect, it } from "vitest";
import {
  buildTree,
  calendarAge,
  dateGroup,
  dateLabel,
  hasMessages,
  internalRow,
  isChildRow,
  nextSelection,
  recentPage,
  searchRanges,
  sessionStatus,
  sessionTitle,
} from "./session-list-tree.ts";

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

describe("sessionTitle", () => {
  it("labels internal rows as backend records", () => {
    expect(sessionTitle({ key: "agent:main:unknown" })).toBe("后台记录");
    expect(sessionTitle({ key: "agent:main:x", meta: { internal: true } })).toBe("后台记录");
  });

  it("keeps a dispatched child's own label until it has messages", () => {
    const child = {
      key: "agent:project:pinkie-child:abc",
      label: "页面骨架",
      lineage: { parentKey: "agent:main:main" },
    };
    expect(hasMessages(child)).toBe(false);
    expect(sessionTitle(child)).toBe("页面骨架");
    expect(sessionTitle({ ...child, lastMessagePreview: "你好" })).toBe("页面骨架");
  });

  it("falls back to 新会话 when a child label is meaningless", () => {
    const child = {
      key: "agent:project:pinkie-child:abc",
      label: "你好",
      lineage: { parentKey: "agent:main:main" },
    };
    expect(sessionTitle(child)).toBe("新会话");
  });

  it("uses a real user label once the session has messages", () => {
    const session = { key: "agent:main:x", label: "修登录 bug", lastMessagePreview: "好" };
    expect(sessionTitle(session)).toBe("修登录 bug");
  });

  it("rejects garbage labels and falls back to the channel title", () => {
    expect(
      sessionTitle({ key: "agent:main:x", label: "agent:main:x", lastMessagePreview: "x" }),
    ).toBe("新会话");
    expect(
      sessionTitle({
        key: "agent:main:x",
        label: "ou_abc123",
        lastMessagePreview: "x",
        meta: { channelTitle: "微信" },
      }),
    ).toBe("微信");
  });

  it("names personas by role", () => {
    expect(sessionTitle({ key: "agent:main:subagent:z", subagentRole: "orchestrator" })).toBe(
      "协调分身",
    );
    expect(sessionTitle({ key: "agent:main:subagent:z" })).toBe("分身");
    // A short label is low-information (<4 graphemes), so the role wins.
    expect(sessionTitle({ key: "agent:main:subagent:z", label: "写手" })).toBe("分身");
    // A descriptive label is kept.
    expect(sessionTitle({ key: "agent:main:subagent:z", label: "页面骨架分身" })).toBe(
      "页面骨架分身",
    );
  });
});

describe("sessionStatus", () => {
  it("reports running for active runs and unknown-status running rows", () => {
    expect(sessionStatus({ hasActiveRun: true })).toBe("running");
    expect(sessionStatus({ hasActiveSubagentRun: true })).toBe("running");
    expect(sessionStatus({ status: "running" })).toBe("running");
    expect(sessionStatus({ status: "queued" })).toBe("running");
  });

  it("does not call an explicitly finished run running", () => {
    expect(sessionStatus({ hasActiveRun: false, status: "running" })).toBe("");
    expect(sessionStatus({ hasActiveRun: false, phase: "done", status: "done" })).toBe("");
  });

  it("reports waiting, then error", () => {
    expect(sessionStatus({ phase: "waiting" })).toBe("waiting");
    expect(sessionStatus({ phase: "error" })).toBe("error");
    expect(sessionStatus({ status: "failed" })).toBe("error");
    expect(sessionStatus({ status: "timeout" })).toBe("error");
  });
});

describe("calendar grouping", () => {
  it("counts local calendar days, not elapsed 24h windows", () => {
    expect(calendarAge(NOW - 60_000, NOW)).toBe(0);
    expect(calendarAge(NOW - 26 * 3600_000, NOW)).toBe(1);
  });

  it("treats missing or invalid timestamps as oldest", () => {
    expect(calendarAge(undefined, NOW)).toBe(Infinity);
    expect(calendarAge("not a date", NOW)).toBe(Infinity);
    expect(dateGroup(undefined, NOW)).toBe("更早");
  });

  it("groups into the five buckets", () => {
    expect(dateGroup(NOW, NOW)).toBe("今天");
    expect(dateGroup(NOW - 26 * 3600_000, NOW)).toBe("昨天");
    expect(dateGroup(NOW - 3 * 86400_000, NOW)).toBe("7 天内");
    expect(dateGroup(NOW - 10 * 86400_000, NOW)).toBe("30 天内");
    expect(dateGroup(NOW - 60 * 86400_000, NOW)).toBe("更早");
  });

  it("labels with time today, weekday within a week, else month/day", () => {
    const today = new Date(NOW);
    today.setHours(9, 5, 0, 0);
    expect(dateLabel(today.getTime(), NOW)).toBe("09:05");
    expect(dateLabel(NOW - 3 * 86400_000, NOW)).toMatch(/^周[日一二三四五六]$/);
    expect(dateLabel(NOW - 40 * 86400_000, NOW)).toMatch(/^\d{1,2}\/\d{1,2}$/);
    expect(dateLabel(undefined, NOW)).toBe("");
  });
});

describe("row predicates", () => {
  it("internalRow covers internal keys and unparented internal meta", () => {
    expect(internalRow({ key: "agent:main:unknown" })).toBe(true);
    expect(internalRow({ key: "agent:main:x", meta: { internal: true } })).toBe(true);
    expect(
      internalRow({
        key: "agent:main:x",
        meta: { internal: true },
        lineage: { parentKey: "agent:main:main" },
      }),
    ).toBe(false);
  });

  it("isChildRow follows lineage, parentSessionKey and spawnedBy", () => {
    expect(isChildRow({ lineage: { parentKey: "agent:main:main" } })).toBe(true);
    expect(isChildRow({ parentSessionKey: "agent:main:main" })).toBe(true);
    expect(isChildRow({ spawnedBy: "agent:main:main" })).toBe(true);
    expect(isChildRow({})).toBe(false);
  });
});

describe("buildTree", () => {
  const row = (key: string, extra: Record<string, unknown> = {}) => ({
    key,
    label: "会话标题测试",
    lastMessagePreview: "x",
    updatedAt: 1_000,
    ...extra,
  });

  it("sorts roots by activity, newest first", () => {
    const roots = buildTree([
      row("agent:main:a", { updatedAt: 1_000 }),
      row("agent:main:b", { updatedAt: 3_000 }),
      row("agent:main:c", { updatedAt: 2_000 }),
    ]);
    expect(roots.map((n) => n.session.key)).toEqual([
      "agent:main:b",
      "agent:main:c",
      "agent:main:a",
    ]);
  });

  it("nests a dispatched child under its parent and flattens to one level", () => {
    const roots = buildTree([
      row("agent:main:p", { updatedAt: 5_000 }),
      row("agent:project:pinkie-child:c1", {
        lineage: { parentKey: "agent:main:p" },
        updatedAt: 4_000,
      }),
      row("agent:project:pinkie-child:c2", {
        lineage: { parentKey: "agent:project:pinkie-child:c1" },
        updatedAt: 3_000,
      }),
    ]);
    // Verified against the injection: c1 nests under p and is ALSO promoted to
    // its own root (parentOf only links same-agent keys, and c1/c2 live in
    // agent:project). The flattened child list keeps c2 one level down.
    expect(roots.map((n) => n.session.key)).toEqual([
      "agent:main:p",
      "agent:project:pinkie-child:c1",
    ]);
    const child = roots.find((n) => n.session.key === "agent:project:pinkie-child:c1")!;
    expect(child.children.map((c) => c.session.key)).toEqual(["agent:project:pinkie-child:c2"]);
    expect(child.children.every((c) => c.children.length === 0)).toBe(true);
  });

  it("hides empty unparented rows but keeps the selected and live ones", () => {
    const roots = buildTree(
      [
        row("agent:main:sel", { lastMessagePreview: "" }),
        row("agent:main:live", { lastMessagePreview: "", hasActiveRun: true }),
        row("agent:main:blank", { lastMessagePreview: "" }),
      ],
      { currentKey: "agent:main:sel" },
    );
    const keys = roots.map((n) => n.session.key).toSorted();
    expect(keys).toEqual(["agent:main:live", "agent:main:sel"]);
  });

  it("attaches cross-mode dispatched parts under their parent", () => {
    const roots = buildTree([row("agent:main:p", { updatedAt: 1_000 })], {
      parts: { "agent:main:p": [{ key: "agent:metre:m", label: "总谱派活" }] },
    });
    expect(roots[0].parts.map((p) => p.key)).toEqual(["agent:metre:m"]);
  });

  it("filters by search text, keeping matching descendants", () => {
    const roots = buildTree([
      row("agent:main:p", { label: "无关标题内容" }),
      row("agent:project:pinkie-child:c1", { label: "目标关键词标题", lastMessagePreview: "x" }),
    ]);
    expect(roots).toHaveLength(2);
    const searched = buildTree(
      [
        row("agent:main:p", { label: "无关标题内容", updatedAt: 5_000 }),
        row("agent:project:pinkie-child:c1", {
          label: "目标关键词",
          lineage: { parentKey: "agent:main:p" },
          lastMessagePreview: "x",
        }),
      ],
      { query: "目标" },
    );
    // Only the matching descendant survives; the non-matching root is dropped
    // because its only child still carries the hit -> the child becomes the root.
    expect(searched.map((n) => n.session.key)).toEqual(["agent:project:pinkie-child:c1"]);
  });

  it("keeps the injection's frozen stamp for live rows so they do not reorder", () => {
    const frozen = new Map<string, number>();
    const live = row("agent:main:run", {
      lastMessagePreview: "",
      hasActiveRun: true,
      updatedAt: 9_000,
    });
    const settled = row("agent:main:done", { updatedAt: 5_000 });
    const first = buildTree([live, settled], { frozenStamps: frozen });
    const second = buildTree([{ ...live, updatedAt: 99_000 }, settled], { frozenStamps: frozen });
    expect(first.map((n) => n.session.key)).toEqual(second.map((n) => n.session.key));
  });
});

describe("recentPage", () => {
  const node = (key: string, extra: Record<string, unknown> = {}) => ({
    session: { key, label: "会话标题测试", lastMessagePreview: "x", updatedAt: 1, ...extra },
    children: [],
    workers: [],
    parts: [],
  });

  it("caps the list but always keeps the selected and live rows", () => {
    const roots = [node("a"), node("b"), node("c"), node("d", { hasActiveRun: true })];
    const page = recentPage(roots, 2, "c");
    expect(page.map((n) => n.session.key)).toEqual(["a", "b", "c", "d"]);
  });

  it.each([
    { childKey: "agent:main:child", state: { hasActiveRun: true } },
    { childKey: "agent:main:subagent:worker", state: { phase: "waiting" } },
  ])("keeps a family past the cap while $childKey is live", ({ childKey, state }) => {
    const newest = { key: "agent:main:new", lastMessagePreview: "newer", updatedAt: 30 };
    const parent = { key: "agent:main:old", lastMessagePreview: "older", updatedAt: 10 };
    const child = { key: childKey, spawnedBy: parent.key, updatedAt: 5 };
    const page = (live: boolean, selected = "") =>
      recentPage(
        buildTree([newest, parent, live ? { ...child, ...state } : child]),
        1,
        selected,
      ).map((root) => root.session.key);

    expect(page(true)).toEqual([newest.key, parent.key]);
    expect(page(true, childKey)).toEqual([newest.key, parent.key]);
    expect(page(false)).toEqual([newest.key]);
    expect(page(false, childKey)).toEqual([newest.key, parent.key]);
  });

  it("does not duplicate a row that is already visible", () => {
    const roots = [node("a"), node("b")];
    expect(recentPage(roots, 2, "a").map((n) => n.session.key)).toEqual(["a", "b"]);
  });
});

describe("searchRanges", () => {
  it("clamps ranges to text length and drops empty or invalid ones", () => {
    expect(searchRanges("hello", [[0, 2]])).toEqual([[0, 2]]);
    expect(searchRanges("hello", [[-3, 2]])).toEqual([[0, 2]]);
    expect(searchRanges("hello", [[3, 50]])).toEqual([[3, 5]]);
    expect(searchRanges("hello", [[2, 2]])).toEqual([]);
    expect(searchRanges("hello", [[3, 1]])).toEqual([]);
    expect(searchRanges("hello", [["a", 2], [1, "b"], null, "x"])).toEqual([]);
    expect(searchRanges("hello", "not-an-array")).toEqual([]);
  });

  it("merges overlapping and touching ranges, sorted by start", () => {
    expect(
      searchRanges("hello world", [
        [6, 11],
        [0, 5],
      ]),
    ).toEqual([
      [0, 5],
      [6, 11],
    ]);
    expect(
      searchRanges("hello world", [
        [0, 3],
        [2, 5],
      ]),
    ).toEqual([[0, 5]]);
    expect(
      searchRanges("hello world", [
        [0, 3],
        [3, 5],
      ]),
    ).toEqual([[0, 5]]);
  });
});

describe("nextSelection", () => {
  const order = ["a", "b", "c", "d"];

  it("toggles a single key without range or additive", () => {
    expect(nextSelection(order, [], "a", "b", false, false)).toEqual(["b"]);
    expect(nextSelection(order, ["b"], "a", "b", false, false)).toEqual([]);
  });

  it("replaces the selection with a contiguous range when not additive", () => {
    expect(nextSelection(order, ["d"], "a", "c", true, false).toSorted()).toEqual(["a", "b", "c"]);
  });

  it("adds a contiguous range onto the existing selection when additive", () => {
    expect(nextSelection(order, ["d"], "a", "c", true, true).toSorted()).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("falls back to a plain toggle when anchor or key is not in order", () => {
    expect(nextSelection(order, [], "missing", "b", true, false)).toEqual(["b"]);
    expect(nextSelection(order, [], "a", "missing", true, false)).toEqual(["missing"]);
  });
});
