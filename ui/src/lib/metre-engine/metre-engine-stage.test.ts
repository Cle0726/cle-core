// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreHistoryAfterEach } from "../../test-helpers/restore-history.ts";
import { installMetreEngine, LEGACY_SCRIPT_SELECTOR } from "./metre-engine-boot.ts";
import { CLE_HOLD, createCleLine } from "./metre-engine-cle.ts";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { sideRules } from "./metre-engine-side.ts";
import { createEngineStage } from "./metre-engine-stage.ts";
import { createEngineStore, type EngineCatalog, type EngineView } from "./metre-engine-store.ts";
import { diffHtml, md, spanText, stepOf, type StageSummary } from "./metre-engine-text.ts";

const SESSION = "agent:metre:dashboard:current";
const SIDEBAR_KEY = "__laolaoSidebar";
const catalog: EngineCatalog = {
  enabled: true,
  source: "live",
  engines: [{ id: "claudeAgent", name: "Claude Code", state: "ready", models: [] }],
  levels: [],
};
const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function summaryOf(patch: Partial<StageSummary> = {}): StageSummary {
  return { status: "idle", items: [], changes: [], ...patch };
}

function externalView(summary: StageSummary, pref: Record<string, unknown> = {}): EngineView {
  return {
    pref: { engine: "claudeAgent", model: "claude-sonnet-5-5", threadId: "t1", ...pref },
    summary,
  } as EngineView;
}

function setup(view: EngineView, overrides: Record<string, unknown> = {}) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const rpc = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    calls.push([method, params]);
    if (method in overrides) {
      const value = overrides[method];
      return typeof value === "function" ? (value as (p: unknown) => unknown)(params) : value;
    }
    return method === "pinkie.engines.session" ? view : {};
  });
  const toast = vi.fn();
  const store = createEngineStore({ rpc, toast, sessionKey: () => SESSION });
  store.key = SESSION;
  store.view = view;
  store.catalog = catalog;
  const repaint = vi.fn();
  const menu = createEngineMenu({
    doc: document,
    win: window,
    store,
    isMetre: () => true,
    repaint,
  });
  const schedule = vi.fn();
  const navigateSession = vi.fn();
  const stage = createEngineStage({
    doc: document,
    win: window,
    store,
    menu,
    isMetre: () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
    repaint,
    schedule,
    navigateSession,
  });
  return { stage, store, menu, rpc, calls, toast, schedule, navigateSession };
}

restoreHistoryAfterEach();

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  history.replaceState(null, "", `/chat?session=${encodeURIComponent(SESSION)}`);
  document.body.innerHTML = '<div class="chat-main"><div class="chat-thread"></div></div>';
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.head.querySelectorAll("script, style#pk-eng-side").forEach((node) => node.remove());
  document.documentElement.removeAttribute("data-pk-engine");
  delete document.documentElement.dataset.pkEngineTitle;
  const scope = globalThis as unknown as Record<string, unknown>;
  delete scope.Pinkie;
  delete scope[SIDEBAR_KEY];
});

