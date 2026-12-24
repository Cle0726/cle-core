// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createMetreBoard } from "../metre-board/metre-board.ts";
import {
  FILTERS,
  MARK,
  ROW,
  LINK,
  LAYERS,
  EDITOR,
  DOUBLE_ESC_MS,
  EMPTY_TEXT,
  ACTIONS,
  createMetreWorkspace,
  type MetreWorkspaceDeps,
} from "./metre-workspace.ts";

interface KeyInit {
  key?: string;
  code?: string;
  target?: EventTarget;
  timeStamp?: number;
  keyCode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
}

function keyEvent(init: KeyInit): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: init.key ?? "",
    code: init.code ?? "",
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    altKey: init.altKey ?? false,
    shiftKey: init.shiftKey ?? false,
    isComposing: init.isComposing ?? false,
  });
  if (init.target) {
    Object.defineProperty(ev, "target", { value: init.target });
  }
  if (init.timeStamp !== undefined) {
    Object.defineProperty(ev, "timeStamp", { value: init.timeStamp });
  }
  if (init.keyCode !== undefined) {
    Object.defineProperty(ev, "keyCode", { value: init.keyCode });
  }
  if (init.defaultPrevented) {
    ev.preventDefault();
  }
  return ev;
}

function show(node: Element): Element {
  Object.defineProperty(node, "getClientRects", {
    value: () => ({ length: 1 }),
    configurable: true,
  });
  Object.defineProperty(node, "checkVisibility", { value: () => true, configurable: true });
  return node;
}

function makeStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) {
    data.set("pinkie.metre.palette.recent.v1", initial);
  }
  return {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      data.set(key, value);
    }),
    raw: data,
  };
}

const TEMPLATE = `
  <aside class="sidebar">
    <div class="laolao-session-controls"></div>
    <div id="laolao-session-manager">
      <div class="session-row-host" id="row1"><a class="sidebar-recent-session__link"></a><span class="pinkie-session-status--running"></span></div>
      <div class="session-row-host" id="row2"><a class="sidebar-recent-session__link"></a><span class="pinkie-session-status--waiting"></span><span class="pinkie-session-unread"></span></div>
      <div class="session-row-host" id="row3"><a class="sidebar-recent-session__link"></a><span class="pinkie-session-status--error"></span></div>
      <div class="session-row-host pinkie-session-part" id="part"><a class="sidebar-recent-session__link"></a><span class="pinkie-session-status--running"></span></div>
      <div class="session-row-host" id="nolink"><span class="pinkie-session-status--running"></span></div>
    </div>
  </aside>
  <div class="agent-chat__input"><textarea></textarea><button class="chat-send-btn--stop"></button></div>
  <button class="pk-metre-nav--board"></button>
  <button class="pk-wb-reopen"></button>
  <button class="sidebar-new-session"></button>
  <details class="chat-controls__model"><summary>m</summary></details>
  <button aria-label="分屏工作区：在右侧打开另一个模式"></button>
`;

interface Harness {
  ws: ReturnType<typeof createMetreWorkspace>;
  clicked: HTMLElement[];
  storage: ReturnType<typeof makeStorage>;
  cancelPoll: ReturnType<typeof vi.fn>;
  poll: ReturnType<typeof vi.fn>;
  timers: Map<number, () => void>;
  cleared: number[];
  schedule: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
}

function setup(overrides: Partial<MetreWorkspaceDeps> = {}): Harness {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML = TEMPLATE;
  for (const row of Array.from(document.querySelectorAll(".session-row-host"))) {
    show(row);
  }
  const clicked: HTMLElement[] = [];
  const storage = makeStorage();
  const cancelPoll = vi.fn();
  const poll = vi.fn(() => cancelPoll);
  const timers = new Map<number, () => void>();
  const cleared: number[] = [];
  let nextId = 1;
  const schedule = vi.fn((handler: () => void) => {
    const id = nextId++;
    timers.set(id, handler);
    return id as unknown as ReturnType<typeof setTimeout>;
  });
  const cancel = vi.fn((handle: ReturnType<typeof setTimeout>) => {
    const id = handle as unknown as number;
    cleared.push(id);
    timers.delete(id);
  });
  const ws = createMetreWorkspace({
    doc: document,
    win: window,
    isMac: false,
    clickAction: (node) => clicked.push(node),
    storage,
    poll,
    setTimeout: schedule,
    clearTimeout: cancel,
    ...overrides,
  });
  return { ws, clicked, storage, cancelPoll, poll, timers, cleared, schedule, cancel };
}

beforeEach(() => {
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pk-mw-filter");
  document.body.innerHTML = "";
});

