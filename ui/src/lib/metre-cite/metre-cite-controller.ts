/**
 * Metre 网页来源的角标和引用卡（M13），从 laolao-metre-cite.js 迁来的 DOM 部分。
 *
 * 共用的 laolao-session-tools.js 已经把回答里的 [n] 换成 `.pinkie-cite` 角标、在回答下面列出
 * `.pinkie-sources` 来源行。这里只在 Metre 里补三件事，其他模式一个字不动：
 *   1. 编号按这一轮工具结果出现的先后排（{@link sourcesFor}），角标的 href / aria-label 跟着改。
 *   2. 悬停或键盘聚焦角标 / 来源，弹一张引用卡：网站、标题、摘要。
 *   3. 来源行换成 Metre 的签条；点了交给应用内浏览器（没有就系统浏览器，纯网页开新标签页）。
 * 只读本会话的历史（pane.state.chatMessages），不调网关、不加定时器、不新增观察器
 * （走注入进来的共用 domWatch）。离开 Metre 时改过的地方原样换回。
 *
 * 和原注入的差别只有一处：找历史条目用 `historyItemForDomId`（checkpoint-helpers.ts，
 * laolao-message-actions.js `historyItem` 的逐行移植），不再读 `window.__pinkieMessageActions`。
 * 模块加载零副作用：不调用 `start()` 不挂任何监听器。
 */
import {
  historyItemForDomId,
  type CheckpointHistoryItem,
} from "../../pages/chat/checkpoint-helpers.ts";
import {
  parseResult,
  sourceLabel,
  sourcesFor,
  sourcesRowLabel,
  type HistoryItem,
  type Source,
} from "./metre-cite.ts";

/** The slice of the shared `Pinkie.domWatch` this module uses. */
export interface MetreCiteDomWatch {
  watch: (
    selector: string,
    handler: () => void,
    options?: { immediate?: boolean },
  ) => { disconnect: () => void } | void;
}

export interface MetreCiteDeps {
  doc: Document;
  win: Window;
  /** Resolved when `start()` runs (the shared observer may install later than this module). */
  readonly domWatch?: MetreCiteDomWatch;
}

export type OpenTarget = "app-browser" | "system-browser" | "tab";

export interface MetreCite {
  start: () => void;
  stop: () => void;
  /** {@link sourcesFor} with the per-entry parse cache. */
  sourcesFor: (history: readonly HistoryItem[], index: number) => Source[];
  /** Schedules one repaint on the next animation frame. */
  paint: () => void;
  openUrl: (url: string) => OpenTarget;
  readonly card: HTMLElement | null;
}

type ChatItem = HistoryItem & Record<string, unknown>;

interface NativeBridges {
  webkit?: {
    messageHandlers?: { laolaoBrowserWorkspace?: { postMessage: (message: unknown) => void } };
  };
  pywebview?: {
    api?: {
      browser_workspace?: (request: { action: string; url: string }) => void;
      open_external?: (url: string) => void;
    };
  };
}

export const CITE_WATCH_SELECTOR = ".pinkie-sources, .pinkie-cite, .pk-mcite-row, #pk-mcite-card";
const CARD_ID = "pk-mcite-card";