describe("metre-engine stage text", () => {
  it("md escapes first, then reads code fences, lists and local file links", () => {
    const html = md(
      "Hi <b>x</b> **bold** `c`\n\n- one\n- two\n\n```js\nlet a = '<i>';\n```\n[hello.md](file:///F:/a/hello.md)",
    );
    expect(html).toContain("Hi &lt;b&gt;x&lt;/b&gt; <strong>bold</strong> <code>c</code>");
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
    expect(html).toContain(
      '<pre class="pk-eng-code"><code>let a = &#39;&lt;i&gt;&#39;;</code></pre>',
    );
    expect(html).toContain("<code>hello.md</code>");
    expect(html).not.toContain("file://");
  });

  it("diff lines, step kinds and spans keep the injection's rules", () => {
    expect(diffHtml("@@ -1 +1 @@\n+a\n-b\n c")).toBe(
      '<span class="pk-eng-diff__l pk-eng-diff__l--hunk">@@ -1 +1 @@</span>' +
        '<span class="pk-eng-diff__l pk-eng-diff__l--add">+a</span>' +
        '<span class="pk-eng-diff__l pk-eng-diff__l--del">-b</span>' +
        '<span class="pk-eng-diff__l"> c</span>',
    );
    const items = [{ id: "1", kind: "command", command: "pnpm vitest run\nmore" }];
    expect(stepOf(summaryOf({ items }))).toEqual({
      kind: "test",
      text: "pnpm vitest run",
      purpose: "运行项目测试",
      mono: true,
    });
    expect(stepOf(summaryOf({ items, pending: [{}] })).kind).toBe("ask");
    expect(
      stepOf(summaryOf({ items: [{ id: "2", kind: "edit", file: "F:\\a\\b.ts" }] })).text,
    ).toBe("b.ts");
    expect(spanText(0)).toBe("");
    expect(spanText(75)).toBe("1 分 15 秒");
  });

  it("sidebar rules label engine sessions and stripe running engine work", () => {
    const css = sideRules({
      [SESSION]: {
        name: "Claude Code",
        modelName: "Claude Sonnet 5.5",
        task: true,
        status: "running",
      },
      'agent:metre:x"y': { name: 'Co"dex' },
    });
    expect(css).toContain(
      `[data-session-key="${SESSION}"] .sidebar-recent-session__link::after{content:"Claude Code · Sonnet 5.5"}`,
    );
    expect(css).toContain("box-shadow:inset 2px 0 0 var(--metre-accent,#96681C)");
    expect(css).toContain('[data-session-key="agent:metre:x\\"y"]');
    expect(css).toContain('content:"Co\\"dex"');
  });
});

