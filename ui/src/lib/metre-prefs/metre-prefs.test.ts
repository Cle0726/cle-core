// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LEAD_KEY,
  LEADING,
  MOD,
  PENDING,
  S,
  SCROLL,
  SEND,
  SEND_KEY,
  SUGGEST,
  SUGGEST_KEY,
  TEXT,
  TEXT_KEY,
  createMetrePrefs,
  known,
  modFor,
  valid,
} from "./metre-prefs.ts";
import type { MetrePrefsDeps } from "./metre-prefs.ts";

type StoreOpts = { throwOnGet?: boolean; throwOnSet?: boolean };

function makeStorage(initial: Record<string, string> = {}, opts: StoreOpts = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      if (opts.throwOnGet) {
        throw new Error("boom");
      }
      return data.has(key) ? (data.get(key) as string) : null;
    },
    setItem(key: string, value: string): void {
      if (opts.throwOnSet) {
        throw new Error("boom");
      }
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    clear(): void {
      data.clear();
    },
    key(): string | null {
      return null;
    },
    get length(): number {
      return data.size;
    },
  } as Storage;
}

function makeDeps(overrides: Partial<MetrePrefsDeps> = {}): MetrePrefsDeps {
  return {
    doc: document,
    win: window,
    navigator: { platform: "" },
    storage: makeStorage(),
    ...overrides,
  };
}

function setMetre(on: boolean): void {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

function makeChatPane(settings: Record<string, unknown>): {
  el: HTMLElement;
  applySettings: ReturnType<typeof vi.fn>;
} {
  const el = document.createElement("openclaw-chat-pane");
  const applySettings = vi.fn();
  (el as unknown as { state: unknown }).state = { settings, applySettings };
  document.body.append(el);
  return { el, applySettings };
}

function makeConfigPage(settings: Record<string, unknown>): HTMLElement {
  const el = document.createElement("openclaw-config-page");
  (el as unknown as { settings: unknown }).settings = settings;
  document.body.append(el);
  return el;
}

function makeSettingsHost(): HTMLElement {
  const host = document.createElement("div");
  host.id = "laolao-user-settings";
  const scroll = document.createElement("div");
  scroll.className = S + "scroll";
  host.append(scroll);
  document.body.append(host);
  return scroll;
}

function pressedKey(
  card: HTMLElement,
  field: string,
  list: readonly (readonly [string, ...unknown[]])[],
): string | undefined {
  for (const [key] of list) {
    const btn = card.querySelector(`[data-${field}="${key}"]`);
    if (btn?.getAttribute("aria-pressed") === "true") {
      return key;
    }
  }
  return undefined;
}

function click(el: Element | null | undefined): void {
  (el as HTMLElement | null)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.style.removeProperty("--metre-chat-fs");
  document.documentElement.style.removeProperty("--metre-chat-lh");
  vi.restoreAllMocks();
});

describe("常量表：SCROLL/TEXT/LEADING/SUGGEST 的键与文案逐字", () => {
  it("SCROLL 三档键与文案", () => {
    expect(SCROLL).toEqual([
      ["always", "始终"],
      ["near-bottom", "接近底部时"],
      ["off", "关闭"],
    ]);
  });
  it("TEXT 四档键、文案与 CSS 值", () => {
    expect(TEXT).toEqual([
      ["s", "小", "14px"],
      ["m", "标准", ""],
      ["l", "大", "17px"],
      ["xl", "特大", "19px"],
    ]);
  });
  it("LEADING 三档键、文案与 CSS 值", () => {
    expect(LEADING).toEqual([
      ["tight", "紧凑", "1.5"],
      ["normal", "标准", ""],
      ["loose", "宽松", "1.9"],
    ]);
  });
  it("SUGGEST 两档键与文案", () => {
    expect(SUGGEST).toEqual([
      ["on", "开"],
      ["off", "关"],
    ]);
  });
  it("顶层 SEND 常量两档键，文案组合键使用顶层 MOD", () => {
    expect(SEND).toEqual([
      ["enter", "Enter"],
      ["modifier-enter", `${MOD} + Enter`],
    ]);
  });
});

