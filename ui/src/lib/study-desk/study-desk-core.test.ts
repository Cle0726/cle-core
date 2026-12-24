import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STUDY_DESK_CHAPTERS,
  STUDY_DESK_MOCK_DATA,
  boardDayDiff,
  buildMockTodayData,
  computeBeijingBoardMeta,
  createBoardSparkline,
  createDeskChatController,
  createDeskConversationController,
  createDeskKit,
  createDeskSplitController,
  createStudyDeskBoardViewSpec,
  createStudyDeskController,
  extractDeskInlineReferences,
  extractDeskMessageText,
  extractDeskMessageTimestamp,
  extractDeskRefsFromText,
  formatBoardShortDate,
  formatDeskHourMinute,
  formatQuestionFeedback,
  getBackViewName,
  getBackViewOf,
  handleMockDeskRequest,
  normalizeAnswerIds,
  parseQuestionStemParts,
  parseRef,
  renderPlainBoardHeadline,
  resolveOptionId,
  resolveSubjectIdForChapter,
  tileWorkspacePanes,
} from "./index.ts";

type DeskRequest = NonNullable<
  NonNullable<Parameters<typeof createStudyDeskController>[0]>["gwRequest"]
>;

const here = path.dirname(fileURLToPath(import.meta.url));
const cssPath = path.resolve(here, "../../styles/study-desk-core.css");

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-desk-chat-active");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-desk-entry");
});

