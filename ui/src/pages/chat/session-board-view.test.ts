import { render } from "lit";
import { describe, expect, it } from "vitest";
import {
  buildView,
  type SessionBoardLiveBag,
  type SessionBoardView,
  type SessionRow,
} from "./session-board-data.ts";
import {
  formatSessionBoardCost,
  formatSessionBoardElapsed,
  renderSessionBoardList,
  sessionBoardDoingText,
  summarizeSessionBoard,
} from "./session-board-view.ts";

const NOW = 10_000_000;

function bag(): SessionBoardLiveBag {
  return {
    doing: new Map(),
    waiting: new Map(),
    errors: new Map(),
    started: new Map(),
    tools: new Map(),
    stale: false,
    openedAt: 0,
    expandedParents: new Set(),
  };
}

function viewOf(rows: SessionRow[], live = bag()): SessionBoardView {
  return buildView(rows, live, NOW);
}

function mount(view: SessionBoardView, options: Parameters<typeof renderSessionBoardList>[1]) {
  const root = document.createElement("div");
  render(renderSessionBoardList(view, options), root);
  return root;
}

const running = (key: string, extra: Partial<SessionRow> = {}): SessionRow => ({
  key,
  hasActiveRun: true,
  status: "running",
  startedAt: NOW - 125_000,
  updatedAt: NOW - 1000,
  ...extra,
});

describe("session board view copy", () => {
  it("formats elapsed time like the legacy board", () => {
    expect(formatSessionBoardElapsed({ since: 0, sinceEstimated: false }, NOW)).toBe("");
    expect(formatSessionBoardElapsed({ since: NOW - 10_000, sinceEstimated: false }, NOW)).toBe(
      "不到 1 分",
    );
    expect(formatSessionBoardElapsed({ since: NOW - 5 * 60_000, sinceEstimated: false }, NOW)).toBe(
      "5 分",
    );
    expect(
      formatSessionBoardElapsed({ since: NOW - 125 * 60_000, sinceEstimated: true }, NOW),
    ).toBe("至少 2 时 5 分");
    expect(formatSessionBoardElapsed({ since: NOW + 1, sinceEstimated: false }, NOW)).toBe("");
  });

  it("summarizes per skin", () => {
    const rows = (states: string[]) =>
      ({ rows: states.map((state) => ({ state })), running: states.length }) as never;
    expect(summarizeSessionBoard(rows(["ask", "run"]), "pinkie")).toBe("1 个在等你点头");
    expect(summarizeSessionBoard(rows(["run", "run"]), "pinkie")).toBe("2 个在跑");
    expect(summarizeSessionBoard({ rows: [], running: 0 }, "pinkie")).toBe("都歇着呢");
    expect(summarizeSessionBoard(rows(["ask"]), "metre")).toBe("等你（1）");
    expect(summarizeSessionBoard(rows(["run"]), "metre")).toBe("1 个声部在奏");
    expect(summarizeSessionBoard(null, "metre")).toBe("休止");
  });

  it("rewrites a bare 在跑 for queued rows and marks offline rows", () => {
    expect(sessionBoardDoingText({ state: "queued", doing: "在跑" }, "pinkie", false)).toBe(
      "排队中",
    );
    expect(sessionBoardDoingText({ state: "run", doing: "读取" }, "pinkie", false)).toBe("读取");
    expect(sessionBoardDoingText({ state: "run", doing: "读取" }, "pinkie", true)).toBe(
      "断线前在跑",
    );
    expect(sessionBoardDoingText({ state: "ask", doing: "" }, "metre", false)).toBe("等你确认");
    expect(sessionBoardDoingText({ state: "done", doing: "" }, "pinkie", false)).toBe("完成啦！");
  });

  it("formats cost", () => {
    expect(formatSessionBoardCost(0.1234)).toBe("$0.123");
    expect(formatSessionBoardCost(undefined)).toBe("读不到");
    expect(formatSessionBoardCost(Number.NaN)).toBe("读不到");
  });
});