describe("metre-engine stage", () => {
  it("covers .chat-main with the injection's DOM and takes it down on Metre", () => {
    const view = externalView(summaryOf({ thread: { title: "整理周报" } }));
    const { stage, store } = setup(view);
    stage.paint();
    const root = document.documentElement;
    const section = document.querySelector(".chat-main > section.pk-eng-stage");
    expect(section?.getAttribute("aria-label")).toBe("引擎台");
    // chat-pane positions .pinkie-run-native on this input while data-pk-engine is on.
    expect(document.querySelector(".chat-main .pk-eng-input textarea")).not.toBeNull();
    expect(root.getAttribute("data-pk-engine")).toBe("on");
    expect(root.dataset.pkEngineTitle).toBe("整理周报");
    expect(document.querySelector(".pk-eng-empty__title")?.textContent).toContain("Claude Code");

    store.view = { pref: { engine: "metre" } };
    stage.paint();
    expect(document.querySelector(".pk-eng-stage")).toBeNull();
    expect(root.hasAttribute("data-pk-engine")).toBe(false);
    expect(root.dataset.pkEngineTitle).toBeUndefined();
  });

  it("stays down outside Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    const { stage } = setup(externalView(summaryOf()));
    stage.paint();
    expect(document.querySelector(".pk-eng-stage")).toBeNull();
  });

  it.each(["search", "web"])(
    "redraws a count-only %s correction without replacing unchanged rows or losing draft focus",
    (kind) => {
      const items = [
        { id: "reply", kind: "reply", text: "进度一" },
        { id: "query", kind, text: "查询", count: 1 },
        { id: "note", kind: "note", text: "保留这一行" },
      ];
      const { stage, store } = setup(externalView(summaryOf({ items })));
      const row = (id: string) => document.querySelector(`.pk-eng-row[data-id="${id}"]`)!;
      const visibleCount = () => row("query").querySelector(".pk-eng-line__meta")?.textContent;
      stage.paint();
      expect(visibleCount()).toBe("1 条");
      const oldQuery = row("query");
      const note = row("note");
      const draft = document.querySelector<HTMLTextAreaElement>(".pk-eng-stage textarea")!;
      draft.value = "当前草稿";
      draft.focus();

      (store.view!.summary as StageSummary).items = [
        { ...items[0], text: "进度二" },
        { ...items[1], count: 2 },
        { ...items[2] },
      ];
      stage.paint();
      expect(row("reply").textContent).toBe("进度二");
      expect(visibleCount()).toBe("2 条");
      expect(row("query")).not.toBe(oldQuery);
      expect(row("note")).toBe(note);
      expect(document.activeElement).toBe(draft);
      expect(draft.value).toBe("当前草稿");
      const query = row("query");
      const reply = row("reply");
      expect(query.getAttribute("data-sig")).not.toContain("查询");
      stage.paint();
      expect(row("query")).toBe(query);
      expect(row("reply")).toBe(reply);

      (store.view!.summary as StageSummary).items[1] = { ...items[1], count: 0 };
      stage.paint();
      expect(visibleCount()).toBeUndefined();
      expect(row("note")).toBe(note);
      const noCount = row("query");
      (store.view!.summary as StageSummary).items[1] = { ...items[1], count: undefined };
      stage.paint();
      expect(row("query")).toBe(noCount);
      expect(document.activeElement).toBe(draft);
      stage.unmount();
    },
  );

  it("redraws only rows whose look changed, in summary order", () => {
    const view = externalView(
      summaryOf({
        items: [
          { id: "a", kind: "you", text: "整理周报" },
          { id: "b", kind: "reply", text: "好的", streaming: true },
        ],
      }),
    );
    const { stage, store } = setup(view);
    stage.paint();
    const you = document.querySelector('.pk-eng-row[data-id="a"]');
    expect(document.querySelector('.pk-eng-row[data-id="b"] .pk-eng-caret')).not.toBeNull();

    (store.view!.summary as StageSummary).items = [
      { id: "a", kind: "you", text: "整理周报" },
      { id: "b", kind: "reply", text: "好的，开始", streaming: false },
    ];
    stage.paint();
    expect(document.querySelector('.pk-eng-row[data-id="a"]')).toBe(you);
    expect(document.querySelector('.pk-eng-row[data-id="b"] .pk-eng-caret')).toBeNull();
    expect(document.querySelectorAll(".pk-eng-feed > .pk-eng-row")).toHaveLength(2);

    (store.view!.summary as StageSummary).items = [{ id: "b", kind: "reply", text: "好的，开始" }];
    stage.paint();
    expect(
      [...document.querySelectorAll(".pk-eng-feed > .pk-eng-row")].map(
        (n) => (n as HTMLElement).dataset.id,
      ),
    ).toEqual(["b"]);
  });

  it("does not send an old plan into a replacement stage", async () => {
    const old = externalView(
      summaryOf({ thread: { plan: true }, items: [{ kind: "plan", id: "p", text: "first" }] }),
    );
    const { stage, store, calls } = setup(old);
    let finish!: () => void;
    vi.spyOn(store, "choose").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    stage.paint();
    document.querySelector<HTMLButtonElement>(".pk-eng-score button")!.click();
    stage.reset();
    store.view = externalView(summaryOf(), { threadId: "t2" });
    stage.paint();
    const draft = document.querySelector<HTMLTextAreaElement>(".pk-eng-input textarea")!;
    draft.value = "second";
    finish();
    await flush();
    expect(draft.value).toBe("second");
    expect(calls.some(([method]) => method === "pinkie.engines.say")).toBe(false);
  });

  it.each(["say", "respond", "choose"])(
    "ignores a late %s after the stage resets",
    async (action) => {
      const old = externalView(
        summaryOf({
          items: [
            {
              id: "p",
              kind: "approval",
              open: true,
              requestId: "r1",
              requestKind: "command",
              prompt: "test",
            },
          ],
        }),
      );
      let finish!: () => void;
      const pending = new Promise((resolve) => {
        finish = () => resolve(action === "respond" ? old.summary : old);
      });
      const { stage, store, calls } = setup(old, { ["pinkie.engines." + action]: pending });
      stage.paint();
      const click = (selector: string) =>
        document.querySelector<HTMLButtonElement>(selector)!.click();
      if (action === "say") {
        document.querySelector<HTMLTextAreaElement>(".pk-eng-input textarea")!.value = "first";
        click(".pk-eng-send");
      } else if (action === "respond") {
        click(".pk-eng-card--ask .pk-eng-btn");
      } else {
        click(".pk-eng-chip--more");
        click("body > .pk-eng-menu .pk-eng-menu__item:last-child");
      }
      expect(calls.some(([method]) => method === "pinkie.engines." + action)).toBe(true);
      stage.reset();
      const summary = summaryOf();
      const next = externalView(summary, { threadId: "t2" });
      store.view = next;
      stage.paint();
      const send = document.querySelector<HTMLButtonElement>(".pk-eng-send")!;
      const disabled = send.disabled;
      finish();
      await flush();
      expect(store.view).toBe(next);
      expect(store.view?.summary).toBe(summary);
      expect(disabled).toBe(false);
    },
  );

  it("Enter sends what was typed with the follow-up mode; IME Enter does not", async () => {
    const view = externalView(
      summaryOf({ status: "running", items: [{ id: "a", kind: "you", text: "x" }] }),
    );
    const { stage, calls, schedule } = setup(view, {
      "pinkie.engines.say": () => view,
    });
    stage.paint();
    expect(document.querySelector<HTMLElement>(".pk-eng-stop")?.hidden).toBe(false);
    document.querySelector<HTMLButtonElement>(".pk-eng-mode")!.click();
    expect(document.querySelector(".pk-eng-mode")?.textContent).toBe("插话");
    const area = document.querySelector<HTMLTextAreaElement>(".pk-eng-input textarea")!;
    area.value = "顺便跑一下测试";
    const ime = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(ime, "keyCode", { value: 229 });
    area.dispatchEvent(ime);
    await flush();
    expect(calls.some(([method]) => method === "pinkie.engines.say")).toBe(false);

    area.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    await flush();
    const say = calls.find(([method]) => method === "pinkie.engines.say");
    expect(say?.[1]).toEqual({ sessionKey: SESSION, text: "顺便跑一下测试", mode: "steer" });
    expect(area.value).toBe("");
    expect(schedule).toHaveBeenCalledWith(400);
  });

  it("a failed send puts the text back and says so; no model asks for one", async () => {
    // No conversation yet: 新工作树 is only offered before the first sentence.
    const view = externalView(summaryOf(), { threadId: undefined });
    const { stage, store, calls, toast } = setup(view, {
      "pinkie.engines.say": () => Promise.reject(new Error("boom")),
    });
    stage.paint();
    const area = document.querySelector<HTMLTextAreaElement>(".pk-eng-input textarea")!;
    area.value = "开个新工作树做";
    document.querySelector<HTMLButtonElement>(".pk-eng-chip--tree")!.click();
    document.querySelector<HTMLButtonElement>(".pk-eng-send")!.click();
    await flush();
    expect(calls.find(([m]) => m === "pinkie.engines.say")?.[1]).toMatchObject({ worktree: true });
    expect(area.value).toBe("开个新工作树做");
    const error = document.querySelector<HTMLElement>(".pk-eng-send-error")!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe("发送失败，请稍后重试。");

    store.view = externalView(summaryOf(), { model: "", threadId: undefined });
    stage.paint();
    calls.length = 0;
    document.querySelector<HTMLButtonElement>(".pk-eng-send")!.click();
    await flush();
    expect(toast).toHaveBeenCalledWith("先在引擎按钮里选一个模型");
    expect(calls.some(([m]) => m === "pinkie.engines.say")).toBe(false);
  });

  it("approval and question cards answer through pinkie.engines.respond", async () => {
    const view = externalView(
      summaryOf({
        status: "waiting",
        items: [
          {
            id: "p",
            kind: "approval",
            open: true,
            requestId: "r1",
            requestKind: "command",
            prompt: "rm -rf build",
          },
          {
            id: "q",
            kind: "question",
            open: true,
            requestId: "r2",
            questions: [
              {
                id: "lang",
                header: "语言",
                question: "用哪个？",
                options: [
                  { label: "TS", value: "ts" },
                  { label: "JS", value: "js" },
                ],
              },
            ],
          },
        ],
      }),
    );
    const { stage, calls, schedule } = setup(view, {
      "pinkie.engines.respond": () => view.summary,
    });
    stage.paint();
    expect(document.querySelector(".pk-eng-card--ask .pk-eng-card__head")?.textContent).toBe(
      "等你点头跑命令",
    );
    const note = document.querySelector<HTMLInputElement>(
      '.pk-eng-row[data-id="p"] .pk-eng-card__note',
    )!;
    note.value = "别删";
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>('.pk-eng-row[data-id="p"] .pk-eng-btn'),
    ];
    expect(buttons.map((b) => b.textContent)).toEqual(["批准", "这次对话都批准", "不行"]);
    buttons[2].click();
    await flush();
    expect(calls.find(([m]) => m === "pinkie.engines.respond")?.[1]).toEqual({
      threadId: "t1",
      requestId: "r1",
      decision: "decline",
      feedback: "别删",
    });
    expect(schedule).toHaveBeenCalledWith(300);

    calls.length = 0;
    const opts = document.querySelectorAll<HTMLButtonElement>(
      '.pk-eng-row[data-id="q"] .pk-eng-q__opts .pk-eng-btn',
    );
    opts[1].click();
    expect(opts[1].getAttribute("aria-pressed")).toBe("true");
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.pk-eng-row[data-id="q"] .pk-eng-btn--primary',
      ),
    ]
      .at(-1)!
      .click();
    await flush();
    expect(calls.find(([m]) => m === "pinkie.engines.respond")?.[1]).toEqual({
      threadId: "t1",
      requestId: "r2",
      answers: { lang: "js" },
    });
  });

  it("refreshes 1s running, 2s waiting, 4s idle, 5s on Metre", () => {
    const view = externalView(summaryOf({ status: "running" }));
    const { stage, store } = setup(view);
    expect(stage.cadence()).toBe(1000);
    (store.view!.summary as StageSummary).status = "waiting";
    expect(stage.cadence()).toBe(2000);
    (store.view!.summary as StageSummary).status = "done";
    expect(stage.cadence()).toBe(4000);
    store.view = { pref: { engine: "metre" } };
    expect(stage.cadence()).toBe(5000);
  });

  it("··· opens pin / archive / new conversation through the shared menu placement", async () => {
    const view = externalView(
      summaryOf({ status: "done", items: [{ id: "a", kind: "you", text: "x" }] }),
    );
    const { stage, calls, toast } = setup(view);
    stage.paint();
    document.querySelector<HTMLButtonElement>(".pk-eng-chip--more")!.click();
    const names = [...document.querySelectorAll("body > .pk-eng-menu .pk-eng-menu__name")].map(
      (n) => n.textContent,
    );
    expect(names).toEqual(["置顶这段对话", "归档这段对话", "换一段新的对话"]);
    document.querySelector<HTMLButtonElement>("body > .pk-eng-menu .pk-eng-menu__item")!.click();
    await flush();
    expect(document.querySelector("body > .pk-eng-menu")).toBeNull();
    expect(calls.find(([m]) => m === "pinkie.engines.organize")?.[1]).toEqual({
      threadId: "t1",
      action: "pin",
    });
    expect(toast).toHaveBeenCalledWith("已置顶");
  });

  it("engine work sent by Metre links back to the Metre session", () => {
    const view = externalView(summaryOf(), { task: true, parentKey: "agent:metre:main" });
    const { stage, navigateSession } = setup(view);
    stage.paint();
    document.querySelector<HTMLButtonElement>(".pk-eng-from .pk-eng-btn")!.click();
    expect(navigateSession).toHaveBeenCalledWith("agent:metre:main");
  });
});