describe("modFor() / MOD", () => {
  it("Mac 平台返回 ⌘", () => {
    expect(modFor("MacIntel")).toBe("⌘");
  });
  it("iPhone 平台返回 ⌘", () => {
    expect(modFor("iPhone")).toBe("⌘");
  });
  it("iPad 平台返回 ⌘", () => {
    expect(modFor("iPad")).toBe("⌘");
  });
  it("Windows 平台返回 Ctrl", () => {
    expect(modFor("Win32")).toBe("Ctrl");
  });
  it("Linux 平台返回 Ctrl", () => {
    expect(modFor("Linux x86_64")).toBe("Ctrl");
  });
  it("platform 为 undefined 时返回 Ctrl", () => {
    expect(modFor(undefined)).toBe("Ctrl");
  });
  it("platform 为 null 时返回 Ctrl", () => {
    expect(modFor(null)).toBe("Ctrl");
  });
  it("顶层 MOD 常量取值为 ⌘ 或 Ctrl", () => {
    expect(["⌘", "Ctrl"]).toContain(MOD);
  });
});

describe("valid()", () => {
  it("SCROLL 里的合法 key 返回 true（始终）", () => {
    expect(valid("always")).toBe(true);
  });
  it("SCROLL 里的合法 key 返回 true（接近底部时）", () => {
    expect(valid("near-bottom")).toBe(true);
  });
  it("SCROLL 里的合法 key 返回 true（关闭）", () => {
    expect(valid("off")).toBe(true);
  });
  it("非法字符串返回 false", () => {
    expect(valid("nope")).toBe(false);
  });
  it("空字符串返回 false", () => {
    expect(valid("")).toBe(false);
  });
  it("null 返回 false", () => {
    expect(valid(null)).toBe(false);
  });
  it("undefined 返回 false", () => {
    expect(valid(undefined)).toBe(false);
  });
});

describe("known()", () => {
  it("命中 list 时原样返回", () => {
    expect(known(TEXT, "l", "m")).toBe("l");
  });
  it("非法值回落默认", () => {
    expect(known(TEXT, "huge", "m")).toBe("m");
  });
  it("空字符串回落默认", () => {
    expect(known(LEADING, "", "normal")).toBe("normal");
  });
  it("null 回落默认", () => {
    expect(known(LEADING, null, "normal")).toBe("normal");
  });
  it("undefined 回落默认", () => {
    expect(known(SUGGEST, undefined, "on")).toBe("on");
  });
});

describe("默认值：textSize/leading/sendKey/suggest", () => {
  it("storage 为空时字号默认 m（标准），由 paint() 标记出来", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "text", TEXT)).toBe("m");
  });
  it("storage 为空时行距默认 normal（标准）", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "leading", LEADING)).toBe("normal");
  });
  it("storage 为空时发送键默认 enter", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "send", SEND)).toBe("enter");
  });
  it("storage 为空时下一句建议默认视为 on（开）", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "suggest", SUGGEST)).toBe("on");
  });
});