afterEach(() => {
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pk-mw-filter");
});

describe("常量", () => {
  it("FILTERS 文案与顺序逐字保留", () => {
    expect(FILTERS.map((f) => f.id)).toEqual(["", "running", "waiting", "unread", "error"]);
    expect(FILTERS.map((f) => f.label)).toEqual([
      "全部会话",
      "在跑",
      "等你回复",
      "未读",
      "上一轮出错",
    ]);
  });

  it("MARK 映射四个状态记号", () => {
    expect(MARK).toEqual({
      running: ".pinkie-session-status--running",
      waiting: ".pinkie-session-status--waiting",
      error: ".pinkie-session-status--error",
      unread: ".pinkie-session-unread",
    });
  });

  it("EMPTY_TEXT 文案逐字保留", () => {
    expect(EMPTY_TEXT).toEqual({
      running: "暂无在跑",
      waiting: "暂无等你回复",
      unread: "暂无未读",
      error: "暂无出错",
    });
  });

  it("ACTIONS 的 id、label 与图标逐字保留", () => {
    expect(ACTIONS.map((a) => a.id)).toEqual([
      "new-session",
      "model",
      "board",
      "workbench",
      "split",
      "export",
      "filter",
      "btw",
      "goal",
    ]);
    expect(ACTIONS.map((a) => a.label)).toEqual([
      "新会话",
      "换模型",
      "打开总谱",
      "打开工作台（文件、终端）",
      "分屏：在右侧打开另一个模式",
      "导出这段会话…",
      "会话筛选",
      "旁问一句（/btw，不进主线）",
      "设一个目标（/goal）",
    ]);
    expect(ACTIONS.map((a) => a.icon)).toEqual([
      "plus",
      "brain",
      "barChart",
      "folder",
      "panelRightOpen",
      "download",
      "search",
      "messageSquare",
      "target",
    ]);
  });

  it("ROW / LINK / LAYERS / EDITOR / DOUBLE_ESC_MS 常量原样导出", () => {
    expect(ROW).toBe("#laolao-session-manager .session-row-host");
    expect(LINK).toBe("a.sidebar-recent-session__link");
    expect(LAYERS).toContain(".pk-mw-filter-menu");
    expect(LAYERS).toContain('[aria-modal="true"]');
    expect(EDITOR).toContain(".monaco-editor");
    expect(EDITOR).toContain("[data-workbench-editor]");
    expect(DOUBLE_ESC_MS).toBe(500);
  });
});

describe("counts 与 setFilter", () => {
  it("counts 只统计带链接且非分段行", () => {
    const { ws } = setup();
    expect(ws.counts()).toEqual({ "": 3, running: 1, waiting: 1, error: 1, unread: 1 });
  });

  it("counts and navigates native managed sessions without the legacy host or speculative attention mapping", () => {
    const { ws, clicked } = setup();
    const host = document.querySelector<HTMLElement>("#laolao-session-manager")!;
    host.removeAttribute("id");
    host.className = "laolao-session-manager";
    host.setAttribute("data-k6-sidebar-native", "");
    host.innerHTML = `
      <div id="native-running" class="session-row-host session-row-host--running"><a class="sidebar-recent-session__link"></a></div>
      <div id="native-waiting" class="session-row-host" data-pinkie-session-status="waiting"><a class="sidebar-recent-session__link"></a></div>
      <div id="native-error" class="session-row-host" data-pinkie-session-status="error"><a class="sidebar-recent-session__link"></a></div>
      <div id="native-unread" class="session-row-host"><a class="sidebar-recent-session__link"></a><span class="session-unread-dot"></span></div>
      <div id="native-attention" class="session-row-host" data-pinkie-run="attention"><a class="sidebar-recent-session__link"></a></div>
      <div class="session-row-host pinkie-session-part session-row-host--running"><a class="sidebar-recent-session__link"></a></div>
    `;
    for (const row of Array.from(host.querySelectorAll(".session-row-host"))) {
      show(row);
    }
    expect(ws.counts()).toEqual({ "": 5, running: 1, waiting: 1, error: 1, unread: 1 });
    ws.setFilter("waiting");
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true }))).toBe("jump");
    expect(clicked[0].closest(".session-row-host")?.id).toBe("native-waiting");
    expect(host.querySelector(".pk-mw-filter-empty__text")?.textContent).toBe("暂无等你回复");
    ws.setFilter("unread");
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true }))).toBe("jump");
    expect(clicked[1].closest(".session-row-host")?.id).toBe("native-unread");
  });

  it("setFilter 在 Metre 下写入根元素属性并返回筛选 id", () => {
    const { ws } = setup();
    expect(ws.setFilter("running")).toBe("running");
    expect(ws.filter).toBe("running");
    expect(document.documentElement.getAttribute("data-pk-mw-filter")).toBe("running");
  });

  it("setFilter 传未知 id 时回落到全部会话并移除属性", () => {
    const { ws } = setup();
    ws.setFilter("running");
    expect(ws.setFilter("bogus")).toBe("");
    expect(document.documentElement.hasAttribute("data-pk-mw-filter")).toBe(false);
  });

  it("非 Metre 模式强制清空筛选", () => {
    const { ws } = setup();
    ws.setFilter("waiting");
    document.documentElement.setAttribute("data-laolao-mode", "other");
    expect(ws.setFilter("error")).toBe("");
    expect(ws.filter).toBe("");
    expect(document.documentElement.hasAttribute("data-pk-mw-filter")).toBe(false);
  });
});

