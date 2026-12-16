/* laolao-metre-find —— 界面计划「会话内查找」（只在 Metre 生效）。
 * 原生 Ctrl/⌘+F（chat-page 里 section.card.chat 的 keydown）切的是「过滤消息」搜索条：没命中的消息整条藏掉，
 * 没有高亮、没有上一条 / 下一条和 n/m 计数，输入框里按 Esc 不关，焦点不在对话区时快捷键不生效。
 * Metre 下换成浏览器式的查找条：
 *   Ctrl+F（Mac ⌘F）在页面任意处唤出（工作台编辑器里不抢，Monaco 有自己的查找）；已开着再按就选中输入框里的字。
 *   命中用 CSS Custom Highlight API 高亮（不改消息 DOM、不往消息里加节点），当前那条换一种颜色并滚到视口中间；
 *   Enter 下一条、Shift+Enter 上一条，到头回绕；Esc 或 × 关闭、清掉高亮、焦点还回去；
 *   没有命中时计数位写「无匹配」（role=status，读屏会播报）。
 * 只查对话区已经画出来的消息正文（.chat-thread .chat-text）；更早的历史要先点顶上的「更早的消息」载入。
 * 内容变了（回答流进来、换会话）跟着 pinkie:run-view / pinkie:session-selected 重算，
 * 不自己开定时器或 DOM 观察器，不挂全局命名空间，所有外部依赖经 createMetreFind(deps) 显式注入。
 * 其他五个模式一个字不动：不拦按键、不建节点，原生过滤搜索照旧。样式在 metre-find.css。 */

export const THREAD = ".chat-thread";
export const SCOPE = ".chat-thread .chat-text";
export const BAR = ".pk-metre-find";
export const EDITOR =
  ".monaco-editor, .monaco-diff-editor, .cm-editor, .pk-wb, .pk-wb-host, [data-workbench-editor]";
export const HL = "pk-metre-find";
export const HL_CUR = "pk-metre-find-current";
export const MAX = 1000; // 再多就只标前 1000 处，计数写成「n/1000+」
export const SKIP = /^(SCRIPT|STYLE|TEMPLATE)$/;

