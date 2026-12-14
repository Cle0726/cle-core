/**
 * Metre 下一句建议 (migrated from `metre-suggest.js`).
 *
 * 原生没有回答后的建议：欢迎页那四条（agent-chat__suggestions）点了直接发送；内核的
 * `[[quick_replies: …]]` 只给 LINE 频道。所以这里按本地规则拼 2–3 条（不调模型，同一条
 * 回答结果总一样）：回答里有 `[[quick_replies: …]]` 先用它；问句结尾带编号选项 → 每项一条，
 * 或「A 还是 B」→ 两条；有代码块 → 解释 / 写测试；很长 → 总结成三点；不够两条用「继续」
 * 「换个说法」补。
 *
 * 出：对话面板从忙变闲、最后一条是 assistant、输入框空着。收：开始打字、换会话、新一轮
 * 开始、切出 Metre、设置里关掉。点一条只填进输入框并聚焦，不发送。
 *
 * `window` / `document` / `localStorage` / `requestAnimationFrame` 全部走显式依赖注入
 * （见 `MetreSuggestDeps`），模块加载零副作用——不调用 `createMetreSuggest` 不会挂任何
 * 监听器。
 */

export interface MetreSuggestStorage {
  getItem(key: string): string | null;
}

export interface ChatMessageLike {
  role?: string;
  content?: unknown;
  text?: unknown;
}

export interface ChatPaneState {
  chatRunId?: unknown;
  chatSending?: unknown;
  chatStream?: unknown;
  chatMessages?: ChatMessageLike[];
  chatMessage?: unknown;
  sessionKey?: unknown;
  requestUpdate?: () => void;
  handleChatDraftChange?: (text: string) => void;
  [key: string]: unknown;
}

export interface ChatPaneElement extends Element {
  state?: ChatPaneState;
  controller?: Record<string, unknown>;
  requestUpdate?: () => void;
}

export interface MetreSuggestDeps {
  doc: Document;
  win: Window;
  storage?: MetreSuggestStorage;
  requestAnimationFrame: (cb: FrameRequestCallback) => number;
  isMetre: () => boolean;
}

export interface MetreSuggestApi {
  check: () => void;
  pick: (reply: unknown) => string[];
  attach: () => void;
  detach: () => void;
}

/** 开关键名，localStorage 里存 `'off'` 表示关闭（默认开）。 */
export const KEY = "pinkie.metre.prefs.nextSuggest";