describe("ensure 与空态", () => {
  it("ensure 在 Metre 下补出筛选按钮并设置无障碍属性", () => {
    const { ws } = setup();
    ws.ensure();
    const btn = document.querySelector<HTMLElement>("aside.sidebar .pk-metre-nav--filter");
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute("aria-haspopup")).toBe("menu");
    expect(btn?.getAttribute("aria-expanded")).toBe("false");
    expect(btn?.textContent).toBe("筛选");
  });

  it("ensure 幂等，不会重复插入筛选按钮", () => {
    const { ws } = setup();
    ws.ensure();
    ws.ensure();
    expect(document.querySelectorAll(".pk-metre-nav--filter").length).toBe(1);
  });

  it("筛选后按钮文案与 aria 更新", () => {
    const { ws } = setup();
    ws.ensure();
    ws.setFilter("waiting");
    const btn = document.querySelector<HTMLElement>("aside.sidebar .pk-metre-nav--filter");
    expect(btn?.textContent).toBe("筛选 · 等你回复");
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    expect(btn?.getAttribute("aria-label")).toBe("会话筛选：只看等你回复，点开换一种");
  });

  it("ensureEmpty 常驻一个空态盒并写入当前筛选文案", () => {
    const { ws } = setup();
    ws.ensure();
    ws.setFilter("unread");
    const box = document.querySelector(".pk-mw-filter-empty");
    expect(box?.getAttribute("role")).toBe("status");
    expect(box?.querySelector(".pk-mw-filter-empty__text")?.textContent).toBe("暂无未读");
  });

  it("空态里的「显示全部」点击后复位筛选并把焦点还给按钮", () => {
    const { ws } = setup();
    ws.ensure();
    ws.setFilter("error");
    const all = document.querySelector<HTMLButtonElement>(".pk-mw-filter-empty__all");
    expect(all?.textContent).toBe("显示全部");
    all?.click();
    expect(ws.filter).toBe("");
    expect(document.documentElement.hasAttribute("data-pk-mw-filter")).toBe(false);
    expect(document.activeElement).toBe(document.querySelector(".pk-metre-nav--filter"));
  });

  it("非 Metre 时 ensure 清空筛选并关闭菜单", () => {
    const { ws } = setup();
    ws.ensure();
    ws.setFilter("running");
    document.documentElement.setAttribute("data-laolao-mode", "other");
    ws.ensure();
    expect(ws.filter).toBe("");
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
  });
});

