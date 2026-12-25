import { afterEach, describe, expect, it, vi } from "vitest";
import { createCleStageController, formatToolArgText } from "./stage-controller.ts";
import { localizeToolDetailZh } from "./tool-detail-zh.ts";

describe("localizeToolDetailZh", () => {
  it("rewrites web_search 'for \"…\"' into plain Chinese text", () => {
    expect(localizeToolDetailZh('for "上海天气"')).toBe("上海天气");
    expect(localizeToolDetailZh('for "上海天气" (top 5)')).toBe("上海天气（前 5 条）");
    expect(localizeToolDetailZh('for "a", "b", "c"…')).toBe("a、b、c…");
  });

  it("rewrites read / fetch / write connectors (from / in / to / of)", () => {
    expect(localizeToolDetailZh("lines 10-19 from ~/a.ts")).toBe("~/a.ts 第 10–19 行");
    expect(localizeToolDetailZh("line 7-7 from ~/a.ts")).toBe("~/a.ts 第 7 行");
    expect(localizeToolDetailZh("from line 40 in ~/a.ts")).toBe("~/a.ts 第 40 行起");
    expect(localizeToolDetailZh("first 20 lines of ~/a.ts")).toBe("~/a.ts 前 20 行");
    expect(localizeToolDetailZh("from ~/a.ts")).toBe("~/a.ts");
    expect(localizeToolDetailZh("from https://x.dev (mode text, max 5000 chars)")).toBe(
      "https://x.dev（模式 text，最多 5000 字）",
    );
    expect(localizeToolDetailZh("to ~/b.md (120 chars)")).toBe("~/b.md（120 字）");
    expect(localizeToolDetailZh("in ~/b.md")).toBe("~/b.md");
    expect(localizeToolDetailZh("with foo, bar")).toBe("foo, bar");
  });

  it("rewrites exec summaries that join with in / on", () => {
    expect(localizeToolDetailZh('search "TODO" in src')).toBe('在 src 里搜 "TODO"');
    expect(localizeToolDetailZh('find files named "*.ts" in ui')).toBe(
      '在 ui 里找名为 "*.ts" 的文件',
    );
    expect(localizeToolDetailZh("list files in docs")).toBe("列出 docs 里的文件");
    expect(localizeToolDetailZh("run sed on a.txt")).toBe("对 a.txt 运行 sed");
    expect(localizeToolDetailZh("run git command in ~/repo")).toBe("在 ~/repo 里运行 git 命令");
    expect(localizeToolDetailZh("print lines 3-9 from a.txt")).toBe("a.txt 第 3–9 行");
    expect(localizeToolDetailZh("print line 3 from a.txt")).toBe("a.txt 第 3 行");
    expect(localizeToolDetailZh("list files in docs (in ~/repo)")).toBe(
      "列出 docs 里的文件（在 ~/repo）",
    );
  });

  it("leaves anything it does not recognise untouched", () => {
    expect(localizeToolDetailZh("pnpm test --filter ui")).toBe("pnpm test --filter ui");
    expect(localizeToolDetailZh("~/notes/for later.md")).toBe("~/notes/for later.md");
    expect(localizeToolDetailZh("上海天气")).toBe("上海天气");
    expect(localizeToolDetailZh("  ")).toBe("");
    expect(localizeToolDetailZh("output")).toBe("");
  });

  it("is applied to the gateway meta fallback in formatToolArgText", () => {
    expect(formatToolArgText("web_search", {}, 'for "上海天气" (top 3)')).toEqual({
      text: "上海天气（前 3 条）",
      mono: false,
    });
    expect(formatToolArgText("web_search", { query: "上海天气" }, 'for "x"').text).toBe("上海天气");
  });
});

function mountSearchCard(names: string): void {
  document.body.innerHTML = `
    <div class="chat-thread-inner">
      <div class="chat-group user"></div>
      <div class="chat-group chat-group--process">
        <details class="pinkie-process">
          <summary class="pinkie-process__summary">
            <span class="pinkie-process__title">思考过程</span>
            <span class="pinkie-process__meta"></span>
          </summary>
          <div class="pinkie-process__rows">
            <div class="chat-group tool" data-message-id="tool:toolResult:call-s">
              <div class="chat-tool-msg-summary" data-tool-kind="search">
                <span class="chat-tool-msg-summary__label">网页搜索</span>
                <span class="chat-tool-msg-summary__names">${names}</span>
              </div>
            </div>
          </div>
        </details>
      </div>
    </div>`;
}

