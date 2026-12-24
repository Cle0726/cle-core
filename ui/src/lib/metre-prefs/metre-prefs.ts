/**
 * Metre 设置弹层里的「对话」卡片，迁移自 `metre-prefs.js`（IIFE）。
 *
 * 行为完全照搬源文件：M8 自动滚动三档（原生值归 `openclaw-chat-pane`/
 * `openclaw-config-page` 管，设置页进来时写「待生效」，回到对话页经
 * `applySettings` 交给原生）、G2 对话正文字号/行距（本模块自己的
 * localStorage 键，写根元素 CSS 变量）、I7 发送键、I8 下一句建议开关、
 * G3「技能」卡（原生路由优先，否则 history.pushState + popstate）。
 *
 * 与源文件唯一的差别是去掉了所有 `window.Pinkie?.…` 全局耦合：DOM、
 * storage、轮询、下一句建议的联动，全部经 `createMetrePrefs(deps)` 显式
 * 注入。import 本模块零副作用；真正挂监听器要调用 `attach()`。
 */

import { putPageIcon } from "../icons-page-tools.ts";

/** 设置弹层卡片用的类名前缀，与 `pinkie-user-settings.css` 共用。 */
export const S = "pinkie-user-settings__";
/** 设置页点了自动滚动、对话面板还没挂载时的「待生效」值。 */
export const PENDING = "pinkie.metre.prefs.pendingAutoScroll";
export const TEXT_KEY = "pinkie.metre.prefs.textSize";
export const LEAD_KEY = "pinkie.metre.prefs.leading";
export const SEND_KEY = "pinkie.metre.prefs.sendKey";
export const SUGGEST_KEY = "pinkie.metre.prefs.nextSuggest";

/** 自动滚动三档：原生 `chatAutoScroll` 的取值。 */
export const SCROLL = [
  ["always", "始终"],
  ["near-bottom", "接近底部时"],
  ["off", "关闭"],
] as const;

/** 字号四档：第三项是写进 `--metre-chat-fs` 的值，「标准」档留空代表移除变量。 */
export const TEXT = [
  ["s", "小", "14px"],
  ["m", "标准", ""],
  ["l", "大", "17px"],
  ["xl", "特大", "19px"],
] as const;

/** 行距三档：第三项写进 `--metre-chat-lh`，同上「标准」档留空。 */
export const LEADING = [
  ["tight", "紧凑", "1.5"],
  ["normal", "标准", ""],
  ["loose", "宽松", "1.9"],
] as const;

/** I8 下一句建议开关；`laolao-metre-suggest.js` 读同一个 `SUGGEST_KEY`。 */
export const SUGGEST = [
  ["on", "开"],
  ["off", "关"],
] as const;

/** `navigator.platform` 匹配 Mac/iPhone/iPad 时用 ⌘，否则 Ctrl。纯函数，供 DI 与测试用。 */
export function modFor(platform?: string | null): "⌘" | "Ctrl" {
  return /Mac|iPhone|iPad/.test(platform || "") ? "⌘" : "Ctrl";
}

/** 模块加载时按全局 `navigator.platform` 算出的默认值，和源文件的顶层 `MOD` 常量对应。 */
export const MOD: "⌘" | "Ctrl" = modFor(
  typeof navigator === "undefined" ? undefined : navigator.platform,
);

/** 发送键两档；文案里的组合键固定用上面的默认 {@link MOD}（工厂内部另算一份跟 deps 走）。 */
export const SEND = [
  ["enter", "Enter"],
  ["modifier-enter", `${MOD} + Enter`],
] as const;

type Entry = readonly [string, string, ...unknown[]];

/** `v` 是否是 {@link SCROLL} 的某个 key。 */
export function valid(v: string | null | undefined): boolean {
  return SCROLL.some(([k]) => k === v);
}

/** `v` 在 `list` 的 key 里就原样返回，否则回落 `dflt`。 */
export function known(list: readonly Entry[], v: string | null | undefined, dflt: string): string {
  return list.some(([k]) => k === v) ? (v as string) : dflt;
}

/** `createMetrePrefs(deps)` 的显式依赖——取代源文件里的 `window.Pinkie?.…` 全局耦合。 */
export interface MetrePrefsDeps {
  doc: Document;
  win: Window;
  navigator?: { platform?: string | null } | null;
  storage?: Storage | null;
  poll?: (cb: () => void, ms: number) => void;
  metreSuggest?: { check?: () => void };
}