describe("筛选菜单", () => {
  it("点击筛选按钮打开菜单并渲染全部选项与计数", () => {
    const { ws } = setup();
    ws.ensure();
    const btn = document.querySelector<HTMLElement>(".pk-metre-nav--filter")!;
    btn.click();
    const panel = document.querySelector(".pk-mw-filter-menu");
    expect(panel?.getAttribute("role")).toBe("menu");
    expect(panel?.getAttribute("aria-label")).toBe("会话筛选");
    const items = panel!.querySelectorAll(".pk-mw-filter-menu__item");
    expect(items.length).toBe(FILTERS.length);
    expect(panel!.querySelector(".pk-mw-filter-menu__label")?.textContent).toBe("全部会话");
    expect(panel!.querySelector(".pk-mw-filter-menu__count")?.textContent).toBe("3");
    expect(btn.getAttribute("aria-expanded")).toBe("true");
  });

  it("再次点击筛选按钮关闭菜单", () => {
    const { ws } = setup();
    ws.ensure();
    const btn = document.querySelector<HTMLElement>(".pk-metre-nav--filter")!;
    btn.click();
    btn.click();
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
    expect(btn.getAttribute("aria-expanded")).toBe("false");
  });

  it("菜单挂进侧栏而不是 body", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    expect(document.querySelector("aside.sidebar .pk-mw-filter-menu")).not.toBeNull();
  });

  it("点菜单项应用筛选并关闭菜单、归还焦点", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    const target = document.querySelector<HTMLElement>(
      '.pk-mw-filter-menu__item[data-filter="waiting"]',
    )!;
    target.click();
    expect(ws.filter).toBe("waiting");
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".pk-metre-nav--filter"));
  });

  it("点击外部关闭菜单", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
  });

  it("点击菜单内部不会关闭菜单", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    const panel = document.querySelector<HTMLElement>(".pk-mw-filter-menu")!;
    panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(document.querySelector(".pk-mw-filter-menu")).not.toBeNull();
  });

  it("方向键在菜单项之间循环导航", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    const panel = document.querySelector<HTMLElement>(".pk-mw-filter-menu")!;
    const items = panel.querySelectorAll<HTMLElement>(".pk-mw-filter-menu__item");
    items[0].focus();
    panel.dispatchEvent(keyEvent({ key: "ArrowDown" }));
    expect(document.activeElement).toBe(items[1]);
    panel.dispatchEvent(keyEvent({ key: "ArrowUp" }));
    expect(document.activeElement).toBe(items[0]);
    panel.dispatchEvent(keyEvent({ key: "ArrowUp" }));
    expect(document.activeElement).toBe(items[items.length - 1]);
  });

  it("menuEscape 只关菜单且阻止事件继续传播", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    const ev = keyEvent({ key: "Escape" });
    const stop = vi.spyOn(ev, "stopPropagation");
    expect(ws.menuEscape(ev)).toBe(true);
    expect(stop).toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(true);
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".pk-metre-nav--filter"));
  });

  it("菜单未打开时 menuEscape 不处理", () => {
    const { ws } = setup();
    expect(ws.menuEscape(keyEvent({ key: "Escape" }))).toBe(false);
  });

  it("输入法组合中的 Esc 不触发菜单关闭", () => {
    const { ws } = setup();
    ws.ensure();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    expect(ws.menuEscape(keyEvent({ key: "Escape", isComposing: true }))).toBe(false);
    expect(document.querySelector(".pk-mw-filter-menu")).not.toBeNull();
  });
});

describe("handleKey 快捷键", () => {
  it("非 Metre 模式忽略按键", () => {
    const { ws } = setup();
    document.documentElement.setAttribute("data-laolao-mode", "other");
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true }))).toBe(false);
  });

  it("编辑器内忽略快捷键", () => {
    const { ws, clicked } = setup();
    const editor = document.createElement("div");
    editor.className = "monaco-editor";
    const inner = document.createElement("span");
    editor.append(inner);
    document.body.append(editor);
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true, target: inner }))).toBe(
      false,
    );
    expect(clicked).toHaveLength(0);
  });

  it("Ctrl+数字 打开对应会话行", () => {
    const { ws, clicked } = setup();
    expect(ws.handleKey(keyEvent({ key: "2", code: "Digit2", ctrlKey: true }))).toBe("jump");
    expect(clicked).toHaveLength(1);
    expect(clicked[0].getAttribute("href")).toBeNull();
    expect(clicked[0].closest(".session-row-host")?.id).toBe("row2");
  });

  it("Ctrl+数字 越界时不动作", () => {
    const { ws, clicked } = setup();
    expect(ws.handleKey(keyEvent({ key: "9", code: "Digit9", ctrlKey: true }))).toBe(false);
    expect(clicked).toHaveLength(0);
  });

  it("mac 下用 Meta 作为修饰键", () => {
    const { ws, clicked } = setup({ isMac: true });
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", metaKey: true }))).toBe("jump");
    expect(clicked).toHaveLength(1);
  });

  it("mac 下 Ctrl+数字 不触发", () => {
    const { ws } = setup({ isMac: true });
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true }))).toBe(false);
  });

  it("Ctrl+Tab 切到下一个会话，Ctrl+Shift+Tab 切上一个", () => {
    const { ws, clicked } = setup();
    expect(ws.handleKey(keyEvent({ key: "Tab", ctrlKey: true }))).toBe("jump");
    expect(clicked[0].closest(".session-row-host")?.id).toBe("row1");
    expect(ws.handleKey(keyEvent({ key: "Tab", ctrlKey: true, shiftKey: true }))).toBe("jump");
    expect(clicked[1].closest(".session-row-host")?.id).toBe("row3");
  });

  it("筛选后快捷键只跳可见且匹配的行", () => {
    const { ws, clicked } = setup();
    ws.setFilter("waiting");
    expect(ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true }))).toBe("jump");
    expect(clicked[0].closest(".session-row-host")?.id).toBe("row2");
  });

  it("输入法组合或已阻止的事件被忽略", () => {
    const { ws } = setup();
    expect(
      ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true, isComposing: true })),
    ).toBe(false);
    expect(
      ws.handleKey(keyEvent({ key: "1", code: "Digit1", ctrlKey: true, defaultPrevented: true })),
    ).toBe(false);
  });
});

