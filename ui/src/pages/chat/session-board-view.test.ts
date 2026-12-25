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

  it("keeps both Pinkie fold states labeled and the collapse button present", () => {
    const rows = Array.from({ length: 16 }, (_, i) => running(`agent:main:s${i}`));
    const view = buildView(rows, bag(), NOW, { allRows: true });
    for (const expandedPanel of [false, true]) {
      const root = mount(view, { skin: "pinkie", now: NOW, expandedPanel });
      const fold = root.querySelector("[data-sb-fold]");
      expect(root.querySelectorAll(".pk-sb-row")).toHaveLength(expandedPanel ? 16 : 12);
      expect(fold?.textContent?.trim()).toBe(expandedPanel ? "收起" : "还有 4 个在跑");
      expect(fold?.getAttribute("aria-expanded")).toBe(String(expandedPanel));
    }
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

  it.each(["pinkie", "metre"] as const)(
    "keeps untrusted titles, keys and expanded details as text in %s",
    (skin) => {
      const payload = '<svg onload="alert(1)">" &</svg>';
      const key = 'agent:main:a" onclick="alert(1)';
      const live = bag();
      live.tools?.set(key, [payload]);
      live.waiting.set(key, { command: payload });
      const root = mount(viewOf([running(key, { label: payload, model: payload })], live), {
        skin,
        now: NOW,
        detailOpen: new Set([key]),
      });
      const row = root.querySelector(".pk-sb-row")!;
      expect(row.getAttribute("data-sb-key")).toBe(key);
      expect(row.querySelector(".pk-sb-title")?.textContent).toBe(payload);
      expect(row.querySelector(".pk-sb-doing")?.textContent).toContain(payload);
      expect(
        [...root.querySelectorAll(".pk-sb-detail dd")].filter((el) => el.textContent === payload),
      ).toHaveLength(3);
      expect(root.querySelector("svg, [onload], [onclick]")).toBeNull();
    },
  );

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

describe("Metre session board accessible names", () => {
  it("names a row once without borrowing its nested buttons' action labels", () => {
    const parent = running("agent:metre:a", { label: "合成报告" });
    const child = running("agent:metre:a:subagent:b", { spawnedBy: parent.key, label: "图表" });
    const live = bag();
    live.expandedParents?.add(parent.key);
    const root = mount(viewOf([parent, child], live), {
      skin: "metre",
      now: NOW,
      detailOpen: new Set([parent.key]),
    });
    const rows = root.querySelectorAll('[role="option"]');
    expect(rows[0].getAttribute("aria-label")).toBe(
      "Metre 合成报告 在跑 2 分 另有 1 个分身在跑 会话 1",
    );
    expect(rows[1].getAttribute("aria-label")).toBe("Metre 图表 在跑 2 分 会话 1 的分身 1");
    expect(rows[0].querySelector("[data-sb-expand]")?.getAttribute("aria-label")).toBe(
      "收起会话 1「合成报告」的详情",
    );
    expect(rows[0].querySelector("[data-sb-kids]")?.getAttribute("aria-label")).toBe(
      "另有 1 个分身在跑，收起会话 1「合成报告」的分身",
    );
  });

  it("distinguishes duplicate RTL rows and refreshes the visible status and elapsed time", () => {
    const view = viewOf(["a", "b"].map((id) => running("agent:project:" + id, { label: "تقرير" })));
    const root = mount(view, { skin: "metre", now: NOW, cross: "metre" });
    const names = () =>
      [...root.querySelectorAll('[role="option"]')].map((n) => n.getAttribute("aria-label"));
    expect(names()).toEqual(["项目 تقرير 在跑 2 分 会话 1", "项目 تقرير 在跑 2 分 会话 2"]);
    render(
      renderSessionBoardList(
        { ...view, offline: true },
        { skin: "metre", now: NOW + 60_000, cross: "metre" },
      ),
      root,
    );
    expect(names()).toEqual([
      "项目 تقرير 断线前在跑 3 分 会话 1",
      "项目 تقرير 断线前在跑 3 分 会话 2",
    ]);
    expect(root.querySelector('[role="option"]')?.getAttribute("title")).toBe("会切到「项目」");
  });

  it("uses the recent position and never adds blank titles or session keys to row names", () => {
    const root = mount(
      viewOf([
        running("agent:metre:a", { label: "   " }),
        { key: "agent:metre:b", label: "agent:metre:b", status: "done", updatedAt: NOW },
      ]),
      { skin: "metre", now: NOW },
    );
    expect(
      [...root.querySelectorAll('[role="option"]')].map((n) => n.getAttribute("aria-label")),
    ).toEqual(["Metre 新会话 在跑 2 分 会话 1", "Metre 新会话 完成 刚做完的会话 1"]);
  });

  it("names both groups and updates the detail action when a row is reused", () => {
    const a = running("agent:metre:a", { label: "报告" });
    const b = running("agent:metre:b", { label: "报告" });
    const done = { key: "agent:metre:z", status: "done", updatedAt: NOW, label: "报告" };
    const options = { skin: "metre", now: NOW, detailOpen: new Set([a.key]) } as const;
    const root = mount(viewOf([a, b, done]), options);
    const names = (selector: string) =>
      [...root.querySelectorAll(selector)].map((n) => n.getAttribute("aria-label"));
    expect(names('[role="listbox"]')).toEqual(["当前会话", "刚做完的会话"]);
    expect(names("[data-sb-expand]")).toEqual([
      "收起会话 1「报告」的详情",
      "展开会话 2「报告」的详情",
      "展开刚做完的会话 1「报告」的详情",
    ]);
    render(renderSessionBoardList(viewOf([b, a, done]), options), root);
    const button = root.querySelector('[data-sb-expand="agent:metre:a"]');
    expect(button?.getAttribute("aria-label")).toBe("收起会话 2「报告」的详情");
    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect(button?.closest('[role="option"]')?.getAttribute("tabindex")).toBe("-1");
    expect(button?.getAttribute("tabindex")).toBeNull();
  });

  it("distinguishes equal child counts, parents and child details", () => {
    const a = running("agent:metre:a");
    const b = running("agent:metre:b");
    const live = bag();
    live.expandedParents?.add(a.key);
    const rows = [a, b, ...[a, b].map((p) => running(p.key + ":subagent:x", { spawnedBy: p.key }))];
    const root = mount(viewOf(rows, live), { skin: "metre", now: NOW });
    const kids = [...root.querySelectorAll("[data-sb-kids]")];
    expect(kids.map((n) => n.textContent?.trim())).toEqual([
      "另有 1 个分身在跑",
      "另有 1 个分身在跑",
    ]);
    expect(kids.map((n) => n.getAttribute("aria-label"))).toEqual([
      "另有 1 个分身在跑，收起会话 1「新会话」的分身",
      "另有 1 个分身在跑，展开会话 2「新会话」的分身",
    ]);
    expect(kids.map((n) => n.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    expect(root.querySelector(".is-child [data-sb-expand]")?.getAttribute("aria-label")).toBe(
      "展开会话 1 的分身 1「新会话」的详情",
    );
  });

  it("retains RTL titles and falls back for blanks or a leaked session key", () => {
    const label = 'تقرير "<&>"';
    const view = viewOf([
      running("agent:metre:a", { label }),
      running("agent:metre:b", { label: "  " }),
      running("agent:metre:c", { label: "agent:metre:c" }),
    ]);
    const root = mount(view, { skin: "metre", now: NOW });
    expect(root.querySelector(".pk-sb-title")?.textContent).toBe(label);
    expect(
      [...root.querySelectorAll("[data-sb-expand]")].map((n) => n.getAttribute("aria-label")),
    ).toEqual([
      `展开会话 1「${label}」的详情`,
      "展开会话 2「新会话」的详情",
      "展开会话 3「新会话」的详情",
    ]);
  });

  it("names both fold states without changing their visible text", () => {
    const rows = Array.from({ length: 13 }, (_, i) => running(`agent:metre:s${i}`));
    const view = buildView(rows, bag(), NOW, { allRows: true });
    for (const unfolded of [false, true]) {
      const root = mount(view, { skin: "metre", now: NOW, unfolded });
      const fold = root.querySelector("[data-sb-fold]");
      expect(fold?.textContent?.trim()).toBe(unfolded ? "收起" : "还有 1 个在跑");
      expect(fold?.getAttribute("aria-expanded")).toBe(String(unfolded));
      expect(fold?.getAttribute("aria-label")).toBe(
        unfolded ? "收起，显示前 12 个会话" : "还有 1 个在跑，展开全部会话",
      );
    }
  });

  it("keeps the Pinkie panel names unchanged", () => {
    const rows = Array.from({ length: 13 }, (_, i) => running(`agent:main:s${i}`));
    rows.push(running("agent:main:subagent:x", { spawnedBy: "agent:main:s0" }));
    const root = mount(viewOf(rows), { skin: "pinkie", now: NOW });
    expect(root.querySelector("[data-sb-expand]")?.getAttribute("aria-label")).toBe("展开");
    for (const selector of [
      "[data-sb-kids]",
      "[data-sb-fold]",
      '[role="listbox"]',
      '[role="option"]',
    ]) {
      expect(root.querySelector(selector)?.getAttribute("aria-label")).toBeNull();
    }
  });
});