describe("metre-engine C.le. line", () => {
  it("animates per step while running, signs off when done, then gives the space back", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    const set = vi.fn();
    const dispose = vi.fn();
    const createSpace = vi.fn(async () => ({ set, dispose }));
    const timers: Array<[() => void, number]> = [];
    const line = createCleLine({
      doc: document,
      win: window,
      createSpace,
      setTimer: (fn, ms) => timers.push([fn, ms]),
      clearTimer: () => undefined,
    });
    document.body.innerHTML =
      '<div class="pk-eng-live" hidden><span class="cle-glyph"></span><span class="cle-status"><b></b><span class="cle-status__what"><em class="cle-status__cmd"></em></span><i></i></span></div>';
    const el = document.querySelector<HTMLElement>(".pk-eng-live")!;
    const running = summaryOf({
      status: "running",
      items: [{ id: "1", kind: "command", command: "npm test" }],
    });

    line.paint(el, summaryOf());
    expect(el.hidden).toBe(true);
    line.paint(el, running); // first paint starts loading the space
    await flush();
    line.paint(el, running);
    expect(el.hidden).toBe(false);
    expect(el.querySelector(".cle-glyph--live")).not.toBeNull();
    expect(set).toHaveBeenLastCalledWith("test");
    expect(el.querySelector(".cle-status b")?.textContent).toBe("正在运行项目测试");
    expect(el.querySelector(".cle-status em")?.textContent).toBe("");
    line.paint(
      el,
      summaryOf({
        status: "running",
        items: [{ id: "tool", kind: "tool", name: "custom", pinkieStatus: "核对签名信息" }],
      }),
    );
    expect(el.querySelector(".cle-status b")?.textContent).toBe("正在核对签名信息");

    line.paint(el, { ...running, status: "done" });
    expect(set).toHaveBeenLastCalledWith("done");
    expect(el.querySelector(".cle-status b")?.textContent).toBe("完成");
    expect(timers.at(-1)?.[1]).toBe(CLE_HOLD);
    timers.at(-1)![0]();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".cle-glyph--live")).toBeNull();
    expect(el.querySelector(".cle-glyph--static")).not.toBeNull();
  });
});