function startController() {
  const memory = new Map<string, string>();
  const controller = createCleStageController({
    storage: {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memory.set(k, v);
      },
    },
    reducedMotion: true,
    webglSupported: () => false,
    pendingImagePollMs: 0,
    getSessionKey: () => "sess-1",
  });
  controller.start();
  return controller;
}

function gateway(stream: string, data: Record<string, unknown>): void {
  window.dispatchEvent(
    new CustomEvent("pinkie:gateway-event", {
      detail: { event: "agent", payload: { sessionKey: "sess-1", stream, data } },
    }),
  );
}

describe("stage controller run head (history row without stored args)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows 「搜了 1 次网页：…」 instead of the English 'for \"…\"' detail", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <div class="chat-thread-inner">
        <div class="chat-group user"></div>
        <div class="chat-group chat-group--process">
          <details class="pinkie-process">
            <summary class="pinkie-process__summary">
              <span class="pinkie-process__title">思考过程</span>
              <span class="pinkie-process__meta"></span>
            </summary>
            <div class="pinkie-process__rows">
              <div class="chat-group tool" data-message-id="tool:toolResult:call-s">
                <div class="chat-tool-msg-summary" data-tool-kind="search">
                  <span class="chat-tool-msg-summary__label">网页搜索</span>
                  <span class="chat-tool-msg-summary__names">for "上海天气"</span>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>`;
    const memory = new Map<string, string>();
    const controller = createCleStageController({
      storage: {
        getItem: (k: string) => memory.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memory.set(k, v);
        },
      },
      reducedMotion: true,
      webglSupported: () => false,
      pendingImagePollMs: 0,
      getSessionKey: () => "sess-1",
    });
    controller.start();
    vi.advanceTimersByTime(300);

    const btn = document.querySelector(".cle-run");
    expect(btn).not.toBeNull();
    expect(btn?.querySelector("b")?.textContent).toBe("搜了 1 次网页：");
    expect(btn?.querySelector("span")?.textContent).toBe("上海天气");
    expect(btn?.textContent).not.toMatch(/\bfor\b/);
    controller.dispose();
  });

  it.each([
    ["read", "fixture.ts", "读了 1 个文件"],
    ["exec", "synthetic command", "运行了 1 个命令"],
  ])("keeps the original %s run headline separate from its detail", (kind, detail, label) => {
    vi.useFakeTimers();
    mountSearchCard(detail);
    document.querySelector(".chat-tool-msg-summary")?.setAttribute("data-tool-kind", kind);
    const controller = startController();
    try {
      vi.advanceTimersByTime(300);
      const btn = document.querySelector(".cle-run");
      expect(btn?.querySelector("b")?.textContent).toBe(label);
      expect(btn?.querySelector("span")?.textContent).toBe(detail);
    } finally {
      controller.dispose();
    }
  });

  it("drops the 'output' placeholder and the colon when there is no detail", () => {
    vi.useFakeTimers();
    mountSearchCard("output");
    const controller = startController();
    vi.advanceTimersByTime(300);
    const btn = document.querySelector(".cle-run");
    expect(btn?.querySelector("b")?.textContent).toBe("搜了 1 次网页");
    expect(btn?.querySelector("span")?.textContent).toBe("");
    expect(btn?.textContent).not.toMatch(/output/);
    controller.dispose();
  });

  it("localizes the meta that fills in a live tool step started without args", () => {
    vi.useFakeTimers();
    mountSearchCard("output");
    const controller = startController();
    gateway("lifecycle", { phase: "start" });
    gateway("tool", { phase: "start", toolCallId: "call-s", name: "web_search", args: {} });
    gateway("item", { kind: "tool", phase: "start", toolCallId: "call-s", meta: 'for "上海天气"' });
    vi.advanceTimersByTime(300);
    expect(controller.args["call-s"]?.t).toBe("上海天气");
    const btn = document.querySelector(".cle-run");
    expect(btn?.querySelector("b")?.textContent).toBe("搜了 1 次网页：");
    expect(btn?.querySelector("span")?.textContent).toBe("上海天气");
    controller.dispose();
  });
});