describe("K6-23a study-desk core", () => {
  it("builds SVG stars, stamps, ref chips/cards, and undoable receipts via desk-kit", async () => {
    const kit = createDeskKit();
    expect(parseRef("point:c5-1")).toEqual({ kind: "point", id: "c5-1" });
    expect(parseRef("invalid")).toBeNull();

    const s = kit.star("mastered", { label: "独立掌握" });
    expect(s.dataset.s).toBe("gold");
    expect(s.getAttribute("aria-label")).toBe("独立掌握");
    expect(document.getElementById("pk-sprite")).not.toBeNull();

    const row = kit.stars({ gold: 1, full: 2, half: 1, total: 6 });
    expect(row.querySelectorAll(".pk-star").length).toBe(6);

    const onOpen = vi.fn();
    const chip = kit.refChip({ kind: "point", title: "循环结构", state: "lit" }, { onOpen });
    chip.click();
    expect(onOpen).toHaveBeenCalledOnce();

    const card = kit.refCard({ kind: "note", title: "指针笔记", subtitle: "C语言" }, { onOpen });
    expect(card.textContent).toContain("指针笔记");

    let undone = false;
    const rcpt = kit.receipt("收进笔记：循环", {
      onUndo: async () => {
        undone = true;
      },
    });
    const undoBtn = rcpt.querySelector<HTMLButtonElement>("button");
    expect(undoBtn).not.toBeNull();
    undoBtn?.click();
    await vi.waitFor(() => expect(undone).toBe(true));
    expect(rcpt.dataset.undone).toBe("");
  });

  it("handles pure study-desk data helpers, layout tiling, stem parsing, and demo requests", () => {
    expect(STUDY_DESK_MOCK_DATA.syllabus.length).toBe(5);
    expect(STUDY_DESK_CHAPTERS.get("c5")).toBe("循环结构");

    const ws: {
      panes: Array<{ view: string; rect?: { x: number; y: number; w: number; h: number } }>;
      tiled: boolean;
    } = {
      panes: [{ view: "today" }, { view: "deskchat" }],
      tiled: false,
    };
    tileWorkspacePanes(ws);
    expect(ws.tiled).toBe(true);
    expect(ws.panes[0].rect?.w).toBeCloseTo(0.718, 3);
    expect(ws.panes[1].rect?.x).toBeCloseTo(0.73, 3);
    expect(ws.panes[1].rect?.w).toBeCloseTo(0.27, 3);

    expect(getBackViewName("today", false)).toBe("回今日");
    expect(getBackViewName("today", true)).toBe("回营地");
    expect(getBackViewName("gamemap", true)).toBe("回地图");
    expect(getBackViewOf({ view: "stage", returnView: "board" })).toBe("board");
    expect(getBackViewOf({ view: "board", returnView: "notes" })).toBe("today");

    expect(resolveSubjectIdForChapter("ee4")).toBe("ee");
    expect(resolveSubjectIdForChapter("net3")).toBe("net");
    expect(resolveSubjectIdForChapter("m2")).toBe("math");
    expect(resolveSubjectIdForChapter("e1")).toBe("en");
    expect(resolveSubjectIdForChapter("c8")).toBe("c");

    const parsed = parseQuestionStemParts({
      kind: "single",
      q: "判断：do-while 至少执行一次\n\nint x = 0;",
    });
    expect(parsed.judge).toBe(true);
    expect(parsed.stem).toBe("do-while 至少执行一次");
    expect(parsed.code).toBe("int x = 0;");

    expect(normalizeAnswerIds("A, B")).toEqual(["A", "B"]);
    expect(resolveOptionId("option", 2)).toBe("C");
    expect(
      formatQuestionFeedback(
        { hintUsed: false, confidence: 95 },
        { correct: true, independent: true, lit: true },
        { kind: "single", o: ["a", "b"] },
      ),
    ).toContain("点亮".slice(1));

    const today = buildMockTodayData(new Date("2026-12-04T04:00:00Z"));
    expect((today.mastery as { total: number }).total).toBe(144);
    const local: Record<string, unknown> = {};
    const set = handleMockDeskRequest(
      "pinkie.learning.desk.set",
      { chapter: "c5", size: 2 },
      local,
      1000,
    );
    expect((set.questions as unknown[]).length).toBe(2);
    const ans = handleMockDeskRequest(
      "pinkie.learning.desk.answer",
      { questionId: "c5-74", answer: "B", confidence: 95, hintUsed: false },
      local,
    );
    expect(ans.correct).toBe(true);
    expect(ans.independent).toBe(true);
  });

  it("mounts study-desk shell, manages views, chat split toggle, theme, and cleans up cleanly", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    const gwRequest = vi.fn(async (method: string) => {
      if (method === "pinkie.learning.desk.today") {
        return buildMockTodayData();
      }
      if (method === "pinkie.learning.focus.status") {
        return { active: false };
      }
      if (method === "pinkie.learning.focus.start") {
        return { focus: { id: "f-1" } };
      }
      if (method === "pinkie.learning.focus.stop") {
        return { ok: true };
      }
      return {};
    });

    const kit = createDeskKit();
    const desk = createStudyDeskController({
      gwRequest: gwRequest as unknown as DeskRequest,
      getSessionKey: () => "agent:learning:main",
      deskKit: () => kit,
      randomId: () => "11111111-1111-4111-8111-111111111111",
    });
    const split = createDeskSplitController({ desk: () => desk });

    desk.reconcile();
    expect(desk.isMounted()).toBe(true);
    expect(document.getElementById("pinkie-study-desk")).not.toBeNull();
    const splitIcon = document.querySelector("[data-desk-split] svg path");
    expect
      .soft(splitIcon?.getAttribute("d"))
      .toBe("M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z");
    desk.go("today");
    await vi.waitFor(() => expect(document.querySelector(".home .task")).not.toBeNull());
    const home = document.querySelector(".home");
    const heading = home?.querySelector(".greet");
    const subtitle = home?.querySelector(".home-subtitle");
    const task = home?.querySelector(".task");
    expect.soft(heading?.parentElement).toBe(subtitle?.parentElement);
    expect.soft(subtitle?.previousElementSibling).toBe(heading);
    expect(task?.parentElement).toBe(heading?.parentElement);
    expect(task?.querySelector("h3")?.textContent).toBe("C 语言 · 循环结构");
    expect(task?.querySelector(".go")?.textContent).toBe("开始练习");

    // Register deskchat view and toggle chat split via controller
    desk.registerView("deskchat", {
      title: "学习台对话",
      mount: (host) => {
        host.textContent = "chat-ready";
      },
    });
    split.toggle(true);
    expect(desk.hasChat()).toBe(true);
    expect(desk.cards().map((c) => c.view)).toEqual(["today", "deskchat"]);

    // Theme toggle syncs [data-theme-mode] and root [data-theme]
    desk.toggleTheme();
    expect(document.documentElement.dataset.themeMode).toBe("dark");
    expect(document.getElementById("pinkie-study-desk")?.dataset.theme).toBe("night");

    // Heavy lock prevents concurrent heavy view
    const release = desk.claimHeavy("pdf");
    expect(typeof release).toBe("function");
    if (typeof release === "function") {
      release();
    }

    split.destroy();
    desk.destroy();
    expect(desk.isMounted()).toBe(false);
    expect(document.getElementById("pinkie-study-desk")).toBeNull();
  });

  it.each([
    { key: "Escape", code: "Escape" },
    { key: "k", code: "KeyK", ctrlKey: true },
    { key: "k", code: "KeyK", metaKey: true },
  ])("leaves %o to native chat after restoring a saved desk", (shortcut) => {
    const session = "agent:learning:dashboard:restore";
    const storageKey = `pinkie-desk-pages:${session}`;
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    localStorage.setItem(storageKey, JSON.stringify({ panes: [{ view: "board" }] }));
    const desk = createStudyDeskController({ getSessionKey: () => session });
    try {
      desk.reconcile();
      const saved = localStorage.getItem(storageKey);
      const press = (init: KeyboardEventInit) =>
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }),
        );
      expect(press(shortcut)).toBe(true);
      expect(document.documentElement.dataset.pinkieStudyDesk).toBe("chat");
      expect(localStorage.getItem(storageKey)).toBe(saved);
      expect(desk.cards()[0].view).toBe("board");

      desk.go("board");
      expect(document.documentElement.dataset.pinkieStudyDesk).toBe("desk");
      expect(press({ key: "Escape" })).toBe(false);
      expect(desk.cards()[0].view).toBe("today");
    } finally {
      desk.destroy();
      localStorage.removeItem(storageKey);
    }
  });

  it("defers a saved view's late registration until the desk is visible", () => {
    const session = "agent:learning:dashboard:late-view";
    const storageKey = `pinkie-desk-pages:${session}`;
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    localStorage.setItem(storageKey, JSON.stringify({ panes: [{ view: "board" }] }));
    const desk = createStudyDeskController({ getSessionKey: () => session });
    const mount = vi.fn((host: HTMLElement) => {
      host.textContent = "late board";
    });
    try {
      desk.reconcile();
      desk.registerView("board", { title: "看板", mount });
      expect(document.documentElement.dataset.pinkieStudyDesk).toBe("chat");
      expect(desk.cards()[0].view).toBe("board");
      expect(mount).not.toHaveBeenCalled();
      expect(document.querySelector(".desk-page-body .view")).toBeNull();
      desk.go("board");
      expect(document.documentElement.dataset.pinkieStudyDesk).toBe("desk");
      expect(mount).toHaveBeenCalledOnce();
      expect(document.querySelector('.view[data-view="board"]')?.textContent).toBe("late board");
    } finally {
      desk.destroy();
      localStorage.removeItem(storageKey);
    }
  });

  it("handles board helpers, sparklines, safe headline rendering, and board view mount", async () => {
    expect(boardDayDiff("2026-12-01", "2026-12-11")).toBe(10);
    expect(formatBoardShortDate("2026-12-04")).toBe("12 月 04 日");
    expect(formatBoardShortDate(null)).toBe("尚无法推算");
    const meta = computeBeijingBoardMeta(Date.parse("2026-12-04T04:00:00Z"));
    expect(meta.week).toBeGreaterThan(40);
    expect(meta.kickerFor("7d")).toContain("最近 7 天");

    const headlineEl = document.createElement("div");
    renderPlainBoardHeadline(headlineEl, "本周<em>重点突破</em><script>alert(1)</script>");
    expect(headlineEl.querySelector("script")).toBeNull();
    expect(headlineEl.querySelector("em.pk-hl")?.textContent).toBe("重点突破");

    const spark = createBoardSparkline([10, 20, 15, 30]);
    expect(spark.querySelector("path")?.getAttribute("d")).toMatch(/^M/);

    const host = document.createElement("div");
    document.body.append(host);
    const req = vi.fn(async (method: string) => {
      if (method.endsWith(".metrics")) {
        return {
          minutes: { total: 45, delta: 0.2, series: [10, 15, 20] },
          answered: { total: 12, independentRate: 0.75, series: [4, 4, 4] },
          reviews: { done: 8, backlog: 2, series: [3, 5] },
          streak: { current: 5, best: 9, series: [1, 1, 1] },
          learning: {
            total: 144,
            learned: 20,
            practiced: 10,
            mastered: 4,
            learnedNotPracticed: 10,
          },
          pace: null,
        };
      }
      if (method.endsWith(".digest")) {
        return { rows: [{ id: "E1", label: "近 7 天", values: { minutes: 45 } }] };
      }
      if (method.endsWith(".insight")) {
        return {
          status: "ok",
          headline: "稳步<em>前进</em>",
          findings: [{ text: "保持节奏", evidence: ["E1"] }],
        };
      }
      if (method === "pinkie.learning.ref.receipts") {
        return { receipts: [] };
      }
      return {};
    });

    const boardSpec = createStudyDeskBoardViewSpec();
    const handle = boardSpec.mount(host, {
      request: req as unknown as DeskRequest,
      sessionKey: "agent:learning:desk-chat:abc",
      go: vi.fn(),
      deskKit: createDeskKit(),
    });
    await vi.waitFor(() => expect(host.querySelectorAll(".b-metric").length).toBe(4));
    expect(host.querySelector(".b-headline em.pk-hl")?.textContent).toBe("前进");
    handle?.unmount?.();
  });

  it("handles desk conversation message parsing and desk-chat ref/strip helpers without MutationObserver", async () => {
    expect(
      extractDeskMessageText({ role: "assistant", content: [{ type: "text", text: "你好" }] }),
    ).toBe("你好");
    expect(extractDeskMessageTimestamp({ role: "user", timestamp: 1700000000 })).toBe(
      1700000000000,
    );
    expect(extractDeskRefsFromText("请问 [[DESK_REF_V1 point:c5-1 note:n2]]")).toEqual([
      "point:c5-1",
      "note:n2",
    ]);
    expect(formatDeskHourMinute(22.5)).toBe("22:30");

    const refs = extractDeskInlineReferences(
      {
        inline: {
          v: 1,
          kind: "desk_card",
          id: "point:c5-1",
          sessionKey: "agent:learning:desk-chat:1",
        },
      },
      "agent:learning:desk-chat:1",
    );
    expect(refs.length).toBe(1);

    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    const kit = createDeskKit();
    const req = vi.fn(async (method: string) => {
      if (method === "chat.history") {
        return {
          messages: [
            { id: "m1", role: "assistant", content: "测试回复", timestamp: 1700000000000 },
          ],
        };
      }
      if (method === "pinkie.learning.ref.receipts") {
        return { receipts: [] };
      }
      if (method === "pinkie.learning.desk.today") {
        return buildMockTodayData();
      }
      return {};
    });
    const desk = createStudyDeskController({
      gwRequest: req as unknown as DeskRequest,
      getSessionKey: () => "agent:learning:main",
      deskKit: () => kit,
      randomId: () => "22222222-2222-4222-8222-222222222222",
    });
    desk.reconcile();
    const conv = createDeskConversationController({
      desk: () => desk,
      isSplitOpen: () => true,
    });
    const chat = createDeskChatController({
      kit: () => kit,
      desk: () => desk,
      conversation: () => conv,
    });

    desk.go("today");
    conv.sync();
    expect(conv.active()).toBe(true);
    await vi.waitFor(() => expect(conv.thread()?.textContent).toContain("测试回复"));
    expect(chat.active()).toBe(true);

    chat.destroy();
    conv.destroy();
    desk.destroy();
  });

  it("pops the ink rail tooltips out to the right, never off the window's left edge", () => {
    const css = readFileSync(cssPath, "utf8");
    const sel = "#pinkie-study-desk.pk-ink .rail-nav button .nav-tip {";
    const start = css.indexOf(sel);
    expect(start).toBeGreaterThan(-1);
    const rule = css.slice(start, css.indexOf("}", start));
    expect(rule).toMatch(/left:\s*calc\(100%\s*\+\s*\d+px\)/u);
    expect(rule).not.toMatch(/(^|[\s;{])right:\s*\d/u);
  });

  it("enforces K6 CSS invariants on study-desk-core.css", () => {
    const css = readFileSync(cssPath, "utf8");
    expect(css).toMatch(/#pinkie-study-desk \.home \.h-left\s*\{[^}]*align-self:\s*start/);
    expect(css).toMatch(/#pinkie-study-desk \.home-subtitle\s*\{[^}]*margin:\s*8px 0 0/);
    expect(css.length).toBeGreaterThan(5000);
    expect(css).not.toContain("light-dark(");
    expect(css).not.toContain("!important");
    expect(css).toContain('[data-theme-mode="dark"]');
    expect(css).toContain("#pinkie-study-desk");
    const opens = (css.match(/\{/g) ?? []).length;
    const closes = (css.match(/\}/g) ?? []).length;
    expect(opens).toBe(closes);
  });

  it("keeps the pressed split button tint ahead of the ink rail-foot colour", () => {
    // The ink layer (study-desk-core.css below, plus the still-shipped
    // laolao-study-desk-ink.css) paints every rail-foot button with --pk-ink-3.
    // The pressed rule must outrank that, or .on never changes the colour.
    const css = readFileSync(cssPath, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = /([^{}]+)\{\s*color:\s*var\(--pink-ink, #b42f6e\);\s*\}/.exec(css);
    expect(rule, "pressed split rule must exist").not.toBeNull();
    const pressed = specificity(rule![1].trim());
    const ink = specificity("#pinkie-study-desk.pk-ink .rail-foot button");
    expect(compareSpecificity(pressed, ink)).toBeGreaterThan(0);
    expect(rule![1]).toContain("[data-desk-split].on");
  });

  it("blocks study-desk entries by default without data-pinkie-desk-preview and mounts button entry", () => {
    document.documentElement.dataset.laolaoMode = "learning";
    document.body.innerHTML = `
      <aside class="sidebar">
        <nav class="sidebar-nav"><div class="nav-section__items"></div></nav>
      </aside>
      <div class="dashboard-header__breadcrumb"></div>
      <textarea id="native-composer">这段学习草稿应保留</textarea>
    `;
    const composer = document.getElementById("native-composer") as HTMLTextAreaElement;
    composer.focus();

    const observerCallbacks: Array<() => void> = [];
    const watch = vi.fn();
    const disconnect = vi.fn();
    const toasts: string[] = [];
    const desk = createStudyDeskController({
      getSessionKey: () => "agent:learning:main",
      onToast: (message) => toasts.push(message),
      createDomObserver: (cb) => {
        observerCallbacks.push(cb);
        return { watch, disconnect };
      },
    });
    const split = createDeskSplitController({ desk: () => desk });
    const openSplit = vi.fn();
    const chat = createDeskChatController({
      kit: () => createDeskKit(),
      desk: () => desk,
      conversation: () => null,
      openSplit,
    });

    try {
      desk.reconcile();
      expect(document.documentElement.dataset.pinkieStudyDesk).toBe("chat");
      expect(document.documentElement.hasAttribute("data-pinkie-desk-entry")).toBe(true);
      expect(watch).toHaveBeenCalledWith(document.body, {
        childList: true,
        attributes: true,
        attributeFilter: ["class"],
      });

      const entry = document.querySelector<HTMLButtonElement>(".pinkie-desk-entry");
      expect(entry).not.toBeNull();
      expect(entry?.tagName).toBe("BUTTON");
      expect(entry?.type).toBe("button");
      expect(entry?.getAttribute("href")).toBeNull();
      expect(entry?.textContent).toBe("学习台");
      expect(entry?.title).toBe("学习台（开发中）");
      expect(entry?.parentElement?.classList.contains("nav-section__items")).toBe(true);

      // Collapsing the sidebar relocates the entry button into the header breadcrumb.
      document.querySelector("aside.sidebar")?.classList.add("sidebar--collapsed");
      for (const cb of observerCallbacks) {
        cb();
      }
      const crumbEntry = document.querySelector<HTMLButtonElement>(".pinkie-desk-entry");
      expect(crumbEntry?.classList.contains("pinkie-desk-entry--crumb")).toBe(true);
      expect(crumbEntry?.getAttribute("href")).toBeNull();
      expect(crumbEntry?.textContent).toBe("学习台");

      const expectedToast = "这个模式还在开发中，碧琪先陪你在这里聊吧。";
      const assertBlocked = (action: () => unknown, expectFalse = false) => {
        toasts.length = 0;
        const result = action();
        if (expectFalse) {
          expect(result).toBe(false);
        }
        expect(toasts).toEqual([expectedToast]);
        expect(document.documentElement.dataset.pinkieStudyDesk).toBe("chat");
        expect(composer.value).toBe("这段学习草稿应保留");
      };

      assertBlocked(() => crumbEntry?.click());
      assertBlocked(() => desk.go("today"), true);
      assertBlocked(() => desk.go("home"), true);
      assertBlocked(() => desk.toggleChat(), true);
      assertBlocked(() => desk.setLayout("single-chat"), true);
      assertBlocked(() => desk.openOtherPage("notes"), true);
      assertBlocked(() => desk.readerContext(), true);
      assertBlocked(() =>
        document.querySelector<HTMLButtonElement>('#pinkie-study-desk [data-go="today"]')?.click(),
      );
      composer.focus();
      assertBlocked(() =>
        document.dispatchEvent(
          new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, bubbles: true }),
        ),
      );
      expect(document.activeElement).toBe(composer);

      // desk-chat openDesk must stop before opening split when desk.go() returns false.
      openSplit.mockClear();
      assertBlocked(() => chat.openDesk({ view: "today" }));
      expect(openSplit).not.toHaveBeenCalled();

      // Staying in ordinary learning chat never fires the in-development toast.
      toasts.length = 0;
      desk.go("chat");
      expect(toasts).toEqual([]);

      // Enabling preview unlocks entry and lets desk-chat open split cleanly.
      document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
      desk.go("chat");
      expect(document.querySelector<HTMLButtonElement>(".pinkie-desk-entry")?.title).toBe(
        "回到学习台",
      );
      document.querySelector<HTMLButtonElement>(".pinkie-desk-entry")?.click();
      expect(document.documentElement.dataset.pinkieStudyDesk).toBe("desk");
      expect(document.querySelector(".pinkie-desk-entry")).toBeNull();
      expect(document.documentElement.hasAttribute("data-pinkie-desk-entry")).toBe(false);

      chat.openDesk({ view: "today" });
      expect(openSplit).toHaveBeenCalledTimes(1);
    } finally {
      chat.destroy();
      split.destroy();
      desk.destroy();
    }
    expect(disconnect).toHaveBeenCalled();
    expect(document.querySelector(".pinkie-desk-entry")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-desk-entry")).toBe(false);
  });

  it("routes blocked-entry toast to __laolaoToast when present, else laolao:toast event", () => {
    document.documentElement.dataset.laolaoMode = "learning";
    const events: string[] = [];
    const onToastEvent = (event: Event) => {
      events.push((event as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("laolao:toast", onToastEvent);
    const desk = createStudyDeskController({ getSessionKey: () => "agent:learning:main" });
    try {
      desk.reconcile();
      expect(desk.go("today")).toBe(false);
      expect(events).toEqual(["这个模式还在开发中，碧琪先陪你在这里聊吧。"]);

      const legacy = vi.fn();
      Reflect.set(window, "__laolaoToast", legacy);
      try {
        expect(desk.setLayout("single-chat")).toBe(false);
        expect(legacy).toHaveBeenCalledExactlyOnceWith(
          "这个模式还在开发中，碧琪先陪你在这里聊吧。",
        );
        expect(events).toHaveLength(1);
      } finally {
        Reflect.deleteProperty(window, "__laolaoToast");
      }
    } finally {
      window.removeEventListener("laolao:toast", onToastEvent);
      desk.destroy();
    }
  });

  it("preserves newer or cleared conversation drafts when chat.send fails", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    let rejectSend: ((err: Error) => void) | null = null;
    const req = vi.fn(async (method: string) => {
      if (method === "chat.history") {
        return { messages: [] };
      }
      if (method === "chat.send") {
        return new Promise<Record<string, unknown>>((_, reject) => {
          rejectSend = reject;
        });
      }
      if (method === "pinkie.learning.desk.today") {
        return buildMockTodayData();
      }
      return {};
    });
    const desk = createStudyDeskController({
      gwRequest: req as unknown as DeskRequest,
      getSessionKey: () => "agent:learning:main",
      randomId: () => "33333333-3333-4333-8333-333333333333",
    });
    const conv = createDeskConversationController({
      desk: () => desk,
      isSplitOpen: () => true,
    });
    try {
      desk.reconcile();
      desk.go("today");
      conv.sync();

      const panel = conv.root()!;
      const field = panel.querySelector<HTMLTextAreaElement>("textarea")!;
      const sendBtn = panel.querySelector<HTMLButtonElement>(".pk-chat-send")!;
      const status = panel.querySelector<HTMLElement>('[role="status"]')!;

      for (const action of ["untouched", "rewrite", "clear"] as const) {
        field.value = "先问这个";
        field.dispatchEvent(new Event("input"));
        const sending = conv.send(field.value).catch(() => {});
        await vi.waitFor(() => expect(rejectSend).not.toBeNull());
        expect(field.value).toBe("");

        if (action !== "untouched") {
          field.value = "下一题的草稿";
          field.dispatchEvent(new Event("input"));
        }
        if (action === "clear") {
          field.value = "";
          field.dispatchEvent(new Event("input"));
        }

        const fail = rejectSend!;
        rejectSend = null;
        fail(new Error("fixture refusal"));
        await sending;

        expect(status.textContent).toContain("fixture refusal");
        const expected =
          action === "untouched" ? "先问这个" : action === "rewrite" ? "下一题的草稿" : "";
        expect(field.value, action).toBe(expected);
        expect(sendBtn.disabled, action).toBe(!expected);
      }
    } finally {
      conv.destroy();
      desk.destroy();
    }
  });
});

/** [ids, classes/attributes/pseudo-classes, elements] for a simple selector list. */
function specificity(selector: string): [number, number, number] {
  const ids = (selector.match(/#[\w-]+/g) ?? []).length;
  const classes = (selector.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) ?? []).length;
  const elements = (
    selector
      .replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|:[\w-]+/g, " ")
      .match(/(^|[\s>+~])([a-zA-Z][\w-]*)/g) ?? []
  ).length;
  return [ids, classes, elements];
}

function compareSpecificity(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return 0;
}