describe("metre-engine boot with the stage", () => {
  it("draws no stage and no sidebar labels while the legacy injection is on the page", async () => {
    const view = externalView(summaryOf({ items: [{ id: "a", kind: "you", text: "x" }] }));
    const gwRequest = vi.fn(async (method: string) => {
      if (method === "pinkie.engines.session") {
        return view;
      }
      if (method === "pinkie.engines.catalog") {
        return catalog;
      }
      if (method === "pinkie.engines.sessions") {
        return { sessions: { [SESSION]: { name: "Claude Code" } } };
      }
      return {};
    });
    (globalThis as unknown as Record<string, unknown>)[SIDEBAR_KEY] = { gwRequest };
    const tag = document.createElement("script");
    tag.setAttribute("src", "/laolao-metre-engine.js");
    document.head.append(tag);
    expect(document.querySelector(LEGACY_SCRIPT_SELECTOR)).toBe(tag);
    const boot = installMetreEngine(globalThis as never)!;
    try {
      await boot.refresh();
      expect(document.querySelector(".pk-eng-stage")).toBeNull();
      expect(gwRequest).not.toHaveBeenCalled();

      tag.remove();
      await boot.refresh();
      expect(document.querySelector(".chat-main > .pk-eng-stage")).not.toBeNull();
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.engines.session",
        { sessionKey: SESSION },
        15000,
      );
    } finally {
      boot.dispose();
    }
    expect(document.querySelector(".pk-eng-stage")).toBeNull();
  });

  it("leaves the injection's data-pk-engine alone when disposed while it is on the page", async () => {
    (globalThis as unknown as Record<string, unknown>)[SIDEBAR_KEY] = { gwRequest: vi.fn() };
    const tag = document.createElement("script");
    tag.setAttribute("src", "/laolao-metre-engine.js");
    document.head.append(tag);
    // the injection's own stage is up
    document.documentElement.setAttribute("data-pk-engine", "on");
    document.documentElement.dataset.pkEngineTitle = "登录页表单校验";
    const boot = installMetreEngine(globalThis as never)!;
    await boot.refresh();
    boot.dispose();
    expect(document.documentElement.getAttribute("data-pk-engine")).toBe("on");
    expect(document.documentElement.dataset.pkEngineTitle).toBe("登录页表单校验");
  });
});