describe("current()（经 paint() 间接观测，因为 current 没有直接导出）", () => {
  it("无 pending、原生值合法时使用原生值，且不处于 waiting", () => {
    const deps = makeDeps();
    makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "scroll", SCROLL)).toBe("always");
    expect(prefs.state.note?.hidden).toBe(true);
  });
  it("无 pending、原生值非法时回落 near-bottom", () => {
    const deps = makeDeps();
    makeChatPane({ chatAutoScroll: "bogus" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "scroll", SCROLL)).toBe("near-bottom");
  });
  it("无 pending、没有 chatPane/configPage 时原生值 undefined，回落 near-bottom", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "scroll", SCROLL)).toBe("near-bottom");
  });
  it("有 pending 且 chatPane 在时，用 pending 值，waiting=false", () => {
    const storage = makeStorage({ [PENDING]: "off" });
    const deps = makeDeps({ storage });
    makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "scroll", SCROLL)).toBe("off");
    expect(prefs.state.note?.hidden).toBe(true);
  });
  it("有 pending 但 chatPane 不在（只有 configPage）时，waiting=true，note 显示", () => {
    const storage = makeStorage({ [PENDING]: "off" });
    const deps = makeDeps({ storage });
    makeConfigPage({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(pressedKey(card, "scroll", SCROLL)).toBe("off");
    expect(prefs.state.note?.hidden).toBe(false);
  });
  it("有 pending 但完全没有 chatPane/configPage 时，waiting=true", () => {
    const storage = makeStorage({ [PENDING]: "always" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    expect(prefs.state.note?.hidden).toBe(false);
  });
});

describe("chooseScroll()（点击自动滚动按钮触发）", () => {
  it("面板在时点击不同值：直接 applySettings 且清 pending", () => {
    const storage = makeStorage({ [PENDING]: "off" });
    const deps = makeDeps({ storage });
    const { applySettings } = makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-scroll="off"]'));
    expect(applySettings).toHaveBeenCalledTimes(1);
    expect(applySettings).toHaveBeenCalledWith({ chatAutoScroll: "off" });
    expect(storage.getItem(PENDING)).toBeNull();
  });
  it("面板在时点击同值：不重复 applySettings", () => {
    const deps = makeDeps();
    const { applySettings } = makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-scroll="always"]'));
    expect(applySettings).not.toHaveBeenCalled();
  });
  it("面板不在、点击值等于原生值时：清 pending（不写入待生效）", () => {
    const storage = makeStorage();
    const deps = makeDeps({ storage });
    makeConfigPage({ chatAutoScroll: "off" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-scroll="off"]'));
    expect(storage.getItem(PENDING)).toBeNull();
  });
  it("面板不在、点击值不等于原生值时：写入 pending", () => {
    const storage = makeStorage();
    const deps = makeDeps({ storage });
    makeConfigPage({ chatAutoScroll: "off" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-scroll="always"]'));
    expect(storage.getItem(PENDING)).toBe("always");
  });
});

describe("flush()（经 attach() 的 ready() 或 poll 回调间接触发）", () => {
  it("有 pending 且面板在时：attach() 调用 ready() 内的 flush，applySettings 一次并清 pending", () => {
    const storage = makeStorage({ [PENDING]: "off" });
    const deps = makeDeps({ storage });
    const { applySettings } = makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    prefs.attach();
    expect(applySettings).toHaveBeenCalledTimes(1);
    expect(applySettings).toHaveBeenCalledWith({ chatAutoScroll: "off" });
    expect(storage.getItem(PENDING)).toBeNull();
    prefs.detach();
  });
  it("有 pending 但面板不在时：flush 不动作，pending 保留", () => {
    const storage = makeStorage({ [PENDING]: "off" });
    const deps = makeDeps({ storage });
    makeConfigPage({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    prefs.attach();
    expect(storage.getItem(PENDING)).toBe("off");
    prefs.detach();
  });
  it("无 pending 时：面板存在也不触发 applySettings", () => {
    const storage = makeStorage();
    const deps = makeDeps({ storage });
    const { applySettings } = makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    prefs.attach();
    expect(applySettings).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("pending 值与原生值相同时：flush 不调用 applySettings，但仍清 pending", () => {
    const storage = makeStorage({ [PENDING]: "always" });
    const deps = makeDeps({ storage });
    const { applySettings } = makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    prefs.attach();
    expect(applySettings).not.toHaveBeenCalled();
    expect(storage.getItem(PENDING)).toBeNull();
    prefs.detach();
  });
});

describe("chooseLook()（字号/行距点击）与 applyLook()（根元素 CSS 变量）", () => {
  it("点击字号「标准」(默认档)：删除 localStorage 键", () => {
    const storage = makeStorage({ [TEXT_KEY]: "l" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-text="m"]'));
    expect(storage.getItem(TEXT_KEY)).toBeNull();
  });
  it("点击字号「大」(非默认档)：写入 localStorage", () => {
    const storage = makeStorage();
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-text="l"]'));
    expect(storage.getItem(TEXT_KEY)).toBe("l");
  });
  it("点击字号「大」后根元素 --metre-chat-fs 写入 17px", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-text="l"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-fs")).toBe("17px");
  });
  it("点击字号「小」后 --metre-chat-fs 写入 14px", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-text="s"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-fs")).toBe("14px");
  });
  it("点击字号「特大」后 --metre-chat-fs 写入 19px", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-text="xl"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-fs")).toBe("19px");
  });
  it("点击字号「标准」后移除 --metre-chat-fs 变量", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-text="l"]'));
    click(card.querySelector('[data-text="m"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-fs")).toBe("");
  });
  it("点击行距「紧凑」后 --metre-chat-lh 写入 1.5", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-leading="tight"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-lh")).toBe("1.5");
  });
  it("点击行距「宽松」后 --metre-chat-lh 写入 1.9", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-leading="loose"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-lh")).toBe("1.9");
  });
  it("点击行距「标准」后移除 --metre-chat-lh 变量，且 localStorage 清空", () => {
    const storage = makeStorage({ [LEAD_KEY]: "tight" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-leading="normal"]'));
    expect(document.documentElement.style.getPropertyValue("--metre-chat-lh")).toBe("");
    expect(storage.getItem(LEAD_KEY)).toBeNull();
  });
  it("点击发送键「modifier-enter」（非默认档 enter）：写入 SEND_KEY", () => {
    const storage = makeStorage();
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-send="modifier-enter"]'));
    expect(storage.getItem(SEND_KEY)).toBe("modifier-enter");
  });
  it("点击发送键「Enter」（默认档）：删除 SEND_KEY", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-send="enter"]'));
    expect(storage.getItem(SEND_KEY)).toBeNull();
  });
});