/** `current()` 的返回形状：当前自动滚动档位与是否「待生效」。 */
export interface MetrePrefsCurrent {
  value: string;
  waiting: boolean;
}

/** 供测试查看的只读状态；只含 DOM 节点引用。 */
export interface MetrePrefsState {
  card: HTMLElement | null;
  skillsCard: HTMLElement | null;
  note: HTMLElement | null;
}

export interface MetrePrefs {
  attach(): void;
  detach(): void;
  mount(target: Element | null | undefined): void;
  readonly state: MetrePrefsState;
}

interface AutoScrollSettings {
  chatAutoScroll?: string;
  [key: string]: unknown;
}

interface ChatPaneLike {
  settings: AutoScrollSettings;
  applySettings: (next: AutoScrollSettings) => void;
}

function node(doc: Document, tag: string, cls: string, text?: string): HTMLElement {
  const n = doc.createElement(tag);
  if (cls) {
    n.className = cls;
  }
  if (text != null) {
    n.textContent = text;
  }
  return n;
}

/** 工厂：显式注入 DOM/storage/轮询/下一句建议联动，取代源文件里的顶层 IIFE 闭包。 */
export function createMetrePrefs(deps: MetrePrefsDeps): MetrePrefs {
  const doc = deps.doc;
  const win = deps.win;
  const mod = modFor(deps.navigator?.platform);
  const send = [
    ["enter", "Enter"],
    ["modifier-enter", `${mod} + Enter`],
  ] as const;

  let card: HTMLElement | null = null;
  let skillsCard: HTMLElement | null = null;
  let note: HTMLElement | null = null;
  let scrollBtns: Array<[string, HTMLButtonElement]> = [];
  let textBtns: Array<[string, HTMLButtonElement]> = [];
  let leadBtns: Array<[string, HTMLButtonElement]> = [];
  let sendBtns: Array<[string, HTMLButtonElement]> = [];
  let suggestBtns: Array<[string, HTMLButtonElement]> = [];

  const store = (): Storage | null => {
    try {
      return deps.storage ?? null;
    } catch {
      return null;
    }
  };
  const readKey = (k: string): string | null => {
    try {
      return store()?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const writeKey = (k: string, v: string): void => {
    try {
      if (v) {
        store()?.setItem(k, v);
      } else {
        store()?.removeItem(k);
      }
    } catch {
      // 写入失败时静默，和源文件一致。
    }
  };
  const pending = (): string => {
    const v = readKey(PENDING);
    return valid(v) ? (v as string) : "";
  };
  const setPending = (v: string): void => writeKey(PENDING, v);
  const textSize = (): string => known(TEXT, readKey(TEXT_KEY), "m");
  const leading = (): string => known(LEADING, readKey(LEAD_KEY), "normal");
  const sendKey = (): string => known(send, readKey(SEND_KEY), "enter");

  const isMetre = (): boolean => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  const chatPane = (): ChatPaneLike | null => {
    const el = doc.querySelector("openclaw-chat-pane") as (Element & { state?: unknown }) | null;
    const st = el?.state as Partial<ChatPaneLike> | undefined;
    return typeof st?.applySettings === "function" && st.settings ? (st as ChatPaneLike) : null;
  };
  const nativeValue = (): string | undefined => {
    const pane = chatPane();
    const host: { settings?: AutoScrollSettings } | null =
      pane ??
      (doc.querySelector("openclaw-config-page") as { settings?: AutoScrollSettings } | null);
    return host?.settings?.chatAutoScroll;
  };

  function current(): MetrePrefsCurrent {
    const want = pending();
    const v = nativeValue();
    return {
      value: want || (valid(v) ? (v as string) : "near-bottom"),
      waiting: Boolean(want) && !chatPane(),
    };
  }

  function mark(btns: Array<[string, HTMLButtonElement]>, value: string): void {
    for (const [key, btn] of btns) {
      const on = key === value;
      btn.setAttribute("aria-pressed", String(on));
      btn.classList.toggle("is-selected", on);
    }
  }

  function paint(): void {
    if (!card) {
      return;
    }
    card.hidden = !isMetre();
    if (skillsCard) {
      skillsCard.hidden = card.hidden;
    }
    if (card.hidden) {
      return;
    }
    const { value, waiting } = current();
    mark(scrollBtns, value);
    mark(textBtns, textSize());
    mark(leadBtns, leading());
    mark(sendBtns, sendKey());
    mark(suggestBtns, readKey(SUGGEST_KEY) === "off" ? "off" : "on");
    if (note) {
      note.hidden = !waiting;
    }
  }

  function chooseScroll(key: string): void {
    const st = chatPane();
    if (st) {
      setPending("");
      if (st.settings.chatAutoScroll !== key) {
        st.applySettings({ ...st.settings, chatAutoScroll: key });
      }
    } else {
      setPending(key === nativeValue() ? "" : key);
    }
    paint();
  }

  function applyLook(): void {
    const style = doc.documentElement.style;
    if (!style) {
      return;
    }
    const fs = TEXT.find(([k]) => k === textSize())?.[2] as string;
    const lh = LEADING.find(([k]) => k === leading())?.[2] as string;
    if (fs) {
      style.setProperty("--metre-chat-fs", fs);
    } else {
      style.removeProperty("--metre-chat-fs");
    }
    if (lh) {
      style.setProperty("--metre-chat-lh", lh);
    } else {
      style.removeProperty("--metre-chat-lh");
    }
  }

  function chooseLook(storeKey: string, dflt: string, key: string): void {
    writeKey(storeKey, key === dflt ? "" : key);
    applyLook();
    paint();
  }

  function flush(): void {
    const want = pending();
    const st = chatPane();
    if (!want || !st) {
      return;
    }
    if (st.settings.chatAutoScroll !== want) {
      st.applySettings({ ...st.settings, chatAutoScroll: want });
    }
    setPending("");
  }

  function openSkills(): void {
    const shell = doc.querySelector("openclaw-app-shell") as
      | (Element & { context?: unknown })
      | null;
    const candidates: Array<{ navigate?: (route: string) => void } | null | undefined> = [
      shell as unknown as { navigate?: (route: string) => void } | null,
      shell?.context as { navigate?: (route: string) => void } | undefined,
    ];
    const nav = candidates.find((o) => typeof o?.navigate === "function");
    if (nav) {
      nav.navigate?.("skills");
      return;
    }
    win.history.pushState({}, "", "/skills");
    win.dispatchEvent(new PopStateEvent("popstate"));
  }

  function segRow(
    id: string,
    label: string,
    hint: string,
    list: readonly Entry[],
    field: string,
    onPick: (key: string) => void,
  ): [HTMLElement, Array<[string, HTMLButtonElement]>] {
    const row = node(doc, "div", S + "row");
    const copy = node(doc, "div", S + "row-copy");
    const title = node(doc, "span", S + "row-title", label);
    title.id = id;
    copy.append(title);
    const control = node(doc, "div", S + "row-control");
    const group = node(doc, "div", S + "segments");
    group.setAttribute("role", "group");
    group.setAttribute("aria-labelledby", id);
    group.setAttribute("aria-description", hint);
    const btns: Array<[string, HTMLButtonElement]> = list.map(([key, text]) => {
      const btn = node(doc, "button", S + "choice", text) as HTMLButtonElement;
      btn.type = "button";
      (btn.dataset as Record<string, string>)[field] = key;
      btn.addEventListener("click", () => onPick(key));
      group.append(btn);
      return [key, btn];
    });
    control.append(group);
    row.append(copy, control);
    return [row, btns];
  }

  function mount(target: Element | null | undefined): void {
    if (!target || target.querySelector(".pk-metre-prefs")) {
      return;
    }
    card = node(doc, "section", S + "card pk-metre-prefs");
    const head = node(doc, "header", S + "card-header");
    const icon = node(doc, "span", S + "icon");
    putPageIcon(icon, "history");
    icon.setAttribute("aria-hidden", "true");
    head.append(icon, node(doc, "h3", S + "card-title", "对话"));
    card.append(head);

    const [scrollRow, sb] = segRow(
      "pk-metre-prefs-scroll",
      "自动滚动",
      "有新回答时，对话要不要自己滚到最下面。「接近底部时」：你往上翻着看的时候不打断你。",
      SCROLL,
      "scroll",
      chooseScroll,
    );
    scrollBtns = sb;
    note = node(doc, "p", S + "hint pk-metre-prefs__note", "回到对话页就生效。");
    note.setAttribute("role", "status");

    const [textRow, tb] = segRow(
      "pk-metre-prefs-text",
      "字号",
      "对话里回答和你发的话的字号。",
      TEXT,
      "text",
      (k) => chooseLook(TEXT_KEY, "m", k),
    );
    const [leadRow, lb] = segRow(
      "pk-metre-prefs-leading",
      "行距",
      "行与行之间的距离。紧凑一屏看得多，宽松读长文更轻松。",
      LEADING,
      "leading",
      (k) => chooseLook(LEAD_KEY, "normal", k),
    );
    const combo = (mod + " + Enter").replace(/ /g, " ");
    const [sendRow, nb] = segRow(
      "pk-metre-prefs-send",
      "发送键",
      `按哪个键发出去。选 ${combo} 时，Enter 只换行。`,
      send,
      "send",
      (k) => chooseLook(SEND_KEY, "enter", k),
    );
    const [suggestRow, gb] = segRow(
      "pk-metre-prefs-suggest",
      "下一句建议",
      "回答完在输入框上方给两三条接着问的话，点一下只填进输入框，不会直接发出去。",
      SUGGEST,
      "suggest",
      (k) => {
        writeKey(SUGGEST_KEY, k === "off" ? "off" : "");
        paint();
        deps.metreSuggest?.check?.();
      },
    );
    textBtns = tb;
    leadBtns = lb;
    sendBtns = nb;
    suggestBtns = gb;
    card.append(scrollRow, note, textRow, leadRow, sendRow, suggestRow);

    const footer = target.querySelector("." + S + "footer");
    if (footer) {
      footer.before(card);
    } else {
      target.append(card);
    }

    skillsCard = node(doc, "section", S + "card pk-metre-skills");
    const skHead = node(doc, "header", S + "card-header");
    const skIcon = node(doc, "span", S + "icon");
    putPageIcon(skIcon, "effects");
    skIcon.setAttribute("aria-hidden", "true");
    skHead.append(skIcon, node(doc, "h3", S + "card-title", "技能"));
    const skRow = node(doc, "div", S + "row");
    const skCopy = node(doc, "div", S + "row-copy");
    const skControl = node(doc, "div", S + "row-control");
    skCopy.append(node(doc, "span", S + "row-title", "管理技能"));
    const skBtn = node(
      doc,
      "button",
      S + "button pk-metre-skills__open",
      "打开技能",
    ) as HTMLButtonElement;
    skBtn.type = "button";
    skBtn.addEventListener("click", openSkills);
    skControl.append(skBtn);
    skRow.append(skCopy, skControl);
    skillsCard.append(skHead, skRow);
    card.before(skillsCard);

    paint();
  }

  function onSettingsReady(event: Event): void {
    mount((event as CustomEvent<Element>).detail);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    if (!isMetre() || sendKey() !== "modifier-enter") {
      return;
    }
    const target = event.target as
      | (EventTarget & { closest?: (sel: string) => Element | null })
      | null;
    const ta = target?.closest?.(".agent-chat__composer-combobox textarea");
    if (!ta || ta.closest(".agent-chat__input")?.querySelector(".slash-menu")) {
      return;
    }
    if (doc.querySelector(".pinkie-mention .pinkie-mention__item")) {
      return;
    }
    event.stopImmediatePropagation();
  }

  function onModeChange(): void {
    paint();
  }

  function pollTick(): void {
    if (pending()) {
      flush();
    }
    if (card && card.isConnected && !card.closest("[hidden]")) {
      paint();
    }
  }

  let attached = false;
  let domReadyHandler: (() => void) | null = null;

  function ready(): void {
    applyLook();
    flush();
    mount(doc.querySelector("#laolao-user-settings ." + S + "scroll"));
  }

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    win.addEventListener("pinkie:settings-ready", onSettingsReady);
    win.addEventListener("keydown", onKeydown, true);
    win.addEventListener("laolao:modechange", onModeChange);
    if (doc.readyState === "loading") {
      domReadyHandler = ready;
      doc.addEventListener("DOMContentLoaded", domReadyHandler, { once: true });
    } else {
      ready();
    }
    deps.poll?.(pollTick, 1200);
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("pinkie:settings-ready", onSettingsReady);
    win.removeEventListener("keydown", onKeydown, true);
    win.removeEventListener("laolao:modechange", onModeChange);
    if (domReadyHandler) {
      doc.removeEventListener("DOMContentLoaded", domReadyHandler);
      domReadyHandler = null;
    }
  }

  return {
    attach,
    detach,
    mount,
    get state(): MetrePrefsState {
      return { card, skillsCard, note };
    },
  };
}
