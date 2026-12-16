/**
 * Native Local Learning Bookshelf & Companion Reader controller
 * (migrated from `laolao-learning-library.js`).
 *
 * Manages local PDF/EPUB/clipped-article bookshelf drawer, full-text search,
 * companion split reader, NFKC quote highlighting, chapter companion prompts,
 * and debounced reading-progress sync. Zero `MutationObserver`, zero `window.__*`.
 */

export interface LearningLibraryBook {
  id: string;
  title: string;
  type: "pdf" | "epub" | "article" | string;
  author?: string;
  bytes?: number;
  locations: number;
  lastOpenedAt?: number;
  sourceURL?: string;
  fetchedAt?: number;
  outline?: Array<{ location: number; title?: string }>;
  progress?: { location?: number; zoom?: number; scroll?: number };
}

export interface LearningLibraryLocation {
  location: number;
  label: string;
}

export interface LearningLibrarySearchHit {
  id: string;
  title: string;
  location: number;
  label: string;
  excerpt: string;
}

export interface LearningLibrarySelectionSource {
  id: string;
  title: string;
  location: number;
  label: string;
  quote: string;
}

export interface LearningLibraryOptions {
  gwRequest?: <T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<T>;
  getSessionKey?: () => string;
  icon?: (name: string, opts?: { size?: string }) => HTMLElement | null;
  acquireReaderContext?: () => false | { host: Element | null; release: () => void } | undefined;
  document?: Document;
  window?: Window;
  randomId?: () => string;
}

export interface LearningLibraryController {
  shelf: () => Promise<void>;
  closeShelf: () => void;
  open: (id: string, anchor?: { location?: number; quote?: string }) => Promise<unknown>;
  closeReader: () => void;
  go: (location: number, quote?: string, scroll?: number) => Promise<void>;
  highlight: (quote: string) => boolean;
  selectionSource: (selected: {
    anchor?: Element | null;
    text: string;
  }) => LearningLibrarySelectionSource | null;
  saveSelection: (selected: { anchor?: Element | null; text: string }) => Promise<unknown>;
  askSelection: (selected: { anchor?: Element | null; text: string }) => Promise<void>;
  reconcile: () => void;
  destroy: () => void;
}

export function formatLibraryBookTypeLabel(type: string): string {
  return (
    ({ pdf: "PDF 教材", epub: "EPUB 电子书", article: "网页剪藏" } as Record<string, string>)[
      type
    ] ?? type
  );
}