function squash(s: unknown): string {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(s: string, n: number): string {
  const chars = [...s];
  return chars.length > n ? chars.slice(0, n).join("") + "…" : s;
}

function textOf(m: ChatMessageLike | undefined): string {
  if (typeof m?.content === "string") {
    return m.content;
  }
  if (Array.isArray(m?.content)) {
    return (m.content as Array<{ type?: string; text?: string }>)
      .filter((c) => c?.type === "text")
      .map((c) => c.text || "")
      .join("\n");
  }
  return String(m?.text ?? "");
}

function busy(st: ChatPaneState | undefined): boolean {
  return Boolean(st?.chatRunId || st?.chatSending || st?.chatStream);
}

function lastOf(st: ChatPaneState | undefined): ChatMessageLike | undefined {
  const ms = Array.isArray(st?.chatMessages) ? st.chatMessages : [];
  return ms[ms.length - 1];
}

function method(
  p: ChatPaneElement | null | undefined,
  name: string,
): ((...args: unknown[]) => unknown) | null {
  for (const o of [p?.state, p, p?.controller]) {
    const fn = (o as Record<string, unknown> | undefined)?.[name];
    if (typeof fn === "function") {
      return (fn as (...args: unknown[]) => unknown).bind(o);
    }
  }
  return null;
}

/** 规则：给一条回答的正文，返回 2–3 条建议（字符串）。纯函数，不依赖 DOM / 全局。 */
export function pick(reply: unknown): string[] {
  const text = String(reply ?? "");
  const out: string[] = [];
  const add = (raw: string): void => {
    const s = squash(raw).replace(/[*_`]/g, "");
    if (s && !out.includes(s) && out.length < 3) {
      out.push(s);
    }
  };
  const qr = text.match(/\[\[quick_replies:\s*([^\]]+)\]\]/i);
  if (qr) {
    for (const s of qr[1].split(/[,，]/)) {
      add(clip(squash(s), 40));
    }
  }
  const body = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[\[[^\]]*\]\]/g, " ")
    .trim();
  if (/[?？]\s*$/.test(body)) {
    const opts = [...body.matchAll(/^\s*(\d+)[.、)）]\s*(.+)$/gm)].slice(0, 3);
    for (const [, n, t] of opts) {
      add(`选 ${n}：${clip(squash(t), 24)}`);
    }
    const either = opts.length
      ? null
      : body.match(/([^\s，,。？?]{1,16})\s*还是\s*([^\s，,。？?]{1,16})\s*[?？]\s*$/);
    if (either) {
      add(either[1]);
      add(either[2]);
    }
  }
  if (/```/.test(text)) {
    add("解释一下这段代码");
    add("给它写个测试");
  }
  if ([...body].length > 600) {
    add("总结成三点");
  }
  for (const s of ["继续", "换个说法"]) {
    if (out.length < 2) {
      add(s);
    }
  }
  return out;
}

function enabled(storage: MetreSuggestStorage | undefined): boolean {
  try {
    return storage?.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

/** 工厂：创建一套挂/摘监听器的下一句建议实例，所有全局依赖走 `deps` 显式注入。 */
export function createMetreSuggest(deps: MetreSuggestDeps): MetreSuggestApi {
  const { doc, win, storage, requestAnimationFrame: raf, isMetre } = deps;

  const pane = (): ChatPaneElement | null =>
    doc.querySelector<ChatPaneElement>("openclaw-chat-pane");

  type Suggestion = { row: HTMLDivElement; pane: ChatPaneElement; key: string; mounted: boolean };
  let shown: Suggestion | null = null;
  let pendingFocus: Suggestion | null = null;
  let wasBusy = false;
  let session = "";

  const hide = (): void => {
    const previous = shown;
    shown = null;
    previous?.row.remove();
  };

  // 两次视图事件之间，面板、会话或输入都可能已换。原生输入值有时先于状态更新。
  function current(source: Suggestion, expected = ""): boolean {
    const p = pane();
    const st = p?.state;
    if (
      p !== source.pane ||
      !st ||
      String(st.sessionKey ?? "") !== source.key ||
      !isMetre() ||
      !enabled(storage) ||
      busy(st)
    ) {
      return false;
    }
    const ta = p.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea");
    const unchanged = (value: unknown) => !squash(value) || value === expected;
    return unchanged(st.chatMessage) && unchanged(ta?.value);
  }

  // 放到输入框外壳前面，再量输入框的左边和宽度，让这一行和输入框左对齐、一样宽。
  function place(): void {
    const source = shown;
    if (!source) {
      return;
    }
    const { row, pane: p } = source;
    // 外壳可能晚到；但已挂过又被移走的行不能在 resize 时重新挂回。
    if (!current(source) || (source.mounted && !p.contains(row))) {
      hide();
      return;
    }
    const shell = p.querySelector(".agent-chat__composer-shell");
    const comp = p.querySelector(".agent-chat__composer-combobox");
    if (!shell) {
      return;
    }
    if (row.nextElementSibling !== shell) {
      shell.before(row);
    }
    source.mounted = true;
    const parent = row.parentElement?.getBoundingClientRect?.();
    const c = comp?.getBoundingClientRect?.();
    if (parent && c && c.width > 0) {
      row.style.setProperty("--pk-ms-x", Math.round(c.left - parent.left) + "px");
      row.style.setProperty("--pk-ms-w", Math.round(c.width) + "px");
    }
  }

  function fill(source: Suggestion, text: string): void {
    if (shown !== source || pendingFocus === source) {
      return;
    }
    const p = source.pane;
    if (!p.contains(source.row) || !p.state || !current(source)) {
      hide();
      return;
    }
    const state = p.state;
    // 填入和每次刷新都可能同步卸载面板、替换状态或换会话。
    const ownsHost = () =>
      pendingFocus === source &&
      pane() === p &&
      p.state === state &&
      String(state.sessionKey ?? "") === source.key;
    pendingFocus = source;
    const set = method(p, "handleChatDraftChange");
    if (set) {
      set(text);
    } else {
      state.chatMessage = text;
    }
    if (ownsHost()) {
      state.requestUpdate?.();
    }
    if (ownsHost()) {
      p.requestUpdate?.();
    }
    // 宿主可能同步画出了下一排，不能由上一排把它摘掉。
    if (pendingFocus !== source) {
      return;
    }
    hide();
    if (!ownsHost()) {
      if (pendingFocus === source) {
        pendingFocus = null;
      }
      return;
    }
    raf(() => {
      if (pendingFocus !== source) {
        return;
      }
      pendingFocus = null;
      if (p.state !== state || !current(source, text) || doc.activeElement !== doc.body) {
        return;
      }
      const ta = p.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea");
      if (ta) {
        const selected = ta.selectionStart !== ta.selectionEnd;
        ta.focus();
        if (!selected && doc.activeElement === ta && ta.selectionStart === ta.selectionEnd) {
          ta.setSelectionRange?.(ta.value.length, ta.value.length);
        }
      }
    });
  }

  function show(p: ChatPaneElement | null, list: string[]): void {
    pendingFocus = null;
    hide();
    if (!p || list.length < 2) {
      return;
    }
    const row = doc.createElement("div");
    const source = { row, pane: p, key: session, mounted: false };
    shown = source;
    row.className = "pk-metre-suggest";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "下一句建议");
    for (const s of list) {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "pk-metre-suggest__chip";
      b.textContent = s;
      b.dataset.suggest = s;
      b.setAttribute("aria-label", "填进输入框：" + s);
      row.append(b);
    }
    row.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement)?.closest?.(".pk-metre-suggest__chip");
      if (b) {
        e.preventDefault();
        fill(source, (b as HTMLElement).dataset.suggest ?? "");
      }
    });
    place();
  }

  // 每次 pinkie:run-view 看一眼：忙 → 记下、收起；刚从忙变闲且最后一条是回答、输入框空 → 出建议。
  function check(): void {
    const p = pane();
    const st = p?.state;
    if (!isMetre() || !enabled(storage) || !st) {
      pendingFocus = null;
      wasBusy = false;
      hide();
      return;
    }
    const key = String(st.sessionKey ?? "");
    if (key !== session) {
      pendingFocus = null;
      session = key;
      wasBusy = false;
      hide();
    }
    if (busy(st)) {
      pendingFocus = null;
      wasBusy = true;
      hide();
      return;
    }
    if (squash(st.chatMessage)) {
      hide();
      wasBusy = false;
      return;
    }
    if (!wasBusy) {
      place();
      return;
    }
    wasBusy = false;
    const m = lastOf(st);
    if (m?.role === "assistant") {
      show(p, pick(textOf(m)));
    }
  }

  const onSessionSelected = (): void => {
    pendingFocus = null;
    session = "";
    check();
  };
  // 开始打字就收起（输入框是原生的，只看 input 事件，不拦）。
  const onInput = (e: Event): void => {
    const target = e.target as HTMLTextAreaElement | null;
    if (
      shown &&
      target?.matches?.(".agent-chat__composer-combobox textarea") &&
      shown.pane.contains(target) &&
      squash(target.value)
    ) {
      hide();
    }
  };

  function attach(): void {
    win.addEventListener("pinkie:run-view", check);
    win.addEventListener("pinkie:session-selected", onSessionSelected);
    win.addEventListener("laolao:modechange", check);
    win.addEventListener("resize", place);
    doc.addEventListener("input", onInput, true);
  }

  function detach(): void {
    win.removeEventListener("pinkie:run-view", check);
    win.removeEventListener("pinkie:session-selected", onSessionSelected);
    win.removeEventListener("laolao:modechange", check);
    win.removeEventListener("resize", place);
    doc.removeEventListener("input", onInput, true);
    pendingFocus = null;
    wasBusy = false;
    hide();
  }

  return { check, pick, attach, detach };
}