describe("handleKey 的 Esc", () => {
  function textarea(): HTMLTextAreaElement {
    return document.querySelector(".agent-chat__input textarea")!;
  }

  it("弹层打开时 Esc 避让", () => {
    const { ws } = setup();
    const layer = document.createElement("div");
    layer.setAttribute("role", "dialog");
    show(layer);
    document.body.append(layer);
    textarea().value = "hi";
    expect(ws.handleKey(keyEvent({ key: "Escape", target: textarea() }))).toBe(false);
  });

  it("会话在跑时 Esc 点击原生停止键", () => {
    const { ws, clicked } = setup();
    const stop = document.querySelector<HTMLElement>(".chat-send-btn--stop")!;
    show(stop);
    expect(ws.handleKey(keyEvent({ key: "Escape" }))).toBe("stop");
    expect(clicked[0]).toBe(stop);
  });

  it("停止键 disabled 时不处理", () => {
    const { ws } = setup();
    const stop = document.querySelector<HTMLButtonElement>(".chat-send-btn--stop")!;
    stop.disabled = true;
    show(stop);
    expect(ws.handleKey(keyEvent({ key: "Escape" }))).toBe(false);
  });

  it("输入框里 0.5 秒内双击 Esc 清空", () => {
    const { ws } = setup();
    const box = textarea();
    box.value = "草稿";
    expect(ws.handleKey(keyEvent({ key: "Escape", target: box, timeStamp: 1000 }))).toBe(false);
    expect(box.value).toBe("草稿");
    expect(ws.handleKey(keyEvent({ key: "Escape", target: box, timeStamp: 1400 }))).toBe("clear");
    expect(box.value).toBe("");
  });

  it("两次 Esc 超过窗口时间不清空", () => {
    const { ws } = setup();
    const box = textarea();
    box.value = "草稿";
    ws.handleKey(keyEvent({ key: "Escape", target: box, timeStamp: 1000 }));
    expect(
      ws.handleKey(keyEvent({ key: "Escape", target: box, timeStamp: 1000 + DOUBLE_ESC_MS + 1 })),
    ).toBe(false);
    expect(box.value).toBe("草稿");
  });

  it("空输入框或焦点不在输入框时不处理", () => {
    const { ws } = setup();
    expect(ws.handleKey(keyEvent({ key: "Escape", target: textarea() }))).toBe(false);
    textarea().value = "x";
    expect(ws.handleKey(keyEvent({ key: "Escape", target: document.body }))).toBe(false);
  });

  it("带修饰键的 Esc 不走清空逻辑", () => {
    const { ws } = setup();
    textarea().value = "x";
    expect(ws.handleKey(keyEvent({ key: "Escape", target: textarea(), shiftKey: true }))).toBe(
      false,
    );
  });
});