describe("renderSessionBoardList", () => {
  it("renders the empty state per skin", () => {
    const empty = viewOf([]);
    const pinkie = mount(empty, { skin: "pinkie", now: NOW });
    expect(pinkie.querySelector(".pk-sb-empty p")?.textContent).toBe("现在没有在跑的会话");
    expect(pinkie.querySelector(".pk-sb-empty-art")).not.toBeNull();
    const metre = mount(empty, { skin: "metre", now: NOW });
    expect(metre.querySelector(".pk-sb-empty p")?.textContent).toBe("这一声部还没开始");
    expect(metre.querySelector(".pk-sb-lamp")).not.toBeNull();
  });

  it("renders a running row with sticker, mode, title and elapsed time", () => {
    const root = mount(viewOf([running("agent:main:a", { label: "写周报" })]), {
      skin: "pinkie",
      now: NOW,
    });
    const row = root.querySelector<HTMLElement>(".pk-sb-row");
    expect(row?.dataset.sbKey).toBe("agent:main:a");
    expect(row?.dataset.state).toBe("run");
    expect(row?.getAttribute("role")).toBe("option");
    expect(row?.querySelector(".pk-sb-sticker")?.getAttribute("src")).toBe(
      "/laolao-pinkie-status-working.png",
    );
    expect(row?.querySelector(".pk-sb-mode")?.textContent).toBe("唠嗑");
    expect(row?.querySelector(".pk-sb-title")?.textContent).toBe("写周报");
    expect(row?.querySelector(".pk-sb-time")?.textContent).toBe("2 分");
  });

  it("renders a metre lamp instead of a sticker and lights running rows", () => {
    const root = mount(viewOf([running("agent:metre:a")]), { skin: "metre", now: NOW });
    expect(root.querySelector(".pk-sb-sticker")).toBeNull();
    expect(root.querySelector<HTMLElement>(".pk-sb-lamp")?.dataset.lit).toBe("1");
  });

  it("folds past 12 rows unless unfolded in the metre skin", () => {
    const rows = Array.from({ length: 14 }, (_, i) => running(`agent:main:s${i}`));
    const folded = viewOf(rows);
    const view = { ...folded, rows: buildView(rows, bag(), NOW, { allRows: true }).rows, more: 0 };
    const closed = mount(view, { skin: "metre", now: NOW });
    expect(closed.querySelectorAll(".pk-sb-row")).toHaveLength(12);
    expect(closed.querySelector("[data-sb-fold]")?.textContent?.trim()).toBe("还有 2 个在跑");
    const open = mount(view, { skin: "metre", now: NOW, unfolded: true });
    expect(open.querySelectorAll(".pk-sb-row")).toHaveLength(14);
    expect(open.querySelector("[data-sb-fold]")?.textContent?.trim()).toBe("收起");
    expect(open.querySelector("[data-sb-fold]")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("adds a cross-mode hint only for rows from another mode", () => {
    const root = mount(viewOf([running("agent:main:a"), running("agent:project:b")]), {
      skin: "pinkie",
      now: NOW,
      cross: "chat",
    });
    const titles = [...root.querySelectorAll<HTMLElement>(".pk-sb-row")].map((r) =>
      r.getAttribute("title"),
    );
    expect(titles).toContain("会切到「项目」");
    expect(titles.filter((t) => t === null)).toHaveLength(1);
  });

  it("shows the offline notice and dims rows", () => {
    const live = bag();
    live.stale = true;
    const root = mount(viewOf([running("agent:main:a")], live), { skin: "pinkie", now: NOW });
    expect(root.querySelector(".pk-sb-offline")?.textContent).toContain("网关断了");
    expect(root.querySelector<HTMLElement>(".pk-sb-row")?.dataset.offline).toBe("1");
    expect(root.querySelector(".pk-sb-doing")?.textContent).toBe("断线前在跑");
  });

  it("opens the detail drawer with the cost line when asked", () => {
    const view = viewOf([running("agent:main:a")]);
    const closed = mount(view, { skin: "pinkie", now: NOW });
    expect(closed.querySelector(".pk-sb-detail")).toBeNull();
    const open = mount(view, {
      skin: "pinkie",
      now: NOW,
      detailOpen: new Set(["agent:main:a"]),
      costs: new Map([["agent:main:a", "$0.250"]]),
    });
    expect(open.querySelector("[data-sb-expand]")?.getAttribute("aria-expanded")).toBe("true");
    expect(open.querySelector("[data-sb-cost]")?.textContent).toBe("$0.250");
    const reading = mount(view, {
      skin: "pinkie",
      now: NOW,
      detailOpen: new Set(["agent:main:a"]),
    });
    expect(reading.querySelector("[data-sb-cost]")?.textContent).toBe("读取中…");
  });

  it("renders recent rows under 刚做完 and a usage bar that flags overflow", () => {
    const done: SessionRow = { key: "agent:main:z", status: "done", updatedAt: NOW - 60_000 };
    const root = mount(
      viewOf([done, running("agent:main:a", { totalTokens: 95, contextTokens: 100 })]),
      {
        skin: "pinkie",
        now: NOW,
      },
    );
    expect(root.querySelector(".pk-sb-sub")?.textContent).toBe("刚做完");
    expect(root.querySelector(".pk-sb-list.is-recent .pk-sb-row")).not.toBeNull();
  });

  it("expands child rows only when the parent is expanded", () => {
    const parent = running("agent:main:parent");
    const child = running("agent:main:subagent:kid", { spawnedBy: "agent:main:parent" });
    const collapsed = mount(viewOf([parent, child]), { skin: "pinkie", now: NOW });
    expect(collapsed.querySelector(".pk-sb-kids")?.textContent?.trim()).toBe("另有 1 个分身在跑");
    expect(collapsed.querySelector(".pk-sb-row.is-child")).toBeNull();
    const live = bag();
    live.expandedParents!.add("agent:main:parent");
    const expanded = mount(viewOf([parent, child], live), { skin: "pinkie", now: NOW });
    expect(expanded.querySelector(".pk-sb-kids")?.getAttribute("aria-expanded")).toBe("true");
    expect(expanded.querySelectorAll(".pk-sb-row.is-child")).toHaveLength(1);
    expect(expanded.querySelector(".pk-sb-row.is-child .pk-sb-kids")).toBeNull();
  });
});