const svg = (d: string): string =>
  `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

export const ICON = Object.freeze({
  prev: svg("M4 10l4-4 4 4"),
  next: svg("M4 6l4 4 4-4"),
  close: svg("M4.5 4.5l7 7M11.5 4.5l-7 7"),
});

export type MetreMatch = [number, number];

export interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
}

export interface MetreFindDeps {
  doc: Document;
  win: Window;
  raf: (callback: () => void) => ReturnType<typeof setTimeout>;
  highlights?: () => HighlightRegistryLike | null;
  makeHighlight?: (...ranges: Range[]) => unknown;
  getSelection?: () => Selection | null;
  innerWidth?: () => number;
}

export interface MetreFindState {
  open: boolean;
  query: string;
  total: number;
  current: number;
  label: string | null;
}

export interface MetreFind {
  open(): boolean;
  close(): boolean;
  step(dir: number): boolean;
  refresh(): void;
  state(): MetreFindState;
  paint(): void;
  attach(): void;
  detach(): void;
}

// ---------- 纯函数：text 里 query 出现的位置（不分大小写、不重叠），[[起, 止), …] ----------
// 转小写后长度变了（个别字母）就退回原样比，免得位置对不上。
export function fold(s: string): string {
  const low = s.toLowerCase();
  return low.length === s.length ? low : s;
}

export function positions(text: string, query: string): MetreMatch[] {
  const q = fold(String(query ?? ""));
  const out: MetreMatch[] = [];
  if (!q.trim()) {
    return out;
  }
  const hay = fold(String(text ?? ""));
  for (let at = hay.indexOf(q); at >= 0 && out.length < MAX; at = hay.indexOf(q, at + q.length)) {
    out.push([at, at + q.length]);
  }
  return out;
}

// ---------- 在对话区里找：每块正文的文本节点连起来找，命中可以跨节点（**粗体**、`代码` 拆开的字也算） ----------
export function textNodes(node: Node, out: Text[] = []): Text[] {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      const text = child as Text;
      if (text.data) {
        out.push(text);
      }
    } else if (child.nodeType === 1 && !SKIP.test((child as Element).tagName || "")) {
      textNodes(child, out);
    }
  }
  return out;
}

export function collect(q: string, doc: Document): Range[] {
  const found: Range[] = [];
  for (const block of Array.from(doc.querySelectorAll(SCOPE))) {
    const nodes = textNodes(block);
    if (!nodes.length) {
      continue;
    }
    const starts: number[] = [];
    let text = "";
    for (const n of nodes) {
      starts.push(text.length);
      text += n.data;
    }
    // 起点落在「从它开始」的节点里；终点可以停在前一个节点的末尾。
    const at = (pos: number, end: boolean): [Node, number] => {
      let i = nodes.length - 1;
      while (i > 0 && (end ? (starts[i] ?? 0) >= pos : (starts[i] ?? 0) > pos)) {
        i -= 1;
      }
      return [nodes[i] as Node, pos - (starts[i] ?? 0)];
    };
    for (const [s, e] of positions(text, q)) {
      if (found.length >= MAX) {
        return found;
      }
      const range = doc.createRange();
      range.setStart(...at(s, false));
      range.setEnd(...at(e, true));
      found.push(range);
    }
  }
  return found;
}
// ---------- 状态与画面 ----------
const defaultHighlights = (): HighlightRegistryLike | null => {
  const g = globalThis as {
    CSS?: { highlights?: HighlightRegistryLike };
    Highlight?: unknown;
  };
  return g.CSS?.highlights && typeof g.Highlight === "function" ? g.CSS.highlights : null;
};
const defaultMakeHighlight = (...ranges: Range[]): unknown => {
  const ctor = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  return ctor ? new ctor(...ranges) : null;
};
const closestOf = (target: EventTarget | null, selector: string): Element | null => {
  const el = target as Element | null;
  return el?.closest?.(selector) ?? null;
};

export function createMetreFind(deps: MetreFindDeps): MetreFind {
  const { doc, win, raf } = deps;
  const highlights = deps.highlights ?? defaultHighlights;
  const makeHighlight = deps.makeHighlight ?? defaultMakeHighlight;
  const getSelection = deps.getSelection ?? (() => win.getSelection?.() ?? null);
  const innerWidth = deps.innerWidth ?? (() => win.innerWidth || 0);
  const isMetre = (): boolean => doc.documentElement?.getAttribute("data-laolao-mode") === "metre";

  let bar: HTMLDivElement | null = null;
  let input: HTMLInputElement | null = null;
  let count: HTMLSpanElement | null = null;
  let prevBtn: HTMLButtonElement | null = null;
  let nextBtn: HTMLButtonElement | null = null;
  let matches: Range[] = [];
  let current = -1;
  let fallback: ((selection: Selection) => Range | null) | undefined;
  let query = "";
  let returnTo: Element | null = null;
  let frame: ReturnType<typeof setTimeout> | 0 = 0;

  const registry = (): HighlightRegistryLike | null => highlights();
  function clearMarks(): void {
    fallback = undefined;
    const reg = registry();
    reg?.delete(HL);
    reg?.delete(HL_CUR);
  }

  function paint(passive = false): void {
    const previous = fallback;
    fallback = undefined;
    const reg = registry();
    const hit = matches[current] || null;
    if (reg) {
      const rest = matches.filter((_, i) => i !== current);
      if (rest.length) {
        reg.set(HL, makeHighlight(...rest));
      } else {
        reg.delete(HL);
      }
      if (hit) {
        reg.set(HL_CUR, makeHighlight(hit));
      } else {
        reg.delete(HL_CUR);
      }
    } else if (hit || previous) {
      // 旧内核用选区代替高亮。后台刷新不抢走重选的文字或光标；无命中只撤回自己留下的范围。
      try {
        const sel = getSelection();
        const owned = sel && previous?.(sel);
        if (sel && hit && (!passive || owned || !sel.rangeCount || sel.anchorNode === input)) {
          sel.removeAllRanges?.();
          sel.addRange?.(hit);
          const mirror = hit.cloneRange?.(); // 跟随正文重绘，不跟随用户改动原 Range。
          fallback = (selection) =>
            selection === sel &&
            selection.rangeCount === 1 &&
            selection.getRangeAt(0) === hit &&
            hit.startContainer === mirror?.startContainer &&
            hit.startOffset === mirror?.startOffset &&
            hit.endContainer === mirror?.endContainer &&
            hit.endOffset === mirror?.endOffset
              ? hit
              : null;
        } else if (!hit && owned && !owned.collapsed) {
          sel?.removeRange(owned);
        }
      } catch {
        // 选区不可用时忽略。
      }
    }
    if (!bar || !count || !prevBtn || !nextBtn || !input) {
      return;
    }
    const has = matches.length > 0;
    const asked = Boolean(query.trim());
    count.textContent = has
      ? `${current + 1}/${matches.length}${matches.length >= MAX ? "+" : ""}`
      : asked
        ? "无匹配"
        : "";
    bar.dataset.state = has ? "hit" : asked ? "none" : "";
    prevBtn.disabled = !has;
    nextBtn.disabled = !has;
    input.setAttribute("aria-invalid", String(asked && !has));
  }

  function reveal(): void {
    const node = matches[current]?.startContainer;
    const host = node?.nodeType === 3 ? node.parentElement : (node as Element | null);
    host?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }

  // 新查一个词时从「第一处没在视口上方」的命中开始（浏览器查找也这样），不从头跳回最早那条。
  function firstVisible(): number {
    const top = doc.querySelector(THREAD)?.getBoundingClientRect?.().top ?? 0;
    const i = matches.findIndex((r) => (r.getBoundingClientRect?.().bottom ?? 0) > top);
    return Math.max(0, i);
  }

  function run(fresh: boolean): void {
    matches = query.trim() ? collect(query, doc) : [];
    if (!matches.length) {
      current = -1;
    } else if (fresh) {
      current = firstVisible();
    } else {
      current = Math.min(Math.max(current, 0), matches.length - 1);
    }
    paint(!fresh);
    if (fresh && current >= 0) {
      reveal();
    }
  }

  function step(dir: number): boolean {
    if (matches.some((r) => r.startContainer && r.startContainer.isConnected === false)) {
      run(false); // 原生重画过，旧范围作废
    }
    if (!matches.length) {
      return false;
    }
    current = (current + dir + matches.length) % matches.length;
    paint();
    reveal();
    return true;
  }
  // ---------- 查找条 ----------
  function button(act: string, label: string, icon: string): HTMLButtonElement {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "pk-metre-find__btn";
    b.dataset.find = act;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = icon;
    return b;
  }

  function build(): void {
    bar = doc.createElement("div");
    bar.className = "pk-metre-find";
    bar.hidden = true;
    bar.setAttribute("role", "search");
    bar.setAttribute("aria-label", "在会话中查找");
    input = doc.createElement("input");
    input.type = "text";
    input.className = "pk-metre-find__input";
    input.placeholder = "在会话中查找";
    input.spellcheck = false;
    input.setAttribute("aria-label", "在会话中查找");
    input.setAttribute("autocomplete", "off");
    count = doc.createElement("span");
    count.className = "pk-metre-find__count";
    count.setAttribute("role", "status");
    count.setAttribute("aria-live", "polite");
    prevBtn = button("prev", "上一条（Shift+Enter）", ICON.prev);
    nextBtn = button("next", "下一条（Enter）", ICON.next);
    const closeBtn = button("close", "关闭查找（Esc）", ICON.close);
    bar.append(input, count, prevBtn, nextBtn, closeBtn);
    input.addEventListener("input", () => {
      query = input?.value ?? "";
      run(true);
    });
    input.addEventListener("keydown", (event) => {
      // keyCode 229 是部分内核里 IME 组字时的标记，保留这条老判定。
      // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
      if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") {
        return;
      }
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    });
    bar.addEventListener("click", (event) => {
      const b = closestOf(event.target, "[data-find]") as HTMLButtonElement | null;
      if (!b || b.disabled) {
        return;
      }
      event.preventDefault();
      if (b.dataset.find === "close") {
        close();
        return;
      }
      step(b.dataset.find === "prev" ? -1 : 1);
      input?.focus();
    });
    doc.body.append(bar);
  }

  // 贴在对话区右上角（fixed，不进原生模板管的节点，原生重画碰不到它）。
  function place(): void {
    const r = doc.querySelector(THREAD)?.getBoundingClientRect?.();
    if (!bar || !r) {
      return;
    }
    bar.style.top = `${Math.round(Math.max(r.top, 0) + 8)}px`;
    bar.style.right = `${Math.round(Math.max(innerWidth() - r.right, 0) + 16)}px`;
  }

  function open(): boolean {
    if (!isMetre()) {
      return false;
    }
    if (!bar) {
      build();
    }
    if (bar && bar.hidden) {
      const active = doc.activeElement;
      returnTo = active && !closestOf(active, BAR) ? active : null;
      // 先选中了一小段字再按 Ctrl+F：拿它当查找词（浏览器也这样）。
      const picked = String(getSelection()?.toString?.() || "").trim();
      if (picked && picked.length <= 200 && !/\n/.test(picked) && input) {
        input.value = picked;
      }
      bar.hidden = false;
    }
    place();
    query = input?.value ?? "";
    input?.focus();
    input?.select?.();
    run(true);
    return true;
  }

  function close(): boolean {
    if (!bar || bar.hidden) {
      return false;
    }
    bar.hidden = true;
    matches = [];
    current = -1;
    clearMarks();
    const back = returnTo as (Element & { focus?: () => void }) | null;
    returnTo = null;
    if (back && back.isConnected !== false && typeof back.focus === "function") {
      back.focus();
    }
    return true;
  }
  // ---------- 按键：window 捕获阶段，先于原生 section.card.chat 的过滤搜索和 laolao-sidebar 的 Esc ----------
  const isFindKey = (e: KeyboardEvent): boolean =>
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    !e.altKey &&
    (e.code === "KeyF" || String(e.key || "").toLowerCase() === "f");

  function onKey(event: KeyboardEvent): void {
    // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Escape" && bar && !bar.hidden && closestOf(event.target, BAR)) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (
      !isMetre() ||
      !isFindKey(event) ||
      closestOf(event.target, EDITOR) ||
      !doc.querySelector(THREAD)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    open();
  }

  const refreshNow = (): void => {
    if (bar && !bar.hidden) {
      run(false);
    }
  };

  function scheduleRefresh(): void {
    if (!bar || bar.hidden || frame) {
      return;
    }
    frame = raf(() => {
      frame = 0;
      if (!isMetre()) {
        close();
        return;
      }
      place();
      run(false);
    });
  }

  function onModeChange(): void {
    if (!isMetre()) {
      close();
    }
  }

  function onResize(): void {
    if (bar && !bar.hidden) {
      place();
    }
  }

  const state = (): MetreFindState => ({
    open: Boolean(bar && !bar.hidden),
    query,
    total: matches.length,
    current,
    label: count ? count.textContent : null,
  });

  let attached = false;
  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    win.addEventListener("keydown", onKey as EventListener, true);
    win.addEventListener("pinkie:run-view", scheduleRefresh);
    win.addEventListener("pinkie:session-selected", scheduleRefresh);
    win.addEventListener("laolao:modechange", onModeChange);
    win.addEventListener("resize", onResize);
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("keydown", onKey as EventListener, true);
    win.removeEventListener("pinkie:run-view", scheduleRefresh);
    win.removeEventListener("pinkie:session-selected", scheduleRefresh);
    win.removeEventListener("laolao:modechange", onModeChange);
    win.removeEventListener("resize", onResize);
  }

  return {
    open,
    close,
    step,
    refresh: refreshNow,
    state,
    paint,
    attach,
    detach,
  };
}