describe("命令面板动作", () => {
  it("paletteItems 在非 Metre 下为空", () => {
    const { ws } = setup();
    document.documentElement.setAttribute("data-laolao-mode", "other");
    expect(ws.paletteItems("")).toEqual([]);
  });

  it("paletteItems 只列出此刻可用的动作", () => {
    const { ws } = setup();
    const ids = ws.paletteItems("").map((item) => item.id);
    expect(ids).toContain("pinkie-mw-new-session");
    expect(ids).not.toContain("pinkie-mw-export");
    expect(ids).not.toContain("pinkie-mw-filter");
  });

  it("paletteItems 带出导航动作与描述", () => {
    const { ws } = setup();
    const item = ws.paletteItems("").find((i) => i.id === "pinkie-mw-board");
    expect(item).toEqual({
      id: "pinkie-mw-board",
      label: "打开总谱",
      icon: "barChart",
      category: "navigation",
      action: "nav:pinkie-mw:board",
      description: "Metre",
    });
  });

  it("paletteItems 按关键词过滤", () => {
    const { ws } = setup();
    const items = ws.paletteItems("总谱");
    expect(items.map((i) => i.id)).toEqual(["pinkie-mw-board"]);
    expect(ws.paletteItems("不存在")).toEqual([]);
  });

  it("用过的动作标「最近用过」并排在前面", () => {
    const { ws } = setup();
    ws.runAction("split");
    const items = ws.paletteItems("");
    expect(items[0].id).toBe("pinkie-mw-split");
    expect(items[0].description).toBe("最近用过");
  });

  it("runAction 点击页面上已有的按键", () => {
    const { ws, clicked } = setup();
    expect(ws.runAction("board")).toBe(true);
    expect(clicked[0].className).toContain("pk-metre-nav--board");
  });

  it.each([
    [820, "overlay"],
    [1440, "dock"],
  ] as const)("命令面板重复打开总谱不反向关闭，侧栏仍可切换（%i）", (width, mode) => {
    const palette = { onNavigate: vi.fn() };
    const clickAction = vi.fn((node: HTMLElement) => node.click());
    const { ws } = setup({ getPalette: () => palette, clickAction });
    document.querySelector(".pk-metre-nav--board")!.remove();
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("localStorage", makeStorage());
    vi.useFakeTimers();
    const board = createMetreBoard({ doc: document, win: window });
    const root = document.documentElement;
    try {
      board.start();
      ws.ensurePalette();
      const entry = document.querySelector<HTMLButtonElement>(".pk-metre-nav--board")!;
      const open = () => palette.onNavigate("pinkie-mw:board");
      open();
      expect(root.getAttribute("data-metre-board")).toBe(mode);
      open();
      expect(board.api.isOpen).toBe(true);
      expect(ws.runAction("board")).toBe(true);
      expect(clickAction).toHaveBeenCalledTimes(1);

      entry.click();
      expect(board.api.isOpen).toBe(false);
      open();
      vi.advanceTimersByTime(350);
      expect(board.api.isOpen).toBe(true);
      entry.click();
      vi.advanceTimersByTime(350);
      expect(root.hasAttribute("data-metre-board")).toBe(false);
      open();
      expect(board.api.isOpen).toBe(true);
      entry.disabled = true;
      expect(ws.runAction("board")).toBe(false);
      entry.remove();
      expect(ws.runAction("board")).toBe(false);
    } finally {
      board.dispose();
      ws.destroy();
      root.removeAttribute("data-metre-board");
      root.style.removeProperty("--metre-board-w");
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("runAction 对不可用或不存在的动作返回 false", () => {
    const { ws } = setup();
    expect(ws.runAction("export")).toBe(false);
    expect(ws.runAction("nope")).toBe(false);
  });

  it("runAction 在非 Metre 下不执行", () => {
    const { ws, clicked } = setup();
    document.documentElement.setAttribute("data-laolao-mode", "other");
    expect(ws.runAction("board")).toBe(false);
    expect(clicked).toHaveLength(0);
  });

  it("旁问与目标动作把斜杠命令放进输入框", () => {
    const { ws } = setup();
    expect(ws.runAction("btw")).toBe(true);
    expect(document.querySelector<HTMLTextAreaElement>(".agent-chat__input textarea")?.value).toBe(
      "/btw ",
    );
    expect(ws.runAction("goal")).toBe(true);
    expect(document.querySelector<HTMLTextAreaElement>(".agent-chat__input textarea")?.value).toBe(
      "/goal ",
    );
  });

  it("导出动作依赖注入的会话工具", () => {
    const openExport = vi.fn();
    const { ws } = setup({ getSessionTools: () => ({ openExport }) });
    expect(ws.runAction("export")).toBe(true);
    expect(openExport).toHaveBeenCalled();
  });

  it("runAction 把用过的动作记进存储，最多五个", () => {
    const { ws, storage } = setup();
    ws.runAction("board");
    ws.runAction("workbench");
    expect(JSON.parse(storage.raw.get("pinkie.metre.palette.recent.v1")!)).toEqual([
      "workbench",
      "board",
    ]);
  });
});

describe("ensurePalette", () => {
  it("包装 searchSessions 把本模块动作排在最前", async () => {
    const palette: Record<string, unknown> = {
      open: true,
      sessionItems: [{ action: "nav:elsewhere" }, { action: "nav:pinkie-mw:board" }],
      searchSessions: vi.fn(async () => "done"),
    };
    const { ws } = setup({ getPalette: () => palette as never });
    ws.ensurePalette();
    const wrapped = palette.searchSessions as (q: string) => Promise<unknown>;
    expect(await wrapped.call(palette, "")).toBe("done");
    const items = palette.sessionItems as Array<{ action?: string }>;
    expect(items[0].action).toContain("nav:pinkie-mw:");
    expect(items.filter((i) => i.action === "nav:pinkie-mw:board")).toHaveLength(1);
    expect(items.some((i) => i.action === "nav:elsewhere")).toBe(true);
    expect(palette.activeIndex).toBe(0);
  });

  it("包装 onNavigate 把本模块动作路由到 runAction", () => {
    const navigate = vi.fn();
    const palette: Record<string, unknown> = { onNavigate: navigate };
    const { ws, clicked } = setup({ getPalette: () => palette as never });
    ws.ensurePalette();
    (palette.onNavigate as (r: string) => void)("pinkie-mw:board");
    expect(clicked[0].className).toContain("pk-metre-nav--board");
    (palette.onNavigate as (r: string) => void)("nav:elsewhere");
    expect(navigate).toHaveBeenCalledWith("nav:elsewhere");
  });

  it("重复调用不会重复包装", () => {
    const search = vi.fn(async () => undefined);
    const palette: Record<string, unknown> = { searchSessions: search };
    const { ws } = setup({ getPalette: () => palette as never });
    ws.ensurePalette();
    const first = palette.searchSessions;
    ws.ensurePalette();
    expect(palette.searchSessions).toBe(first);
  });

  it("没有面板或没有可包装方法时安全返回", () => {
    const { ws } = setup({ getPalette: () => null });
    expect(() => ws.ensurePalette()).not.toThrow();
  });
});

describe("attach / detach / destroy", () => {
  it("attach 注册监听、启动轮询并立即刷新", () => {
    const { ws, poll } = setup();
    const addWin = vi.spyOn(window, "addEventListener");
    const addDoc = vi.spyOn(document, "addEventListener");
    ws.attach();
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 1500);
    expect(addWin).toHaveBeenCalledWith("keydown", expect.any(Function), true);
    expect(addWin).toHaveBeenCalledWith("laolao:sessions-changed", expect.any(Function));
    expect(addDoc).toHaveBeenCalledWith("keydown", expect.any(Function), false);
    expect(document.querySelector(".pk-metre-nav--filter")).not.toBeNull();
    addWin.mockRestore();
    addDoc.mockRestore();
  });

  it("attach 后 Esc 通过 window 捕获阶段关闭菜单", () => {
    const { ws } = setup();
    ws.attach();
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    expect(document.querySelector(".pk-mw-filter-menu")).not.toBeNull();
    window.dispatchEvent(keyEvent({ key: "Escape" }));
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
  });

  it("会话变化事件排队一次刷新", () => {
    const { ws, schedule, timers } = setup();
    ws.attach();
    const before = document.querySelectorAll(".pk-metre-nav--filter").length;
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    expect(schedule).toHaveBeenCalled();
    expect(timers.size).toBe(1);
    const [handler] = [...timers.values()];
    handler();
    expect(document.querySelectorAll(".pk-metre-nav--filter").length).toBe(before);
  });

  it("detach 移除全部监听并取消轮询", () => {
    const { ws, cancelPoll } = setup();
    const removeWin = vi.spyOn(window, "removeEventListener");
    const removeDoc = vi.spyOn(document, "removeEventListener");
    ws.attach();
    ws.detach();
    expect(removeWin).toHaveBeenCalledWith("keydown", expect.any(Function), true);
    expect(removeWin).toHaveBeenCalledWith("laolao:sessions-changed", expect.any(Function));
    expect(removeDoc).toHaveBeenCalledWith("keydown", expect.any(Function), false);
    expect(cancelPoll).toHaveBeenCalled();
    removeWin.mockRestore();
    removeDoc.mockRestore();
  });

  it("detach 后快捷键不再生效", () => {
    const { ws, clicked } = setup();
    ws.attach();
    ws.detach();
    document.dispatchEvent(keyEvent({ key: "1", code: "Digit1", ctrlKey: true }));
    expect(clicked).toHaveLength(0);
  });

  it("detach 取消尚未执行的刷新定时器", () => {
    const { ws, cancel } = setup();
    ws.attach();
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    ws.detach();
    expect(cancel).toHaveBeenCalled();
  });

  it("重复 attach 不会重复注册轮询", () => {
    const { ws, poll } = setup();
    ws.attach();
    ws.attach();
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("destroy 关闭菜单、清空筛选并阻止后续 attach", () => {
    const { ws, poll } = setup();
    ws.attach();
    ws.ensure();
    ws.setFilter("running");
    document.querySelector<HTMLElement>(".pk-metre-nav--filter")!.click();
    ws.destroy();
    expect(document.querySelector(".pk-mw-filter-menu")).toBeNull();
    expect(ws.filter).toBe("");
    const before = poll.mock.calls.length;
    ws.attach();
    expect(poll.mock.calls.length).toBe(before);
  });

  it("native teardown clears only the filter attribute and affordances it created", () => {
    const { ws } = setup();
    const host = document.querySelector<HTMLElement>("#laolao-session-manager")!;
    host.removeAttribute("id");
    host.className = "laolao-session-manager";
    host.setAttribute("data-k6-sidebar-native", "");
    ws.ensure();
    ws.setFilter("running");
    expect(document.documentElement.getAttribute("data-pk-mw-filter")).toBe("running");
    expect(host.querySelector(".pk-mw-filter-empty")).not.toBeNull();
    expect(document.querySelector(".pk-metre-nav--filter")).not.toBeNull();
    ws.destroy();
    expect(document.documentElement.hasAttribute("data-pk-mw-filter")).toBe(false);
    expect(host.querySelector(".pk-mw-filter-empty")).toBeNull();
    expect(document.querySelector(".pk-metre-nav--filter")).toBeNull();
    ws.setFilter("error");
    ws.ensure();
    expect(document.documentElement.hasAttribute("data-pk-mw-filter")).toBe(false);
    expect(document.querySelector(".pk-metre-nav--filter")).toBeNull();
  });

  it("native teardown does not remove a replacement owner's filter or affordances", () => {
    const { ws } = setup();
    ws.ensure();
    ws.setFilter("running");
    const foreignButton = document.createElement("button");
    foreignButton.className = "pk-metre-nav--filter";
    document.querySelector(".pk-metre-nav--filter")!.replaceWith(foreignButton);
    const foreignEmpty = document.createElement("div");
    foreignEmpty.className = "pk-mw-filter-empty";
    document.querySelector(".pk-mw-filter-empty")!.replaceWith(foreignEmpty);
    const newer = createMetreWorkspace({ doc: document, win: window });
    newer.setFilter("running");
    ws.destroy();
    expect(document.documentElement.getAttribute("data-pk-mw-filter")).toBe("running");
    expect(foreignButton.isConnected).toBe(true);
    expect(foreignEmpty.isConnected).toBe(true);
    newer.destroy();
    expect(document.documentElement.hasAttribute("data-pk-mw-filter")).toBe(false);
    expect(foreignButton.isConnected).toBe(true);
    expect(foreignEmpty.isConnected).toBe(true);
  });

  it("refresh 在销毁后不再刷新", () => {
    const { ws } = setup();
    ws.destroy();
    document.querySelector(".laolao-session-controls")!.innerHTML = "";
    ws.refresh();
    expect(document.querySelector(".pk-metre-nav--filter")).toBeNull();
  });
});

describe("样式文件", () => {
  const cssPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../styles/boot/726-metre-workspace.css",
  );
  const css = readFileSync(cssPath, "utf8");

  it("不含 !important", () => {
    expect(css.includes("!important")).toBe(false);
  });

  it("保留筛选键与菜单的关键类", () => {
    expect(css).toContain(".pk-metre-nav--filter");
    expect(css).toContain(".pk-mw-filter-menu");
    expect(css).toContain(".pk-mw-filter-menu__item");
    expect(css).toContain(".pk-mw-filter-empty");
    expect(css).toContain(".pk-mw-filter-empty__all");
  });

  it("保留筛选用的根属性选择器", () => {
    expect(css).toContain('[data-pk-mw-filter="running"]');
    expect(css).toContain('[data-pk-mw-filter="unread"]');
  });

  it("不含第三方品牌词与观察器字面量", () => {
    const forbidden = new RegExp(
      [
        ["T", "3"].join(""),
        ["Mutation", "Observer"].join(""),
        ["Intersection", "Observer"].join(""),
      ].join("|"),
    );
    expect(css).not.toMatch(forbidden);
  });
});

describe("源码静态约束", () => {
  const source = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "metre-workspace.ts"),
    "utf8",
  );

  it("不出现全局挂钩与 DOM 观察器字面量", () => {
    const forbidden = new RegExp(
      [
        ["window", ".Pinkie"].join(""),
        ["global", "This"].join(""),
        ["Mutation", "Observer"].join(""),
        ["Intersection", "Observer"].join(""),
        ["Resize", "Observer"].join(""),
      ].join("|"),
    );
    expect(source).not.toMatch(forbidden);
  });

  it("模块加载零副作用：顶层没有 addEventListener 或定时器", () => {
    expect(source).not.toMatch(/^\S.*addEventListener/m);
    expect(source).not.toMatch(/^\S.*(setInterval|setTimeout)\(/m);
  });
});