export function formatLibraryAuthorLabel(author: unknown): string {
  const displayLimit = 80;
  const label = String(author ?? "")
    .split(/,|https?:\/\//)[0]
    .trim();
  const beforeCut = label.charCodeAt(displayLimit - 1);
  const afterCut = label.charCodeAt(displayLimit);
  // If the display cap bisects a Unicode character, omit the whole character.
  const cutsPair =
    beforeCut >= 0xd800 && beforeCut <= 0xdbff && afterCut >= 0xdc00 && afterCut <= 0xdfff;
  return label.slice(0, cutsPair ? displayLimit - 1 : displayLimit);
}

export function computeLibraryChapterRange(
  book: Pick<LearningLibraryBook, "type" | "locations" | "outline">,
  location: number,
): { start: number; end: number } {
  if (book.type !== "pdf") {
    return { start: location, end: location };
  }
  const entries = book.outline ?? [];
  const current = [...entries].toReversed().find((x) => x.location <= location);
  const next = entries.find((x) => x.location > location);
  const start = current?.location ?? location;
  return {
    start,
    end: Math.min(book.locations, next ? next.location - 1 : start + 4, start + 39),
  };
}

export function encodeLibraryBytesBase64(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(raw);
}

export function createLearningLibraryController(
  options: LearningLibraryOptions = {},
): LearningLibraryController {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const randomId =
    options.randomId ??
    (() =>
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const state: {
    drawer: HTMLElement | null;
    reader: HTMLElement | null;
    split: Element | null;
    deskHost: Element | null;
    heavyRelease: (() => void) | null;
    book: LearningLibraryBook | null;
    locations: LearningLibraryLocation[];
    location: number;
    zoom: number;
    quote: string;
    renderTicket: number;
    openTicket: number;
    searchTicket: number;
    query: string;
    books: LearningLibraryBook[];
    busy: boolean;
    progressTimer: ReturnType<typeof setTimeout> | undefined;
    noticeTimer: ReturnType<typeof setTimeout> | undefined;
    session: string;
  } = {
    drawer: null,
    reader: null,
    split: null,
    deskHost: null,
    heavyRelease: null,
    book: null,
    locations: [],
    location: 1,
    zoom: 1,
    quote: "",
    renderTicket: 0,
    openTicket: 0,
    searchTicket: 0,
    query: "",
    books: [],
    busy: false,
    progressTimer: undefined,
    noticeTimer: undefined,
    session: "",
  };

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const button = (label: string, action: (e: MouseEvent) => void, cls = ""): HTMLButtonElement => {
    const b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  };

  const getSession = (): string => options.getSessionKey?.() ?? "";
  const isLearning = (): boolean => {
    const mode = doc.documentElement.dataset.laolaoMode;
    return mode ? mode === "learning" : getSession().startsWith("agent:learning:");
  };

  const rpc = <T = Record<string, unknown>>(
    suffix: string,
    params: Record<string, unknown> = {},
    timeoutMs = 20_000,
  ): Promise<T> => {
    if (!options.gwRequest) {
      return Promise.reject(new Error("学习资料库正在连接，请稍后再试"));
    }
    return options.gwRequest<T>(
      `pinkie.learning.library.${suffix}`,
      { ...params, sessionKey: getSession() },
      timeoutMs,
    );
  };

  const notice = (text: string, error = false): void => {
    const status = state.drawer?.querySelector<HTMLElement>(".pinkie-library__status");
    if (status) {
      status.textContent = text;
      status.dataset.error = error ? "1" : "0";
    }
    let toast = doc.querySelector<HTMLElement>(".laolao-learning-toast");
    if (!toast) {
      toast = el("div", "laolao-learning-toast");
      toast.setAttribute("role", "status");
      doc.body.append(toast);
    }
    toast.textContent = text;
    toast.dataset.error = error ? "1" : "0";
    toast.classList.add("is-visible");
    if (state.noticeTimer !== undefined) {
      clearTimeout(state.noticeTimer);
    }
    state.noticeTimer = setTimeout(() => toast.classList.remove("is-visible"), 2800);
  };

  const xMark = (b: HTMLButtonElement): HTMLButtonElement => {
    const mark = options.icon?.("x", { size: "sm" });
    if (mark) {
      b.textContent = "";
      b.append(mark);
    }
    return b;
  };

  function closeShelf(): void {
    if (state.drawer) {
      state.drawer.hidden = true;
      state.drawer.inert = true;
    }
  }

  async function loadShelf(): Promise<void> {
    if (!state.drawer || state.drawer.hidden) {
      return;
    }
    const ticket = ++state.searchTicket;
    const query = state.query;
    const list = state.drawer.querySelector<HTMLElement>(".pinkie-library__list");
    const status = state.drawer.querySelector<HTMLElement>(".pinkie-library__status");
    if (!list || !status) {
      return;
    }
    status.textContent = query ? "在原文里查找…" : "正在打开书架…";
    try {
      const [catalog, found] = await Promise.all([
        rpc<{ books?: LearningLibraryBook[] }>("list", { query }),
        query
          ? rpc<{ results?: LearningLibrarySearchHit[] }>("search", { query, limit: 20 })
          : Promise.resolve({ results: [] as LearningLibrarySearchHit[] }),
      ]);
      if (ticket !== state.searchTicket) {
        return;
      }
      state.books = catalog.books ?? [];
      list.replaceChildren();
      const matches = found.results ?? [];
      status.textContent = query
        ? `${state.books.length} 份标题 · ${matches.length} 处原文`
        : `${state.books.length} 份资料 · 阅读进度自动保存`;
      for (const book of state.books) {
        const card = el("article", "pinkie-library__card");
        const openBtn = button("", () => void open(book.id), "pinkie-library__open");
        const author = formatLibraryAuthorLabel(book.author);
        openBtn.append(
          el("span", "pinkie-library__title", book.title),
          el(
            "span",
            "pinkie-library__meta",
            formatLibraryBookTypeLabel(book.type) + (author ? ` · ${author}` : ""),
          ),
        );
        card.append(openBtn);
        list.append(card);
      }
      for (const hit of matches) {
        const resultBtn = button(
          "",
          () => void open(hit.id, { location: hit.location, quote: query }),
          "pinkie-library__result",
        );
        resultBtn.append(
          el("span", "pinkie-library__title", hit.title),
          el("small", "pinkie-library__meta", hit.label),
          el("p", "", hit.excerpt),
        );
        list.append(resultBtn);
      }
      if (!state.books.length && !matches.length) {
        list.append(
          el(
            "p",
            "pinkie-library__empty",
            query
              ? "没有找到这段内容，换个关键词试试。"
              : "先放进一本 PDF、一本 EPUB，或剪藏一篇想读的文章。",
          ),
        );
      }
    } catch (error) {
      if (ticket === state.searchTicket) {
        status.textContent = error instanceof Error ? error.message : String(error);
        status.dataset.error = "1";
      }
    }
  }

  async function shelf(): Promise<void> {
    if (!isLearning()) {
      return;
    }
    if (!state.drawer) {
      const drawer = el("aside", "pinkie-library");
      drawer.setAttribute("aria-label", "学习资料库");
      const head = el("header", "pinkie-library__header");
      const heading = el("div");
      heading.append(
        el("div", "pinkie-library__eyebrow", "LEARNING LIBRARY"),
        el("h2", "", "我的资料"),
      );
      const closeBtn = xMark(button("×", closeShelf, "pinkie-library__close"));
      closeBtn.setAttribute("aria-label", "关闭资料库");
      head.append(heading, closeBtn);
      const search = el("input", "pinkie-library__search");
      search.type = "search";
      search.placeholder = "搜索书名，或正文里的中英文关键词…";
      search.setAttribute("aria-label", "搜索学习资料");
      let timer: ReturnType<typeof setTimeout> | undefined;
      search.addEventListener("input", () => {
        state.query = search.value.trim();
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        timer = setTimeout(() => void loadShelf(), 230);
      });
      const status = el("div", "pinkie-library__status", "");
      status.setAttribute("role", "status");
      const list = el("div", "pinkie-library__list");
      drawer.append(head, search, status, list);
      drawer.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          closeShelf();
          event.stopPropagation();
        }
      });
      doc.body.append(drawer);
      state.drawer = drawer;
    }
    state.drawer.hidden = false;
    state.drawer.inert = false;
    await loadShelf();
  }

  function mountReader(): void {
    const split = state.deskHost?.isConnected
      ? state.deskHost
      : doc.querySelector(".chat-split-container");
    if (!split) {
      throw new Error("聊天区还没有准备好");
    }
    if (state.reader?.isConnected && state.reader.parentElement === split) {
      return;
    }
    state.reader?.remove();
    state.split?.classList.remove("pinkie-library-layout");
    state.split = split;

    const reader = el("section", "pinkie-reader");
    reader.setAttribute("aria-label", "原文阅读器");
    const head = el("header", "pinkie-reader__header");
    const heading = el("div", "pinkie-reader__heading");
    heading.append(el("h2", "pinkie-reader__title"), el("div", "pinkie-reader__subtitle"));
    const closeBtn = xMark(button("×", closeReader));
    closeBtn.setAttribute("aria-label", "关闭阅读器");
    head.append(heading, closeBtn);

    const toolbar = el("div", "pinkie-reader__toolbar");
    const select = el("select");
    select.setAttribute("aria-label", "页码或章节");
    select.addEventListener("change", () => void go(Number(select.value)));
    const prevBtn = button("‹", () => void go(state.location - 1));
    prevBtn.setAttribute("aria-label", "上一页或章");
    const nextBtn = button("›", () => void go(state.location + 1));
    nextBtn.setAttribute("aria-label", "下一页或章");
    const zoomLabel = el("span", "pinkie-reader__zoom", "100%");
    toolbar.append(prevBtn, select, nextBtn, zoomLabel);

    const body = el("div", "pinkie-reader__body");
    const content = el("article", "pinkie-reader__content");
    content.dataset.pinkieReading = "1";
    body.append(content);
    body.addEventListener("scroll", scheduleProgress, { passive: true });

    const footer = el("footer", "pinkie-reader__footer");
    footer.append(el("span", "pinkie-reader__position"));
    reader.append(head, toolbar, body, footer);
    split.prepend(reader);
    split.classList.add("pinkie-library-layout");
    state.reader = reader;
  }

  function findQuoteRange(quote: string): Range | null {
    const root = state.reader?.querySelector(".pinkie-reader__content");
    if (!root) {
      return null;
    }
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const chars: string[] = [];
    const map: Array<{ node: Node; offset: number }> = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest(".pinkie-reader__pdf-highlight")) {
        continue;
      }
      const raw = node.textContent ?? "";
      for (let i = 0; i < raw.length; i++) {
        const normalized = raw[i].normalize("NFKC").toLowerCase();
        for (const ch of normalized) {
          if (/\s/u.test(ch)) {
            continue;
          }
          chars.push(ch);
          map.push({ node, offset: i });
        }
      }
    }
    const needle = String(quote).normalize("NFKC").toLowerCase().replace(/\s/gu, "");
    const at = chars.join("").indexOf(needle);
    if (at < 0 || !needle) {
      return null;
    }
    const start = map[at];
    const end = map[at + needle.length - 1];
    const range = doc.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset + 1);
    return range;
  }

  function highlight(quote: string): boolean {
    const root = state.reader?.querySelector(".pinkie-reader__content");
    if (!root) {
      return false;
    }
    root.querySelectorAll("mark").forEach((n) => n.replaceWith(...n.childNodes));
    const range = findQuoteRange(quote);
    if (!range) {
      notice("已回到原文位置，未能准确高亮这段文字");
      return false;
    }
    const mark = el("mark");
    mark.append(range.extractContents());
    range.insertNode(mark);
    mark.scrollIntoView?.({ block: "center", behavior: "instant" });
    return true;
  }

  async function flushProgress(): Promise<void> {
    if (!state.book || !state.reader?.isConnected || !isLearning()) {
      return;
    }
    const body = state.reader.querySelector<HTMLElement>(".pinkie-reader__body");
    const max = body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0;
    const id = state.book.id;
    try {
      const result = await rpc<{ book?: LearningLibraryBook }>("progress", {
        id,
        location: state.location,
        zoom: state.zoom,
        scroll: body && max ? body.scrollTop / max : 0,
      });
      if (state.book?.id === id && result.book) {
        state.book = result.book;
      }
    } catch (error) {
      notice(`进度暂未保存：${error instanceof Error ? error.message : String(error)}`, true);
    }
  }

  function scheduleProgress(): void {
    if (state.progressTimer !== undefined) {
      clearTimeout(state.progressTimer);
    }
    state.progressTimer = setTimeout(() => void flushProgress(), 500);
  }

  async function go(location: number, quote = "", scroll = 0): Promise<void> {
    if (
      !state.book ||
      !Number.isInteger(location) ||
      location < 1 ||
      location > state.book.locations
    ) {
      return;
    }
    const ticket = ++state.renderTicket;
    state.location = location;
    state.quote = quote;
    const reader = state.reader;
    const book = state.book;
    if (!reader) {
      return;
    }
    const titleEl = reader.querySelector(".pinkie-reader__title");
    if (titleEl) {
      titleEl.textContent = book.title;
    }
    const subtitle = reader.querySelector(".pinkie-reader__subtitle");
    if (subtitle) {
      const author = formatLibraryAuthorLabel(book.author);
      subtitle.textContent = formatLibraryBookTypeLabel(book.type) + (author ? ` · ${author}` : "");
    }
    const select = reader.querySelector<HTMLSelectElement>(".pinkie-reader__toolbar select");
    if (select && select.options.length !== state.locations.length) {
      select.replaceChildren();
      for (const item of state.locations) {
        const opt = el("option", "", item.label);
        opt.value = String(item.location);
        select.append(opt);
      }
    }
    if (select) {
      select.value = String(location);
    }
    const positionEl = reader.querySelector(".pinkie-reader__position");
    if (positionEl) {
      positionEl.textContent =
        book.type === "pdf"
          ? `第 ${location} / ${book.locations} 页`
          : book.type === "epub"
            ? `章节位置 ${location} / ${book.locations}`
            : `阅读版 · ${book.locations} 节`;
    }
    const range = await rpc<{ pages?: Array<{ html?: string; text?: string }> }>("range", {
      id: book.id,
      start: location,
      end: location,
    });
    if (ticket !== state.renderTicket) {
      return;
    }
    const content = reader.querySelector<HTMLElement>(".pinkie-reader__content");
    const body = reader.querySelector<HTMLElement>(".pinkie-reader__body");
    if (content) {
      content.replaceChildren();
      content.style.fontSize = `${16 * state.zoom}px`;
      content.innerHTML = range.pages?.[0]?.html || "";
      if (!content.textContent?.trim() && !content.querySelector("img")) {
        content.textContent = range.pages?.[0]?.text || "这一页没有正文。";
      }
    }
    if (body) {
      body.scrollTop = scroll * Math.max(0, body.scrollHeight - body.clientHeight);
    }
    if (quote) {
      highlight(quote);
    }
    await flushProgress();
    win.dispatchEvent(
      new CustomEvent("pinkie:library-location", {
        detail: { id: book.id, location, type: book.type },
      }),
    );
  }

  function closeReader(): void {
    void flushProgress();
    ++state.openTicket;
    ++state.renderTicket;
    state.reader?.remove();
    state.reader = null;
    state.split?.classList.remove("pinkie-library-layout");
    state.split = null;
    state.book = null;
    state.heavyRelease?.();
    state.heavyRelease = null;
    state.deskHost = null;
    win.dispatchEvent(new CustomEvent("pinkie:library-closed"));
  }

  async function open(
    id: string,
    anchor: { location?: number; quote?: string } = {},
  ): Promise<unknown> {
    if (!isLearning()) {
      return undefined;
    }
    const ctx = options.acquireReaderContext?.();
    if (ctx === false) {
      return undefined;
    }
    state.heavyRelease?.();
    state.heavyRelease = ctx?.release ?? null;
    state.deskHost = ctx?.host ?? null;
    const ticket = ++state.openTicket;
    if (state.progressTimer !== undefined) {
      clearTimeout(state.progressTimer);
    }
    await flushProgress();
    try {
      const data = await rpc<{
        book: LearningLibraryBook;
        locations: LearningLibraryLocation[];
      }>("book", { id });
      if (ticket !== state.openTicket) {
        return undefined;
      }
      state.book = data.book;
      state.locations = data.locations;
      state.location = Number(anchor.location || data.book.progress?.location || 1);
      state.zoom = data.book.progress?.zoom || 1;
      state.session = getSession();
      mountReader();
      closeShelf();
      win.dispatchEvent(new CustomEvent("pinkie:library-opened"));
      await go(
        state.location,
        anchor.quote || "",
        anchor.location ? 0 : data.book.progress?.scroll || 0,
      );
      return data;
    } catch (error) {
      if (ticket === state.openTicket) {
        closeReader();
      }
      throw error;
    }
  }

  function selectionSource(selected: {
    anchor?: Element | null;
    text: string;
  }): LearningLibrarySelectionSource | null {
    if (!state.book || !selected.anchor?.closest("[data-pinkie-reading]")) {
      return null;
    }
    return {
      id: state.book.id,
      title: state.book.title,
      location: state.location,
      label: state.locations.find((x) => x.location === state.location)?.label ?? "",
      quote: selected.text,
    };
  }

  async function saveSelection(selected: {
    anchor?: Element | null;
    text: string;
  }): Promise<unknown> {
    const source = selectionSource(selected);
    if (!source) {
      return undefined;
    }
    const result = await rpc<{ note?: unknown }>("excerpt", { ...source });
    notice("已记下书名、位置和原文");
    win.dispatchEvent(new CustomEvent("pinkie:library-note-saved", { detail: result.note }));
    return result;
  }

  async function askSelection(selected: { anchor?: Element | null; text: string }): Promise<void> {
    const source = selectionSource(selected);
    if (!source || !options.gwRequest) {
      return;
    }
    const message =
      `请用通俗的话解释下面这段原文，并在回答里引用这段话和出处。\n【${source.title} · ${source.label}】\n` +
      `<file name="选中的原文">\n${source.quote}\n</file>\n` +
      `出处链接：#learning-book=${source.id}&location=${source.location}&quote=${encodeURIComponent(source.quote.slice(0, 500))}`;
    await options.gwRequest(
      "chat.send",
      { sessionKey: getSession(), message, idempotencyKey: randomId() },
      30_000,
    );
    notice("已把这段原文交给碧琪");
  }

  function reconcile(): void {
    if (!isLearning()) {
      closeShelf();
      if (state.reader) {
        closeReader();
      }
      return;
    }
    const selected = getSession();
    if (state.session && selected !== state.session && state.reader) {
      closeReader();
    }
  }

  function destroy(): void {
    if (state.progressTimer !== undefined) {
      clearTimeout(state.progressTimer);
      state.progressTimer = undefined;
    }
    if (state.noticeTimer !== undefined) {
      clearTimeout(state.noticeTimer);
      state.noticeTimer = undefined;
    }
    closeReader();
    state.drawer?.remove();
    state.drawer = null;
  }

  return {
    shelf,
    closeShelf,
    open,
    closeReader,
    go,
    highlight,
    selectionSource,
    saveSelection,
    askSelection,
    reconcile,
    destroy,
  };
}
