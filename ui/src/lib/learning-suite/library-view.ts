// Learning bookshelf drawer and companion reader: shelf, web clipping, PDF / EPUB
// import (picker and drag-and-drop), the split reader (pdf.js canvas + text layer,
// EPUB sections, gateway HTML), quote highlighting, reading progress, selection
// actions and the composer entry button. Ported section by section from the legacy
// laolao-learning-library.js; the pure helpers come from library.ts. Every page
// dependency (gateway, study desk, asset paths, module loading, timers, polling) is
// injected, so the module has no globals.

import {
  computeLibraryChapterRange,
  encodeLibraryBytesBase64 as base64,
  formatLibraryAuthorLabel,
  formatLibraryBookTypeLabel as typeLabel,
  type LearningLibraryBook,
  type LearningLibraryLocation,
  type LearningLibrarySearchHit,
} from "./library.ts";

type Rec = Record<string, unknown>;
type Request = (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
type Book = LearningLibraryBook & { bytes: number };

interface PdfViewport {
  width: number;
  height: number;
  scale: number;
}
interface PdfRenderTask {
  promise: Promise<unknown>;
  cancel: () => void;
}
interface PdfPage {
  getViewport: (options: { scale: number }) => PdfViewport;
  render: (options: Rec) => PdfRenderTask;
  getTextContent: () => Promise<unknown>;
}
interface PdfDocument {
  getPage: (page: number) => Promise<PdfPage>;
}
interface PdfLoadingTask {
  promise: Promise<PdfDocument>;
  destroy: () => Promise<unknown>;
}
/** The parts of the vendored pdf.js module (`/laolao-vendor-pdf.mjs`) the reader uses. */
export interface PdfModule {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (options: Rec) => PdfLoadingTask;
  TextLayer: new (options: Rec) => { render: () => Promise<unknown> };
}
interface EpubBook {
  sections: Array<{ createDocument: () => Promise<unknown> }>;
  destroy: () => void;
}
/** The parts of the vendored EPUB module (`/laolao-vendor-epub.mjs`) the reader uses. */
export interface EpubModule {
  unzipSync: (bytes: Uint8Array) => Record<string, Uint8Array>;
  EPUB: new (loader: Rec) => { init: () => Promise<EpubBook> };
}

export interface LibrarySelection {
  anchor?: Element | null;
  text: string;
}
export interface LibrarySelectionSource {
  id: string;
  title: string;
  location: number;
  label: string;
  quote: string;
}

export interface LibraryState {
  drawer: HTMLElement | null;
  reader: HTMLElement | null;
  button: HTMLButtonElement | null;
  book: Book | null;
  locations: LearningLibraryLocation[];
  location: number;
  zoom: number;
  pdf: PdfDocument | null;
  epub: EpubBook | null;
  renderTask: PdfRenderTask | null;
  renderTicket: number;
  openTicket: number;
  searchTicket: number;
  query: string;
  books: Book[];
  busy: boolean;
  progressTimer: unknown;
  range: unknown;
  file: unknown;
  split: Element | null;
  session: string;
  quote?: string;
  pdfAPI?: PdfModule;
  pdfTask?: PdfLoadingTask | null;
  heavyRelease?: (() => void) | null;
  deskHost?: Element | null;
  lastURL?: string;
}

export interface LearningLibraryDeps {
  document: Document;
  /** Page window: events, location, devicePixelRatio. */
  window: Window;
  /** The gateway request, read on every call (legacy: __laolaoSidebar.gwRequest). */
  request: () => Request | undefined;
  /** The study desk bridge, read on every call (legacy: __pinkieStudyDesk). */
  studyDesk: () =>
    | {
        icon?: (name: string, options?: { size?: string }) => Node | null | undefined;
        back?: () => void;
        readerContext?: () =>
          | false
          | { host?: Element | null; release?: () => void }
          | null
          | undefined;
      }
    | undefined;
  /** Rewrites a page asset path (legacy: __pinkieAsset, identity when absent). */
  asset: (path: string) => string;
  /** Loads a vendored ES module by URL. */
  importModule: (url: string) => Promise<unknown>;
  uid: () => string;
  sha1: (bytes: Uint8Array) => Promise<Uint8Array>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** Repeating reconcile tick (legacy: __pinkieQuiet.interval, else setInterval). */
  interval: (fn: () => void, ms: number) => { stop: () => void };
}

export interface LearningLibraryApi {
  shelf: () => Promise<void>;
  open: (id: string, anchor?: { location?: number; quote?: string }) => Promise<unknown>;
  closeReader: () => void;
  chooseFile: () => void;
  importFile: (file: File) => Promise<unknown>;
  saveSelection: (selected: LibrarySelection) => Promise<unknown>;
  askSelection: (selected: LibrarySelection) => Promise<void>;
  selectionSource: (selected: LibrarySelection) => LibrarySelectionSource | null;
  highlight: (quote: string) => boolean;
  go: (location: number, quote?: string, scroll?: number) => Promise<void>;
  readonly state: LibraryState;
  /** Page listeners, the reconcile tick and the first reconcile. */
  start: () => void;
  /** Removes listeners, the tick, the entry button, drawer and reader. */
  stop: () => void;
}

const errorText = (error: unknown): string => (error as Error | undefined)?.message || "";

export function createLearningLibrary(deps: LearningLibraryDeps): LearningLibraryApi {
  const doc = deps.document;
  const win = deps.window;
  const state: LibraryState = {
    drawer: null,
    reader: null,
    button: null,
    book: null,
    locations: [],
    location: 1,
    zoom: 1,
    pdf: null,
    epub: null,
    renderTask: null,
    renderTicket: 0,
    openTicket: 0,
    searchTicket: 0,
    query: "",
    books: [],
    busy: false,
    progressTimer: 0,
    range: null,
    file: null,
    split: null,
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
  const session = (): string =>
    new URL(win.location.href).searchParams.get("session") ||
    doc.querySelector<HTMLElement>(".sidebar-recent-session--active[data-session-key]")?.dataset
      .sessionKey ||
    (
      doc.querySelector("openclaw-app-shell") as
        | (Element & { context?: { gateway?: { snapshot?: { sessionKey?: string } } } })
        | null
    )?.context?.gateway?.snapshot?.sessionKey ||
    "";
  const learning = (): boolean => {
    const mode = doc.documentElement.dataset.laolaoMode;
    return mode ? mode === "learning" : session().startsWith("agent:learning:");
  };
  const rpc = <T = Rec>(suffix: string, params: Rec = {}, timeout = 20000): Promise<T> => {
    const request = deps.request();
    if (typeof request !== "function") {
      return Promise.reject(new Error("学习资料库正在连接，请稍后再试"));
    }
    return request(
      `pinkie.learning.library.${suffix}`,
      { ...params, sessionKey: session() },
      timeout,
    ) as Promise<T>;
  };
  const button = (
    label: string,
    action: (event: Event) => unknown,
    cls = "",
  ): HTMLButtonElement => {
    const b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  };
  const xMark = (b: HTMLButtonElement): HTMLButtonElement => {
    const mark = deps.studyDesk()?.icon?.("x", { size: "sm" });
    if (mark) {
      b.textContent = "";
      b.append(mark);
    }
    return b;
  };
  let noticeTimer: unknown = 0;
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
    deps.clearTimeout(noticeTimer);
    const shown = toast;
    noticeTimer = deps.setTimeout(() => shown.classList.remove("is-visible"), 2800);
  };
  const task =
    (fn: (event: Event) => unknown) =>
    async (event: Event): Promise<void> => {
      try {
        await fn(event);
      } catch (error) {
        notice(errorText(error) || "这次没有完成，请再试一次", true);
      }
    };
  const authorLabel = (book: Book): string => formatLibraryAuthorLabel(book.author);
  const icon = (): HTMLElement => {
    const holder = el("div", "pinkie-library__cover");
    holder.innerHTML =
      '<svg viewBox="0 0 24 26" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="M5 3h14v19H5a3 3 0 0 1 0-6h14M5 3a3 3 0 0 0-3 3v13"/><path d="M7 8h8M7 11h6"/></svg>';
    return holder;
  };

  // Remember the origin, not the DOM node: the composer can replace its entry.
  let openedFromEntry = false;
  function closeShelf(): void {
    openedFromEntry = false;
    if (state.drawer) {
      state.drawer.hidden = true;
      state.drawer.inert = true;
    }
    state.button?.setAttribute("aria-expanded", "false");
  }
  function dismissShelf(): void {
    const desk = deps.studyDesk();
    if (state.drawer?.closest('.view[data-view="library"]') && desk?.back) {
      desk.back();
      return;
    }
    const restore = openedFromEntry && state.drawer?.contains(doc.activeElement);
    closeShelf();
    const entry = state.button;
    if (
      restore &&
      learning() &&
      entry?.isConnected &&
      !entry.matches(":disabled") &&
      !entry.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')
    ) {
      entry.focus();
    }
  }
  async function shelf(activation?: Event): Promise<void> {
    if (!learning()) {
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
      const close = xMark(button("×", dismissShelf, "pinkie-library__close"));
      head.append(heading, close);
      close.setAttribute("aria-label", "关闭资料库");
      const intro = el(
        "p",
        "pinkie-library__intro",
        "把值得读的资料放在这里，和碧琪一起读、一起记。",
      );
      const clip = clipForm();
      clip.hidden = true;
      const actions = el("div", "pinkie-library__actions");
      const toggle = button("剪藏网页", () => {
        clip.hidden = !clip.hidden;
        if (!clip.hidden) {
          clip.querySelector("input")?.focus();
        }
      });
      actions.append(button("＋ 打开电子书", chooseFile, "pinkie-library__primary"), toggle);
      const search = el("input", "pinkie-library__search");
      search.type = "search";
      search.placeholder = "搜索书名，或正文里的中英文关键词…";
      search.setAttribute("aria-label", "搜索学习资料");
      let timer: unknown;
      search.addEventListener("input", () => {
        state.query = search.value.trim();
        deps.clearTimeout(timer);
        timer = deps.setTimeout(() => void loadShelf(), 230);
      });
      const status = el("div", "pinkie-library__status", "");
      status.setAttribute("role", "status");
      const list = el("div", "pinkie-library__list");
      drawer.append(head, intro, actions, search, status, list, clip);
      drawer.addEventListener("keydown", (event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.isComposing ||
          // Some IMEs still report 229 after isComposing has cleared.
          // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
          event.keyCode === 229 ||
          drawer.hidden ||
          drawer.inert ||
          !drawer.contains(doc.activeElement)
        ) {
          return;
        }
        event.stopPropagation();
        if (event.repeat) {
          event.preventDefault();
          return;
        }
        if (!clip.hidden) {
          event.preventDefault();
          clip.hidden = true;
          toggle.focus();
          return;
        }
        if (event.target === search && search.value) {
          return;
        }
        event.preventDefault();
        dismissShelf();
      });
      doc.body.append(drawer);
      state.drawer = drawer;
    }
    state.drawer.hidden = false;
    state.drawer.inert = false;
    state.button?.setAttribute("aria-expanded", "true");
    if (
      state.button?.isConnected &&
      activation?.currentTarget === state.button &&
      doc.activeElement === state.button
    ) {
      openedFromEntry = true;
      // Move only for a focused keyboard activation, never after the async load.
      if ("detail" in activation && activation.detail === 0) {
        state.drawer.querySelector<HTMLInputElement>(".pinkie-library__search")?.focus();
      }
    }
    await loadShelf();
  }
  function clipForm(): HTMLFormElement {
    const form = el("form", "pinkie-library__clip");
    form.append(
      el("h3", "", "把网页留成阅读版"),
      el("p", "", "粘贴你想读的网址。保留原链接和抓取时间，遵守网站的公开访问规则。"),
    );
    const url = el("input");
    url.type = "url";
    url.required = true;
    url.placeholder = "https://…";
    url.setAttribute("aria-label", "要剪藏的网页网址");
    const label = el("label");
    const images = el("input");
    images.type = "checkbox";
    label.append(images, doc.createTextNode("需要插图时，缓存可公开访问的图片"));
    const actions = el("div", "pinkie-library__clip-actions");
    const submit = button("保存阅读版", () => {}, "pinkie-library__primary");
    submit.type = "submit";
    actions.append(
      submit,
      button("收起", () => {
        form.hidden = true;
      }),
    );
    form.append(url, label, actions);
    form.addEventListener(
      "submit",
      task(async (event) => {
        event.preventDefault();
        if (state.busy) {
          return;
        }
        state.busy = true;
        submit.disabled = true;
        submit.textContent = "正在读网页…";
        try {
          const result = await rpc<{ book: { id: string } }>(
            "clip",
            { url: url.value, explicit: true, cacheImages: images.checked },
            90000,
          );
          notice("已保存阅读版");
          form.hidden = true;
          await open(result.book.id);
          await loadShelf();
        } finally {
          state.busy = false;
          submit.disabled = false;
          submit.textContent = "保存阅读版";
        }
      }),
    );
    return form;
  }
  async function loadShelf(): Promise<void> {
    if (!state.drawer || state.drawer.hidden) {
      return;
    }
    const ticket = ++state.searchTicket;
    const query = state.query;
    const list = state.drawer.querySelector(".pinkie-library__list") as HTMLElement;
    const status = state.drawer.querySelector(".pinkie-library__status") as HTMLElement;
    status.textContent = query ? "在原文里查找…" : "正在打开书架…";
    try {
      const [catalog, found] = await Promise.all([
        rpc<{ books?: Book[] }>("list", { query }),
        query
          ? rpc<{ results?: LearningLibrarySearchHit[] }>("search", { query, limit: 20 })
          : Promise.resolve({ results: [] as LearningLibrarySearchHit[] }),
      ]);
      if (ticket !== state.searchTicket) {
        return;
      }
      state.books = catalog.books || [];
      list.replaceChildren();
      const matches = found.results || [];
      status.textContent = query
        ? `${state.books.length} 份标题 · ${matches.length} 处原文`
        : `${state.books.length} 份资料 · 阅读进度自动保存`;
      for (const book of state.books) {
        list.append(bookCard(book));
      }
      for (const hit of matches) {
        const result = button(
          "",
          task(() => open(hit.id, { location: hit.location, quote: query })),
          "pinkie-library__result",
        );
        result.append(
          el("span", "pinkie-library__title", hit.title),
          el("small", "pinkie-library__meta", hit.label),
          el("p", "", hit.excerpt),
        );
        list.append(result);
      }
      if (!state.books.length && !matches.length) {
        list.append(
          el(
            "p",
            "pinkie-library__empty",
            query
              ? "没有找到这段内容，换个关键词试试。"
              : "先放进一本 PDF、一本 EPUB，或剪藏一篇想读的文章。也可以把文件拖到聊天区。",
          ),
        );
      }
    } catch (error) {
      if (ticket === state.searchTicket) {
        status.textContent = errorText(error);
        status.dataset.error = "1";
      }
    }
  }
  function bookCard(book: Book): HTMLElement {
    const card = el("article", "pinkie-library__card");
    const body = el("div");
    const openButton = button(
      "",
      task(() => open(book.id)),
      "pinkie-library__open",
    );
    openButton.append(
      el("span", "pinkie-library__title", book.title),
      el(
        "span",
        "pinkie-library__meta",
        typeLabel(book.type) + (authorLabel(book) ? ` · ${authorLabel(book)}` : ""),
      ),
    );
    const meter = el("div", "pinkie-library__progress");
    const fill = el("span");
    const position = book.progress?.location || 1;
    const percent = book.lastOpenedAt ? Math.round((position / book.locations) * 100) : 0;
    fill.style.width = `${percent}%`;
    meter.append(fill);
    const recent = book.lastOpenedAt
      ? `${new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(book.lastOpenedAt)} 打开`
      : "还没开始读";
    body.append(
      openButton,
      meter,
      el(
        "span",
        "pinkie-library__meta",
        `${percent}% · ${book.type === "pdf" ? `第 ${position} 页` : book.type === "epub" ? `章节位置 ${position}` : "正文"} · ${recent}`,
      ),
    );
    const remove = xMark(
      button(
        "×",
        () => {
          if (card.querySelector(".pinkie-library__confirm")) {
            return;
          }
          const confirm = el("div", "pinkie-library__confirm");
          const cancel = () => {
            confirm.remove();
            remove.focus();
          };
          const keep = button("保留", cancel);
          confirm.addEventListener("keydown", (event) => {
            if (
              event.key !== "Escape" ||
              event.defaultPrevented ||
              event.isComposing ||
              event.repeat
            ) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            cancel();
          });
          confirm.append(
            el("p", "", `删除《${book.title}》？资料和阅读进度会移出书架，学习笔记仍保留。`),
            button(
              "确认删除",
              task(async () => {
                await rpc("remove", { id: book.id, confirm: "REMOVE_LEARNING_MATERIAL" });
                if (state.book?.id === book.id) {
                  closeReader();
                }
                await loadShelf();
              }),
              "pinkie-library__primary",
            ),
            keep,
          );
          card.append(confirm);
          keep.focus();
        },
        "pinkie-library__remove",
      ),
    );
    remove.setAttribute("aria-label", `删除 ${book.title}`);
    card.append(icon(), body, remove);
    return card;
  }
  function chooseFile(): void {
    if (!learning()) {
      return;
    }
    const input = el("input");
    input.type = "file";
    input.accept = ".pdf,.epub,application/pdf,application/epub+zip";
    input.hidden = true;
    doc.body.append(input);
    input.addEventListener(
      "change",
      task(async () => {
        try {
          for (const file of input.files || []) {
            await importFile(file);
          }
        } finally {
          input.remove();
        }
      }),
      { once: true },
    );
    input.addEventListener("cancel", () => input.remove(), { once: true });
    input.click();
  }
  async function importFile(file: File): Promise<unknown> {
    if (state.busy) {
      throw new Error("先等当前资料导入完成");
    }
    state.busy = true;
    let token: string | null | undefined;
    try {
      const begin = await rpc<{ token: string; partBytes: number }>("import.begin", {
        name: file.name,
        size: file.size,
      });
      token = begin.token;
      for (let offset = 0; offset < file.size; offset += begin.partBytes) {
        const data = new Uint8Array(
          await file.slice(offset, offset + begin.partBytes).arrayBuffer(),
        );
        await rpc("import.part", { token, offset, data: base64(data) });
        notice(
          `正在放进书架 · ${Math.round((Math.min(file.size, offset + data.length) / file.size) * 100)}%`,
        );
      }
      notice("正在整理目录和全文索引…");
      const result = await rpc<{ duplicate?: boolean; book: { id: string } }>(
        "import.finish",
        { token },
        180000,
      );
      token = null;
      notice(result.duplicate ? "这本书已在书架里" : "已放进书架");
      await open(result.book.id);
      await loadShelf();
      return result;
    } finally {
      state.busy = false;
      if (token) {
        await rpc("import.abort", { token }).catch(() => {});
      }
    }
  }
  async function sourceFile(book: Book): Promise<Uint8Array> {
    const bytes = new Uint8Array(book.bytes);
    for (let offset = 0; offset < book.bytes; offset += 256 * 1024) {
      const part = await rpc<{ data: string }>("file", { id: book.id, offset });
      const raw = atob(part.data);
      for (let i = 0; i < raw.length; i++) {
        bytes[offset + i] = raw.charCodeAt(i);
      }
    }
    return bytes;
  }
  function mountReader(): void {
    const split = state.deskHost?.isConnected
      ? state.deskHost
      : doc.querySelector(".chat-split-container");
    if (!split) {
      throw new Error("聊天区还没有准备好");
    }
    // A reader belongs to one book, even if the next book uses the same host.
    // Rebuilding the find form invalidates its hits and pending search replies.
    state.reader?.remove();
    state.split?.classList.remove("pinkie-library-layout");
    state.split = split;
    const reader = el("section", "pinkie-reader");
    reader.setAttribute("aria-label", "原文阅读器");
    const head = el("header", "pinkie-reader__header");
    const heading = el("div", "pinkie-reader__heading");
    heading.append(el("h2", "pinkie-reader__title"), el("div", "pinkie-reader__subtitle"));
    const close = xMark(button("×", closeReader));
    head.append(heading, close);
    close.setAttribute("aria-label", "关闭阅读器");
    const toolbar = el("div", "pinkie-reader__toolbar");
    const select = el("select");
    select.setAttribute("aria-label", "页码或章节");
    select.addEventListener(
      "change",
      task(() => go(Number(select.value))),
    );
    const find = el("form", "pinkie-reader__find");
    find.hidden = true;
    toolbar.append(
      button(
        "‹",
        task(() => go(state.location - 1)),
      ),
      select,
      button(
        "›",
        task(() => go(state.location + 1)),
      ),
      button(
        "−",
        task(() => zoom(-0.1)),
      ),
      el("span", "pinkie-reader__zoom", "100%"),
      button(
        "＋",
        task(() => zoom(0.1)),
      ),
      button("查找", () => {
        find.hidden = !find.hidden;
        if (!find.hidden) {
          find.querySelector("input")?.focus();
        }
      }),
    );
    toolbar.children[0].setAttribute("aria-label", "上一页或章");
    toolbar.children[2].setAttribute("aria-label", "下一页或章");
    toolbar.children[3].setAttribute("aria-label", "缩小原文");
    toolbar.children[5].setAttribute("aria-label", "放大原文");
    const query = el("input");
    query.type = "search";
    query.placeholder = "在这份资料里查找…";
    query.setAttribute("aria-label", "查找原文");
    const submit = button("定位", () => {});
    submit.type = "submit";
    let hits: LearningLibrarySearchHit[] = [];
    let index = 0;
    let revision = 0;
    const next = button(
      "下一处",
      task(async () => {
        if (!hits.length) {
          return;
        }
        index = (index + 1) % hits.length;
        await go(hits[index].location, query.value);
      }),
    );
    const clearMatches = () => {
      revision++;
      hits = [];
      index = 0;
      next.disabled = true;
    };
    clearMatches();
    query.addEventListener("input", clearMatches);
    find.append(query, submit, next);
    find.addEventListener(
      "submit",
      task(async (event) => {
        event.preventDefault();
        clearMatches();
        const text = query.value.trim();
        if (!text || !state.book) {
          return;
        }
        const ticket = revision;
        const id = state.book.id;
        const result = await rpc<{ results?: LearningLibrarySearchHit[] }>("search", {
          query: text,
          id,
          limit: 30,
        });
        if (revision !== ticket || state.book?.id !== id || !find.isConnected) {
          return;
        }
        hits = result.results || [];
        if (!hits.length) {
          notice("这份资料里没有找到");
          return;
        }
        next.disabled = false;
        await go(hits[0].location, text);
        if (revision === ticket && find.isConnected) {
          notice(`找到 ${hits.length} 处原文`);
        }
      }),
    );
    const body = el("div", "pinkie-reader__body");
    const content = el("article", "pinkie-reader__content");
    content.dataset.pinkieReading = "1";
    body.append(content);
    body.addEventListener("scroll", () => scheduleProgress(), { passive: true });
    const range = el("div", "pinkie-reader__range");
    range.hidden = true;
    const start = el("input");
    const end = el("input");
    for (const field of [start, end]) {
      field.type = "number";
      field.min = "1";
    }
    start.setAttribute("aria-label", "阅读范围起点");
    end.setAttribute("aria-label", "阅读范围终点");
    range.append(
      doc.createTextNode("范围"),
      start,
      doc.createTextNode("至"),
      end,
      button(
        "开始伴读",
        task(async () => {
          const result = await rpc<{ prompt: string }>("chapter", {
            id: (state.book as Book).id,
            start: Number(start.value),
            end: Number(end.value),
          });
          await send(result.prompt);
          range.hidden = true;
          notice("碧琪正在读这段内容，会逐题检查理解");
        }),
        "pinkie-library__primary",
      ),
    );
    const footer = el("footer", "pinkie-reader__footer");
    footer.append(
      el("span", "pinkie-reader__position"),
      button("让碧琪读这一章", () => {
        range.hidden = !range.hidden;
        const book = state.book as Book;
        const chapter = computeLibraryChapterRange(book, state.location);
        start.value = String(chapter.start);
        end.value = String(chapter.end);
        start.max = end.max = String(book.locations);
      }),
    );
    reader.append(head, toolbar, find, body, range, footer);
    split.prepend(reader);
    split.classList.add("pinkie-library-layout");
    state.reader = reader;
  }
  async function open(
    id: string,
    anchor: { location?: number; quote?: string } = {},
  ): Promise<unknown> {
    if (!learning()) {
      return undefined;
    }
    const context = deps.studyDesk()?.readerContext?.();
    if (context === false) {
      return undefined;
    }
    state.heavyRelease?.();
    state.heavyRelease = context?.release;
    state.deskHost = context?.host || null;
    const ticket = ++state.openTicket;
    deps.clearTimeout(state.progressTimer);
    await flushProgress();
    try {
      const data = await rpc<{ book: Book; locations: LearningLibraryLocation[] }>("book", { id });
      if (ticket !== state.openTicket) {
        return undefined;
      }
      await releaseBook();
      state.book = data.book;
      state.locations = data.locations;
      state.location = Number(anchor.location || data.book.progress?.location || 1);
      state.zoom = data.book.progress?.zoom || 1;
      state.session = session();
      mountReader();
      closeShelf();
      win.dispatchEvent(new CustomEvent("pinkie:library-opened"));
      const content = (state.reader as HTMLElement).querySelector(
        ".pinkie-reader__content",
      ) as HTMLElement;
      content.textContent = "正在打开原文…";
      if (data.book.type === "pdf") {
        const asset = deps.asset;
        await deps.importModule(asset("/laolao-vendor-pdf-compat.js"));
        const [pdf, bytes] = await Promise.all([
          deps.importModule(asset("/laolao-vendor-pdf.mjs")) as Promise<PdfModule>,
          sourceFile(data.book),
        ]);
        if (ticket !== state.openTicket) {
          return undefined;
        }
        pdf.GlobalWorkerOptions.workerSrc = asset("/laolao-vendor-pdf-worker.mjs");
        state.pdfAPI = pdf;
        state.pdfTask = pdf.getDocument({
          data: bytes,
          isEvalSupported: false,
          cMapUrl: "/laolao-vendor-pdf-cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/laolao-vendor-pdf-standard-fonts/",
          wasmUrl: "/laolao-vendor-pdf-wasm/",
        });
        state.pdf = await state.pdfTask.promise;
      } else if (data.book.type === "epub") {
        const [epub, bytes] = await Promise.all([
          deps.importModule(deps.asset("/laolao-vendor-epub.mjs")) as Promise<EpubModule>,
          sourceFile(data.book),
        ]);
        if (ticket !== state.openTicket) {
          return undefined;
        }
        const archive = epub.unzipSync(bytes);
        const decode = new TextDecoder();
        state.epub = await new epub.EPUB({
          loadText: async (name: string) => (archive[name] ? decode.decode(archive[name]) : null),
          loadBlob: async (name: string) =>
            archive[name] ? new Blob([archive[name] as BlobPart]) : null,
          getSize: (name: string) => archive[name]?.length || 0,
          sha1: (input: Uint8Array) => deps.sha1(input),
        }).init();
        if (state.epub.sections.length !== data.book.locations) {
          throw new Error("电子书目录与索引不一致，请重新导入");
        }
      }
      if (ticket !== state.openTicket) {
        return undefined;
      }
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
  async function releaseBook(): Promise<void> {
    state.renderTask?.cancel();
    state.renderTask = null;
    state.epub?.destroy();
    state.epub = null;
    if (state.pdfTask) {
      await state.pdfTask.destroy().catch(() => {});
    }
    state.pdfTask = null;
    state.pdf = null;
  }
  async function go(location: number, quote = "", scroll: number | null = 0): Promise<void> {
    if (
      !state.book ||
      !Number.isInteger(location) ||
      location < 1 ||
      location > state.book.locations
    ) {
      return;
    }
    const ticket = ++state.renderTicket;
    state.renderTask?.cancel();
    state.location = location;
    state.quote = quote;
    const reader = state.reader as HTMLElement;
    const book = state.book;
    (reader.querySelector(".pinkie-reader__title") as HTMLElement).textContent = book.title;
    const subtitle = reader.querySelector(".pinkie-reader__subtitle") as HTMLElement;
    subtitle.textContent =
      typeLabel(book.type) + (authorLabel(book) ? ` · ${authorLabel(book)}` : "");
    if (book.sourceURL) {
      const link = el("a", "pinkie-reader__source", "原网页");
      link.href = book.sourceURL;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      subtitle.append(
        doc.createTextNode(" · "),
        link,
        doc.createTextNode(` · ${new Date(book.fetchedAt as number).toLocaleDateString("zh-CN")}`),
      );
    }
    const select = reader.querySelector(".pinkie-reader__toolbar select") as HTMLSelectElement;
    if (select.options.length !== state.locations.length) {
      select.replaceChildren();
      for (const item of state.locations) {
        const option = el("option", "", item.label);
        option.value = String(item.location);
        select.append(option);
      }
    }
    select.value = String(location);
    const controls = (reader.querySelector(".pinkie-reader__toolbar") as HTMLElement).children;
    (controls[0] as HTMLButtonElement).disabled = location <= 1;
    (controls[2] as HTMLButtonElement).disabled = location >= book.locations;
    const body = reader.querySelector(".pinkie-reader__body") as HTMLElement;
    const current = reader.querySelector(".pinkie-reader__content") as HTMLElement;
    // Keep the scrollable page mounted while a zoom redraw is in flight.
    // A pending progress save must still see the reader's actual position.
    const content = scroll === null ? (current.cloneNode(false) as HTMLElement) : current;
    content.replaceChildren();
    content.style.fontSize = `${16 * state.zoom}px`;
    (reader.querySelector(".pinkie-reader__zoom") as HTMLElement).textContent =
      `${Math.round(state.zoom * 100)}%`;
    (reader.querySelector(".pinkie-reader__position") as HTMLElement).textContent =
      book.type === "pdf"
        ? `第 ${location} / ${book.locations} 页`
        : book.type === "epub"
          ? `章节位置 ${location} / ${book.locations}`
          : `阅读版 · ${book.locations} 节`;
    const range = await rpc<{ pages: Array<{ html?: string; text?: string }> }>("range", {
      id: book.id,
      start: location,
      end: location,
    });
    if (ticket !== state.renderTicket) {
      return;
    }
    state.range = range;
    if (book.type === "pdf") {
      const page = await (state.pdf as PdfDocument).getPage(location);
      if (ticket !== state.renderTicket) {
        return;
      }
      const fit = Math.max(200, body.clientWidth - 44) / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale: fit * state.zoom });
      const surface = el("div", "pinkie-reader__pdf");
      const canvas = el("canvas");
      const text = el("div", "textLayer");
      surface.style.width = `${viewport.width}px`;
      surface.style.height = `${viewport.height}px`;
      surface.style.setProperty("--total-scale-factor", String(viewport.scale));
      const scale = Math.min(win.devicePixelRatio || 1, 2);
      canvas.width = Math.ceil(viewport.width * scale);
      canvas.height = Math.ceil(viewport.height * scale);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      surface.append(canvas, text);
      content.append(surface);
      state.renderTask = page.render({
        canvasContext: canvas.getContext("2d"),
        viewport,
        transform: scale === 1 ? null : [scale, 0, 0, scale, 0, 0],
      });
      try {
        await state.renderTask.promise;
      } catch (error) {
        if ((error as Error | undefined)?.name === "RenderingCancelledException") {
          return;
        }
        throw error;
      }
      const TextLayer = (state.pdfAPI as PdfModule).TextLayer;
      await new TextLayer({
        textContentSource: await page.getTextContent(),
        container: text,
        viewport,
      }).render();
    } else {
      if (state.epub) {
        await state.epub.sections[location - 1].createDocument();
      }
      // HTML comes only from the gateway's inert allowlist, never from raw EPUB.
      content.innerHTML = range.pages[0]?.html || "";
      if (!content.textContent?.trim() && !content.querySelector("img")) {
        content.textContent = range.pages[0]?.text || "这一页没有正文。";
      }
    }
    if (ticket !== state.renderTicket) {
      return;
    }
    const reflow = scroll === null;
    const scrollFraction =
      scroll ?? body.scrollTop / Math.max(1, body.scrollHeight - body.clientHeight);
    if (reflow) {
      current.replaceWith(content);
    }
    if (!quote || !highlight(quote) || reflow) {
      body.scrollTop = scrollFraction * Math.max(0, body.scrollHeight - body.clientHeight);
    }
    await flushProgress();
    win.dispatchEvent(
      new CustomEvent("pinkie:library-location", {
        detail: { id: book.id, location, type: book.type },
      }),
    );
  }
  function findRange(quote: string): Range | null {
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
      const text = node.textContent || "";
      for (let i = 0; i < text.length; i++) {
        const normalized = text[i].normalize("NFKC").toLowerCase();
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
    for (const n of root.querySelectorAll(".pinkie-reader__pdf-highlight")) {
      n.remove();
    }
    for (const n of root.querySelectorAll("mark")) {
      n.replaceWith(...n.childNodes);
    }
    const range = findRange(quote);
    if (!range) {
      notice("已回到原文位置，未能准确高亮这段文字");
      return false;
    }
    if ((state.book as Book).type === "pdf") {
      const surface = root.querySelector(".pinkie-reader__pdf") as HTMLElement;
      const bounds = surface.getBoundingClientRect();
      for (const rect of range.getClientRects()) {
        const mark = el("span", "pinkie-reader__pdf-highlight");
        Object.assign(mark.style, {
          left: `${rect.left - bounds.left}px`,
          top: `${rect.top - bounds.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        });
        surface.append(mark);
      }
      surface
        .querySelector(".pinkie-reader__pdf-highlight")
        ?.scrollIntoView({ block: "center", behavior: "instant" });
    } else {
      const mark = el("mark");
      mark.append(range.extractContents());
      range.insertNode(mark);
      mark.scrollIntoView({ block: "center", behavior: "instant" });
    }
    return true;
  }
  async function zoom(delta: number): Promise<void> {
    state.zoom = Math.max(0.6, Math.min(2, Math.round((state.zoom + delta) * 10) / 10));
    await go(state.location, state.quote, null);
  }
  function scheduleProgress(): void {
    deps.clearTimeout(state.progressTimer);
    state.progressTimer = deps.setTimeout(() => void flushProgress(), 500);
  }
  async function flushProgress(): Promise<void> {
    if (!state.book || !state.reader?.isConnected || !learning()) {
      return;
    }
    const body = state.reader.querySelector(".pinkie-reader__body") as HTMLElement;
    const max = Math.max(0, body.scrollHeight - body.clientHeight);
    const id = state.book.id;
    try {
      const result = await rpc<{ book: Book }>("progress", {
        id,
        location: state.location,
        zoom: state.zoom,
        scroll: max ? body.scrollTop / max : 0,
      });
      if (state.book?.id === id) {
        state.book = result.book;
      }
    } catch (error) {
      notice(`进度暂未保存：${errorText(error)}`, true);
    }
  }
  function closeReader(): void {
    deps.clearTimeout(state.progressTimer);
    void flushProgress().then(loadShelf);
    ++state.openTicket;
    ++state.renderTicket;
    state.reader?.remove();
    state.reader = null;
    state.split?.classList.remove("pinkie-library-layout");
    state.split = null;
    void releaseBook();
    state.book = null;
    state.heavyRelease?.();
    state.heavyRelease = null;
    state.deskHost = null;
    win.dispatchEvent(new CustomEvent("pinkie:library-closed"));
  }
  async function send(message: string): Promise<unknown> {
    const request = deps.request();
    if (!request) {
      throw new Error("聊天正在连接");
    }
    return request(
      "chat.send",
      { sessionKey: session(), message, idempotencyKey: deps.uid() },
      30000,
    );
  }
  function selectionSource(selected: LibrarySelection): LibrarySelectionSource | null {
    if (!state.book || !selected.anchor?.closest("[data-pinkie-reading]")) {
      return null;
    }
    return {
      id: state.book.id,
      title: state.book.title,
      location: state.location,
      label: state.locations.find((x) => x.location === state.location)?.label || "",
      quote: selected.text,
    };
  }
  async function saveSelection(selected: LibrarySelection): Promise<unknown> {
    const source = selectionSource(selected);
    if (!source) {
      return undefined;
    }
    const result = await rpc<{ note?: unknown }>("excerpt", { ...source });
    notice("已记下书名、位置和原文");
    win.dispatchEvent(new CustomEvent("pinkie:library-note-saved", { detail: result.note }));
    return result;
  }
  async function askSelection(selected: LibrarySelection): Promise<void> {
    const source = selectionSource(selected);
    if (!source) {
      return;
    }
    await send(
      `请用通俗的话解释下面这段原文，并在回答里引用这段话和出处。\n【${source.title} · ${source.label}】\n<file name="选中的原文">\n${source.quote}\n</file>\n出处链接：#learning-book=${source.id}&location=${source.location}&quote=${encodeURIComponent(source.quote.slice(0, 500))}`,
    );
    notice("已把这段原文交给碧琪");
  }
  function reconcile(): void {
    if (!learning()) {
      closeShelf();
      state.button?.remove();
      state.button = null;
      if (state.reader) {
        closeReader();
      }
      return;
    }
    if (!state.button?.isConnected) {
      const actions = doc.querySelector(".agent-chat__composer-actions");
      if (actions) {
        state.button = button(
          "资料",
          task(shelf),
          "laolao-learning-notebook-button pinkie-library-entry",
        );
        const drawer = state.drawer;
        state.button.setAttribute(
          "aria-expanded",
          String(Boolean(drawer?.isConnected && !drawer.hidden && !drawer.inert)),
        );
        actions.prepend(state.button);
      }
    }
    if (state.reader && state.book && !state.reader.isConnected) {
      try {
        mountReader();
        void go(state.location, state.quote);
      } catch {
        /* The chat area is not there yet; the next tick retries. */
      }
    }
    const selected = session();
    if (state.session && selected !== state.session && state.reader) {
      closeReader();
    }
    const url = new URL(win.location.href);
    const id = url.searchParams.get("learning_book");
    if (id && state.lastURL !== url.href) {
      state.lastURL = url.href;
      void open(id, {
        location: Number(url.searchParams.get("learning_location")) || 1,
        quote: url.searchParams.get("learning_quote") || "",
      }).catch((error: unknown) => notice(errorText(error), true));
    }
  }

  const onClick = (event: MouseEvent): void => {
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
    if (!link) {
      return;
    }
    const hash = new URL(link.href, win.location.href).hash;
    if (!hash.startsWith("#learning-book=")) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const p = new URLSearchParams(hash.slice(1));
    void open(p.get("learning-book") as string, {
      location: Number(p.get("location")) || 1,
      quote: p.get("quote") || "",
    }).catch((error: unknown) => notice(errorText(error), true));
  };
  const onDragOver = (event: DragEvent): void => {
    if (
      learning() &&
      (event.target as Element | null)?.closest?.(".chat-workbench,.chat-thread") &&
      [...(event.dataTransfer?.types || [])].includes("Files")
    ) {
      event.preventDefault();
      (event.dataTransfer as DataTransfer).dropEffect = "copy";
    }
  };
  const onDrop = (event: DragEvent): void => {
    if (
      !learning() ||
      !(event.target as Element | null)?.closest?.(".chat-workbench,.chat-thread")
    ) {
      return;
    }
    const files = [...(event.dataTransfer?.files || [])].filter((file) =>
      /\.(pdf|epub)$/i.test(file.name),
    );
    if (!files.length) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    void (async () => {
      for (const file of files) {
        await importFile(file);
      }
    })().catch((error: unknown) => notice(errorText(error), true));
  };
  const onPageHide = (): void => {
    deps.clearTimeout(state.progressTimer);
    void flushProgress();
  };
  let resizeTimer: unknown;
  const onResize = (): void => {
    deps.clearTimeout(resizeTimer);
    resizeTimer = deps.setTimeout(() => {
      if (state.pdf && state.reader) {
        void go(state.location, state.quote, null);
      }
    }, 250);
  };
  const MODE_EVENTS = ["laolao:modechange", "pinkie:session-selected"] as const;
  let tick: { stop: () => void } | null = null;
  let started = false;
  let stopped = false;

  function startWatching(): void {
    if (started || stopped) {
      return;
    }
    started = true;
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("dragover", onDragOver, true);
    doc.addEventListener("drop", onDrop, true);
    for (const name of MODE_EVENTS) {
      win.addEventListener(name, reconcile);
    }
    win.addEventListener("pagehide", onPageHide);
    win.addEventListener("resize", onResize);
    // 学习资料库只属于学习模式，Metre 里不轮询（批 6）。
    tick = deps.interval(reconcile, 1200);
    reconcile();
  }
  function stop(): void {
    if (stopped) {
      return;
    }
    stopped = true;
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("dragover", onDragOver, true);
    doc.removeEventListener("drop", onDrop, true);
    for (const name of MODE_EVENTS) {
      win.removeEventListener(name, reconcile);
    }
    win.removeEventListener("pagehide", onPageHide);
    win.removeEventListener("resize", onResize);
    tick?.stop();
    tick = null;
    deps.clearTimeout(resizeTimer);
    if (state.reader) {
      closeReader();
    }
    state.button?.remove();
    state.button = null;
    state.drawer?.remove();
    state.drawer = null;
  }

  return {
    shelf,
    open,
    closeReader,
    chooseFile,
    importFile,
    saveSelection,
    askSelection,
    selectionSource,
    highlight,
    go,
    get state() {
      return state;
    },
    start: startWatching,
    stop,
  };
}