export function createMetreCite(deps: MetreCiteDeps): MetreCite {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const reduced = () =>
    root.hasAttribute("data-pinkie-reduce-motion") ||
    Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };
  const pane = () =>
    (doc.querySelector("openclaw-chat-pane[active]") ?? doc.querySelector("openclaw-chat-pane")) as
      | (Element & { state?: { chatMessages?: unknown } })
      | null;

  // ---------- 来源：历史条目不变，解析一次就够（流式输出时每帧都会重画） ----------
  const parsedResults = new WeakMap<HistoryItem, readonly Source[]>();
  const fromResult = (item: HistoryItem): readonly Source[] => {
    let found = parsedResults.get(item);
    if (!found) {
      found = parseResult(item);
      parsedResults.set(item, found);
    }
    return found;
  };
  const sourcesForTurn = (history: readonly HistoryItem[], index: number) =>
    sourcesFor(history, index, fromResult);

  // ---------- 改角标和来源行（离开 Metre 时换回） ----------
  let groupSources = new WeakMap<Element, Source[]>();
  function groupIndex(group: Element, history: readonly ChatItem[]): number {
    const bubbles = group.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]");
    const last = bubbles[bubbles.length - 1];
    const item = last
      ? historyItemForDomId(last.dataset.messageId, history as readonly CheckpointHistoryItem[])
      : null;
    return item ? history.indexOf(item as ChatItem) : -1;
  }
  function fixCite(cite: HTMLElement, sources: readonly Source[]): void {
    const n = Number(cite.dataset.pkCiteN || (cite.textContent ?? "").trim());
    const source = sources[n - 1];
    if (!source) {
      return;
    }
    if (!cite.hasAttribute("data-pk-cite-href")) {
      cite.dataset.pkCiteHref = cite.getAttribute("href") || "";
      cite.dataset.pkCiteLabel = cite.getAttribute("aria-label") || "";
    }
    // 只在值真的变了时才写：共用观察器连属性变化也看，写同样的值也会再触发一次重画，转成死循环。
    if (cite.dataset.pkCiteN !== String(n)) {
      cite.dataset.pkCiteN = String(n);
    }
    if (cite.getAttribute("href") !== source.url) {
      cite.setAttribute("href", source.url);
    }
    const label = sourceLabel(n, source);
    if (cite.getAttribute("aria-label") !== label) {
      cite.setAttribute("aria-label", label);
    }
  }
  function buildRow(row: HTMLElement, sources: readonly Source[]): void {
    const active = doc.activeElement;
    const cardWasOpen = active === cardFor;
    const focusedUrl =
      active?.parentElement === row && active.matches(".pk-mcite-chip")
        ? active.getAttribute("href")
        : null;
    row.textContent = "";
    row.classList.add("pk-mcite-row");
    row.setAttribute("role", "list");
    row.setAttribute("aria-label", sourcesRowLabel(sources.length));
    row.append(el("span", "pinkie-sources__label pk-mcite-row__label", "Sources"));
    sources.forEach((source, i) => {
      const chip = el("a", "pinkie-sources__item pk-mcite-chip");
      chip.href = source.url;
      chip.setAttribute("role", "listitem");
      chip.dataset.pkCiteN = String(i + 1);
      chip.setAttribute("aria-label", sourceLabel(i + 1, source));
      chip.append(
        el("span", "pk-mcite-chip__n", String(i + 1)),
        el("span", "pk-mcite-chip__title", source.title || source.host),
      );
      if (source.title) {
        chip.append(el("span", "pk-mcite-chip__host", source.host));
      }
      row.append(chip);
      if (focusedUrl === source.url && doc.activeElement === doc.body) {
        silentFocus = cardWasOpen ? null : chip;
        chip.focus({ preventScroll: true });
        silentFocus = null;
      }
    });
  }
  function paintNow(): void {
    groupSources = new WeakMap(); // 只允许当前帧仍能找到来源的分组显示卡片。
    const p = pane();
    const history = p?.state?.chatMessages;
    if (!p || !Array.isArray(history) || !history.length) {
      hideCard();
      return;
    }
    const items = history as readonly ChatItem[];
    for (const group of p.querySelectorAll(".chat-group.assistant")) {
      const row = group.querySelector<HTMLElement>(".pinkie-sources");
      const cites = group.querySelectorAll<HTMLElement>(".chat-bubble .pinkie-cite");
      if (!row && !cites.length) {
        continue;
      }
      const index = groupIndex(group, items);
      if (index < 0) {
        continue;
      }
      const sources = sourcesForTurn(items, index);
      if (!sources.length) {
        continue;
      }
      groupSources.set(group, sources);
      for (const cite of cites) {
        fixCite(cite, sources);
      }
      const signature = sources.map((source) => source.url + "\u0001" + source.title).join("|");
      if (row && row.dataset.pkCite !== signature) {
        row.dataset.pkCite = signature;
        buildRow(row, sources);
      }
    }
    if (cardFor) {
      showCard(cardFor);
    }
  }
  function restore(): void {
    hideCard();
    for (const cite of doc.querySelectorAll<HTMLElement>(".pinkie-cite[data-pk-cite-href]")) {
      cite.setAttribute("href", cite.dataset.pkCiteHref ?? "");
      if (cite.dataset.pkCiteLabel) {
        cite.setAttribute("aria-label", cite.dataset.pkCiteLabel);
      } else {
        cite.removeAttribute("aria-label");
      }
      delete cite.dataset.pkCiteHref;
      delete cite.dataset.pkCiteLabel;
      delete cite.dataset.pkCiteN;
    }
    // 来源行整行拿掉，并清掉共用模块的签名，它下一次重画时按原样重建。
    for (const row of doc.querySelectorAll(".pk-mcite-row")) {
      const group = row.closest<HTMLElement>(".chat-group");
      if (group) {
        delete group.dataset.pinkieSources;
      }
      row.remove();
    }
  }

  // ---------- 引用卡 ----------
  let card: HTMLElement | null = null;
  let cardFor: HTMLElement | null = null;
  let silentFocus: HTMLElement | null = null;
  let cardSignature = "";
  let ownsDescription = false;
  const descriptions = (anchor: HTMLElement): string[] =>
    anchor.getAttribute("aria-describedby")?.match(/\S+/g) ?? [];
  function lookup(anchor: HTMLElement): { n: number; source: Source } | null {
    const group = anchor.closest(".chat-group.assistant");
    const n = Number(anchor.dataset.pkCiteN || 0);
    const source = group && n ? groupSources.get(group)?.[n - 1] : undefined;
    return source ? { n, source } : null;
  }
  function hideCard(): void {
    card?.remove();
    card = null;
    if (cardFor && ownsDescription) {
      const ids = descriptions(cardFor);
      if (ids.includes(CARD_ID)) {
        const rest = ids.filter((id) => id !== CARD_ID);
        if (rest.length) {
          cardFor.setAttribute("aria-describedby", rest.join(" "));
        } else {
          cardFor.removeAttribute("aria-describedby");
        }
      }
    }
    ownsDescription = false;
    cardFor = null;
  }
  function showCard(anchor: HTMLElement): void {
    const info = lookup(anchor);
    const signature = JSON.stringify(info);
    if (anchor === cardFor && card?.isConnected && signature === cardSignature) {
      return;
    }
    hideCard();
    if (!info) {
      return;
    }
    const { n, source } = info;
    const next = el("div", "pk-mcite-card");
    next.id = CARD_ID;
    // 不设 role="tooltip"：Metre 皮肤给所有 tooltip 铺反色（强制覆盖），卡片标题会和底同色消失。角标的 aria-describedby 照样指到这里。
    if (reduced()) {
      next.dataset.still = "1";
    }
    const head = el("div", "pk-mcite-card__head");
    head.append(
      el("span", "pk-mcite-card__n", String(n)),
      el("span", "pk-mcite-card__host", source.host),
    );
    next.append(head);
    if (source.title) {
      next.append(el("div", "pk-mcite-card__title", source.title));
    }
    if (source.snippet) {
      next.append(el("p", "pk-mcite-card__snippet", source.snippet));
    }
    next.append(el("div", "pk-mcite-card__foot", "点一下打开原网页"));
    doc.body.append(next);
    card = next;
    cardFor = anchor;
    cardSignature = signature;
    const ids = descriptions(anchor);
    ownsDescription = !ids.includes(CARD_ID);
    if (ownsDescription) {
      anchor.setAttribute("aria-describedby", [...ids, CARD_ID].join(" "));
    }
    const a = anchor.getBoundingClientRect();
    const c = next.getBoundingClientRect();
    const gap = 8;
    const margin = 8;
    const below =
      a.bottom + gap + c.height <= win.innerHeight - margin || a.top - gap - c.height < margin;
    const top = below ? a.bottom + gap : a.top - gap - c.height;
    const left = Math.min(
      Math.max(margin, a.left + a.width / 2 - c.width / 2),
      win.innerWidth - margin - c.width,
    );
    next.style.left = Math.round(left) + "px";
    next.style.top = Math.round(Math.max(margin, top)) + "px";
    next.dataset.side = below ? "below" : "above";
  }
  const anchorOf = (target: EventTarget | null): HTMLElement | null =>
    isMetre()
      ? ((target as Element | null)?.closest?.<HTMLElement>(
          ".pinkie-cite[data-pk-cite-n], .pk-mcite-chip",
        ) ?? null)
      : null;

  // ---------- 打开来源 ----------
  // 和 laolao-link-viewer.js 走同一条路：Mac 的应用内浏览器，Windows 的应用内浏览器或系统浏览器；都没有（纯网页）就开新标签页。
  function openUrl(url: string): OpenTarget {
    const bridges = win as unknown as NativeBridges;
    const mac = bridges.webkit?.messageHandlers?.laolaoBrowserWorkspace;
    if (mac) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WKWebView message handler, not window.postMessage: no targetOrigin.
      mac.postMessage({ action: "open", url });
      return "app-browser";
    }
    const api = bridges.pywebview?.api;
    if (root.dataset.pinkiePlatform === "windows") {
      if (typeof api?.browser_workspace === "function") {
        api.browser_workspace({ action: "open", url });
        return "app-browser";
      }
      if (typeof api?.open_external === "function") {
        api.open_external(url);
        return "system-browser";
      }
    }
    win.open(url, "_blank", "noopener");
    return "tab";
  }

  // ---------- 什么时候重画 ----------
  let frame = 0;
  const tick = () => {
    frame = 0;
    if (isMetre()) {
      paintNow();
    } else if (card || doc.querySelector(".pk-mcite-row, .pinkie-cite[data-pk-cite-href]")) {
      restore();
    }
  };
  const schedule = () => {
    if (!frame) {
      frame = win.requestAnimationFrame(tick);
    }
  };

  // ---------- 监听 ----------
  const onPointerOver = (event: Event) => {
    const anchor = anchorOf(event.target);
    if (anchor) {
      showCard(anchor);
    }
  };
  const onPointerOut = (event: Event) => {
    const related = (event as PointerEvent).relatedTarget as Node | null;
    if (cardFor && cardFor.contains(event.target as Node | null) && !cardFor.contains(related)) {
      hideCard();
    }
  };
  const onFocusIn = (event: Event) => {
    if (event.target === silentFocus) {
      return;
    }
    const anchor = anchorOf(event.target);
    if (anchor) {
      showCard(anchor);
    } else if (cardFor) {
      hideCard();
    }
  };
  const onFocusOut = (event: Event) => {
    if (cardFor && event.target === cardFor) {
      hideCard();
    }
  };
  const onKeyDown = (event: Event) => {
    if ((event as KeyboardEvent).key === "Escape" && card) {
      hideCard();
      event.stopPropagation();
    }
  };
  const onScroll = () => {
    if (card) {
      hideCard();
    }
  };
  // 角标在回答正文里，链接预览模块已经接管点击；来源行在正文外面，这里接住，免得整页被导航走。
  const onClick = (event: Event) => {
    const mouse = event as MouseEvent;
    if (
      mouse.button !== 0 ||
      mouse.metaKey ||
      mouse.ctrlKey ||
      mouse.shiftKey ||
      mouse.altKey ||
      !isMetre()
    ) {
      return;
    }
    const chip = (event.target as Element | null)?.closest?.<HTMLAnchorElement>(
      ".pk-mcite-chip[href]",
    );
    if (!chip) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    hideCard();
    openUrl(chip.href);
  };
  const onSessionSelected = () => {
    hideCard();
    schedule();
  };

  const docListeners: [string, (event: Event) => void][] = [
    ["pointerover", onPointerOver],
    ["pointerout", onPointerOut],
    ["focusin", onFocusIn],
    ["focusout", onFocusOut],
    ["keydown", onKeyDown],
    ["scroll", onScroll],
    ["click", onClick],
  ];
  const winListeners: [string, (event: Event) => void][] = [
    ["resize", onScroll],
    ["laolao:modechange", schedule],
    ["pinkie:session-selected", onSessionSelected],
  ];
  let started = false;
  let watchHandle: { disconnect: () => void } | null = null;

  return {
    start() {
      if (started) {
        return;
      }
      started = true;
      for (const [type, listener] of docListeners) {
        doc.addEventListener(type, listener, true);
      }
      for (const [type, listener] of winListeners) {
        win.addEventListener(type, listener);
      }
      watchHandle =
        deps.domWatch?.watch(CITE_WATCH_SELECTOR, schedule, { immediate: true }) || null;
    },
    stop() {
      if (!started) {
        return;
      }
      started = false;
      for (const [type, listener] of docListeners) {
        doc.removeEventListener(type, listener, true);
      }
      for (const [type, listener] of winListeners) {
        win.removeEventListener(type, listener);
      }
      watchHandle?.disconnect();
      watchHandle = null;
      if (frame) {
        win.cancelAnimationFrame(frame);
        frame = 0;
      }
      hideCard();
    },
    sourcesFor: sourcesForTurn,
    paint: schedule,
    openUrl,
    get card() {
      return card;
    },
  };
}