describe("下一句建议选择（suggest）", () => {
  it("点击「关」写入 SUGGEST_KEY=off", () => {
    const storage = makeStorage();
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-suggest="off"]'));
    expect(storage.getItem(SUGGEST_KEY)).toBe("off");
  });
  it("点击「开」删除 SUGGEST_KEY（恢复默认）", () => {
    const storage = makeStorage({ [SUGGEST_KEY]: "off" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-suggest="on"]'));
    expect(storage.getItem(SUGGEST_KEY)).toBeNull();
  });
  it("选择后调用 deps.metreSuggest.check()", () => {
    const check = vi.fn();
    const deps = makeDeps({ metreSuggest: { check } });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    click(card.querySelector('[data-suggest="off"]'));
    expect(check).toHaveBeenCalledTimes(1);
  });
  it("未注入 metreSuggest 时点击不报错（check 缺失时静默跳过）", () => {
    const deps = makeDeps({ metreSuggest: undefined });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    expect(() => click(card.querySelector('[data-suggest="off"]'))).not.toThrow();
  });
});

describe("mount()：结构、重复挂载、文案与 data-* 键", () => {
  it("已存在 .pk-metre-prefs 时不重复挂载", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const firstCard = prefs.state.card;
    prefs.mount(scroll);
    expect(prefs.state.card).toBe(firstCard);
    expect(scroll.querySelectorAll(".pk-metre-prefs")).toHaveLength(1);
  });
  it("target 为 null/undefined 时不挂载，不报错", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    expect(() => prefs.mount(null)).not.toThrow();
    expect(() => prefs.mount(undefined)).not.toThrow();
    expect(prefs.state.card).toBeNull();
  });
  it("卡片标题为「对话」", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    const title = card.querySelector("." + S + "card-title");
    expect(title?.textContent).toBe("对话");
  });
  it("技能卡标题为「技能」", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    prefs.mount(scroll);
    const skillsCard = prefs.state.skillsCard as HTMLElement;
    const title = skillsCard.querySelector("." + S + "card-title");
    expect(title?.textContent).toBe("技能");
  });
  it("renders the two exact Product page marks without a text glyph or duplicate SVG", () => {
    const prefs = createMetrePrefs(makeDeps());
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    prefs.mount(scroll);
    const expected = [
      [".pk-metre-prefs", "M7 4h10q4 0 4 4v6q0 4-4 4h-6l-6 3v-4q-2-1-2-4V8q0-4 4-4Zm1 5h8m-8 4h5"],
      [".pk-metre-skills", "M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM18 2v6m-3-3h6"],
    ] as const;
    for (const [selector, path] of expected) {
      const icon = scroll.querySelector(selector + " ." + S + "icon");
      expect(icon?.getAttribute("aria-hidden")).toBe("true");
      expect(icon?.textContent).toBe("");
      expect(icon?.querySelectorAll("svg")).toHaveLength(1);
      const svg = icon?.querySelector("svg");
      expect(svg?.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(svg?.getAttribute("class")).toBe("pinkie-page-mark");
      expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.querySelector("path")?.getAttribute("d")).toBe(path);
    }
  });
  it.each([
    { platform: "Win32", modifier: "Ctrl" },
    { platform: "MacIntel", modifier: "⌘" },
  ])("$platform：五个分组各自关联标题和读屏说明，不增加可见文案", ({ platform, modifier }) => {
    const deps = makeDeps({ navigator: { platform }, storage: null });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    const rows = [
      ["scroll", "自动滚动", "你往上翻着看的时候不打断你"],
      ["text", "字号", "回答和你发的话的字号"],
      ["leading", "行距", "宽松读长文更轻松"],
      ["send", "发送键", `选 ${modifier} + Enter 时，Enter 只换行`],
      ["suggest", "下一句建议", "只填进输入框，不会直接发出去"],
    ] as const;
    expect(card.querySelectorAll('[role="group"]')).toHaveLength(rows.length);
    const visibleText = card.textContent?.replaceAll("\u00a0", " ");
    for (const [field, label, hint] of rows) {
      const id = `pk-metre-prefs-${field}`;
      expect(card.querySelector(`#${id}`)?.textContent).toBe(label);
      const group = card.querySelector(`[role="group"][aria-labelledby="${id}"]`);
      expect(group?.querySelector(`button[data-${field}]`)).toBeTruthy();
      const description = group?.getAttribute("aria-description") ?? "";
      expect(description.replaceAll("\u00a0", " "), label).toContain(hint);
      expect(visibleText).not.toContain(hint);
    }
  });
  it("按钮的 data-scroll/data-text/data-leading/data-send/data-suggest 键齐全", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    for (const [key] of SCROLL) {
      expect(card.querySelector(`[data-scroll="${key}"]`)).not.toBeNull();
    }
    for (const [key] of TEXT) {
      expect(card.querySelector(`[data-text="${key}"]`)).not.toBeNull();
    }
    for (const [key] of LEADING) {
      expect(card.querySelector(`[data-leading="${key}"]`)).not.toBeNull();
    }
    for (const [key] of SEND) {
      expect(card.querySelector(`[data-send="${key}"]`)).not.toBeNull();
    }
    for (const [key] of SUGGEST) {
      expect(card.querySelector(`[data-suggest="${key}"]`)).not.toBeNull();
    }
  });
  it("技能卡的「打开技能」按钮存在", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    prefs.mount(scroll);
    const skillsCard = prefs.state.skillsCard as HTMLElement;
    const btn = skillsCard.querySelector(".pk-metre-skills__open");
    expect(btn?.textContent).toBe("打开技能");
  });
});