it("keeps the engine chooser anchor and selected account across stage refreshes", async () => {
  const account = "Codex · " + "W".repeat(40);
  const model = "x".repeat(120);
  const engines = {
    enabled: true,
    engines: [
      { id: "codex-2", name: account, state: "ready", models: [{ slug: model, name: model }] },
    ],
  };
  const { stage, store, menu } = setup(externalView(summaryOf(), { engine: "codex-2", model }), {
    "pinkie.engines.catalog": engines,
    "pinkie.engines.players": { players: [] },
  });
  store.catalog = engines;
  store.catalogAt = Date.now();
  try {
    stage.paint();
    const anchor = stage.element!.querySelector<HTMLButtonElement>(
      ".pk-eng-controls__left > .pk-eng-chip",
    )!;
    anchor.focus();
    await menu.open(anchor);
    const checked = document.querySelector<HTMLElement>(".pk-eng-menu [aria-checked=true]")!;
    expect(checked.querySelector(".pk-eng-menu__name")?.textContent).toBe(account);
    checked.focus();
    stage.paint();
    menu.closeIfStale();
    expect(stage.element!.querySelector(".pk-eng-controls__left > .pk-eng-chip")).toBe(anchor);
    expect(document.querySelector(".pk-eng-menu [aria-checked=true]")).toBe(checked);
    expect(document.activeElement).toBe(checked);
    checked.click();
    await flush();
    expect(
      document.querySelector(".pk-eng-menu [aria-checked=true] .pk-eng-menu__name")?.textContent,
    ).toBe(model);
  } finally {
    menu.detach();
    stage.unmount();
  }
});