describe("paint()：非 Metre 模式隐藏、Metre 模式标记当前值、waiting 时 note 显示", () => {
  it("非 Metre 模式时 card.hidden=true，skillsCard 同步隐藏", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(false);
    prefs.mount(scroll);
    expect(prefs.state.card?.hidden).toBe(true);
    expect(prefs.state.skillsCard?.hidden).toBe(true);
  });
  it("Metre 模式时 card.hidden=false，skillsCard 同步显示", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    expect(prefs.state.card?.hidden).toBe(false);
    expect(prefs.state.skillsCard?.hidden).toBe(false);
  });
  it("mount 后切换到 Metre 模式并触发 laolao:modechange：card 从隐藏变为显示", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(false);
    prefs.mount(scroll);
    prefs.attach();
    expect(prefs.state.card?.hidden).toBe(true);
    setMetre(true);
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(prefs.state.card?.hidden).toBe(false);
    prefs.detach();
  });
  it("Metre 模式下按当前值设置 aria-pressed 与 is-selected", () => {
    const deps = makeDeps();
    makeChatPane({ chatAutoScroll: "off" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    const card = prefs.state.card as HTMLElement;
    const btn = card.querySelector('[data-scroll="off"]') as HTMLElement;
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("is-selected")).toBe(true);
    const other = card.querySelector('[data-scroll="always"]') as HTMLElement;
    expect(other.getAttribute("aria-pressed")).toBe("false");
    expect(other.classList.contains("is-selected")).toBe(false);
  });
  it("waiting 为 true 时 note.hidden=false", () => {
    const storage = makeStorage({ [PENDING]: "off" });
    const deps = makeDeps({ storage });
    makeConfigPage({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    expect(prefs.state.note?.hidden).toBe(false);
  });
  it("waiting 为 false 时 note.hidden=true", () => {
    const deps = makeDeps();
    makeChatPane({ chatAutoScroll: "always" });
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(true);
    prefs.mount(scroll);
    expect(prefs.state.note?.hidden).toBe(true);
  });
});

describe("openSkills()：优先原生路由，退回 pushState + popstate", () => {
  it("shell.navigate 存在时优先调用，不走 pushState", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    const shell = document.createElement("openclaw-app-shell");
    const navigate = vi.fn();
    (shell as unknown as { navigate: (route: string) => void }).navigate = navigate;
    document.body.append(shell);
    const pushSpy = vi.spyOn(window.history, "pushState");
    prefs.mount(scroll);
    const skillsCard = prefs.state.skillsCard as HTMLElement;
    click(skillsCard.querySelector(".pk-metre-skills__open"));
    expect(navigate).toHaveBeenCalledWith("skills");
    expect(pushSpy).not.toHaveBeenCalled();
  });
  it("shell.context.navigate 存在（shell 本身没有 navigate）时调用它", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    const shell = document.createElement("openclaw-app-shell");
    const navigate = vi.fn();
    (shell as unknown as { context: { navigate: (route: string) => void } }).context = { navigate };
    document.body.append(shell);
    prefs.mount(scroll);
    const skillsCard = prefs.state.skillsCard as HTMLElement;
    click(skillsCard.querySelector(".pk-metre-skills__open"));
    expect(navigate).toHaveBeenCalledWith("skills");
  });
  it("无 shell / 无 navigate 时退回 history.pushState('/skills') 并派发 popstate", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    const pushSpy = vi.spyOn(window.history, "pushState");
    const popHandler = vi.fn();
    window.addEventListener("popstate", popHandler);
    prefs.mount(scroll);
    const skillsCard = prefs.state.skillsCard as HTMLElement;
    click(skillsCard.querySelector(".pk-metre-skills__open"));
    expect(pushSpy).toHaveBeenCalledWith({}, "", "/skills");
    expect(popHandler).toHaveBeenCalledTimes(1);
    window.removeEventListener("popstate", popHandler);
  });
});

function makeComposerTextarea(): HTMLTextAreaElement {
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  const combobox = document.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const ta = document.createElement("textarea");
  combobox.append(ta);
  input.append(combobox);
  document.body.append(input);
  return ta;
}

function enterEvent(init: Partial<KeyboardEventInit> & { keyCode?: number } = {}): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (init.keyCode != null) {
    Object.defineProperty(ev, "keyCode", { value: init.keyCode });
  }
  return ev;
}

describe("键盘拦截（modifier-enter 模式下裸 Enter）", () => {
  it("modifier-enter 模式 + Metre 模式 + composer textarea 内裸 Enter：拦截（stopImmediatePropagation）", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    Object.defineProperty(ev, "target", { value: ta, enumerable: true });
    ta.dispatchEvent(ev);
    expect(spy).toHaveBeenCalledTimes(1);
    prefs.detach();
  });
  it("sendKey 为默认 enter 时：裸 Enter 不拦截", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("非 Metre 模式时：即使 modifier-enter 也不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(false);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("Shift+Enter 不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent({ shiftKey: true });
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("Ctrl+Enter 不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent({ ctrlKey: true });
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("⌘/Meta+Enter 不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent({ metaKey: true });
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("Alt+Enter 不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent({ altKey: true });
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("isComposing（IME 候选中）不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent({ isComposing: true });
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("keyCode 229（IME 确认）不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const ev = enterEvent({ keyCode: 229 });
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("slash-menu 打开时不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const menu = document.createElement("div");
    menu.className = "slash-menu";
    (ta.closest(".agent-chat__input") as HTMLElement).append(menu);
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("mention 候选存在时不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const ta = makeComposerTextarea();
    const mention = document.createElement("div");
    mention.className = "pinkie-mention";
    const item = document.createElement("div");
    item.className = "pinkie-mention__item";
    mention.append(item);
    document.body.append(mention);
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
  it("target 不在 composer textarea 内时不拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    const other = document.createElement("textarea");
    document.body.append(other);
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    other.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
    prefs.detach();
  });
});

describe("attach() / detach()：挂载幂等与清理后不再响应事件", () => {
  it("attach() 两次只注册一次监听（幂等）", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const spy = vi.spyOn(window, "addEventListener");
    prefs.attach();
    const countAfterFirst = spy.mock.calls.length;
    prefs.attach();
    expect(spy.mock.calls.length).toBe(countAfterFirst);
    prefs.detach();
  });
  it("detach() 在未 attach 时调用不报错", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    expect(() => prefs.detach()).not.toThrow();
  });
  it("detach() 后 pinkie:settings-ready 不再触发 mount", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    prefs.attach();
    prefs.detach();
    const scroll = makeSettingsHost();
    window.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: scroll }));
    expect(prefs.state.card).toBeNull();
  });
  it("detach() 后 laolao:modechange 不再触发 paint（card 状态不变）", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    const scroll = makeSettingsHost();
    setMetre(false);
    prefs.mount(scroll);
    prefs.attach();
    prefs.detach();
    setMetre(true);
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(prefs.state.card?.hidden).toBe(true);
  });
  it("detach() 后 keydown 不再被拦截", () => {
    const storage = makeStorage({ [SEND_KEY]: "modifier-enter" });
    const deps = makeDeps({ storage });
    const prefs = createMetrePrefs(deps);
    setMetre(true);
    prefs.attach();
    prefs.detach();
    const ta = makeComposerTextarea();
    const ev = enterEvent();
    const spy = vi.spyOn(ev, "stopImmediatePropagation");
    ta.dispatchEvent(ev);
    expect(spy).not.toHaveBeenCalled();
  });
  it("pinkie:settings-ready 触发时按 event.detail 挂载", () => {
    const deps = makeDeps();
    const prefs = createMetrePrefs(deps);
    prefs.attach();
    const scroll = makeSettingsHost();
    window.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: scroll }));
    expect(prefs.state.card).not.toBeNull();
    prefs.detach();
  });
});
