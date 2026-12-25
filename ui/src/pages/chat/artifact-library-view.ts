// K6-16 W2 artifact library view. Migrated from super-pinkie
// `ui/injections/laolao-artifacts.js` (openLibrary / closeLibrary). List
// state lives in `createArtifactLibraryController`; thumbnails, session
// titles and the viewer are delegated to `createArtifactPreviewHelpers`.

import type { ArtifactHostContext } from "./artifact-dialogs.ts";
import {
  ARTIFACT_KINDS,
  ARTIFACT_KIND_LABEL,
  formatArtifactSize,
  formatArtifactWhen,
} from "./artifact-display.ts";
import {
  createArtifactLibraryController,
  type ArtifactItem,
  type ArtifactLibrarySnapshot,
  type ArtifactRequest,
} from "./artifact-library-controller.ts";
import { createArtifactPreviewHelpers, type OpenViewerOptions } from "./artifact-viewer.ts";

export type { OpenViewerOptions };

export interface OpenLibraryOptions {
  kind?: string;
  allModes?: boolean;
}

export type ArtifactLibraryPublicState = Readonly<
  Pick<ArtifactLibrarySnapshot, "query" | "kind" | "allModes" | "cursor" | "loading">
>;
export type ArtifactLibraryPublicHandle = {
  page: HTMLDivElement;
  close: () => void;
  readonly state: ArtifactLibraryPublicState;
};

export interface ArtifactLibraryHandle {
  openLibrary: (options?: OpenLibraryOptions) => HTMLDivElement;
  closeLibrary: () => void;
  openViewer: (id: string, options?: OpenViewerOptions) => Promise<void>;
  getLibrary: () => ArtifactLibraryPublicHandle | null;
  dispose: () => void;
}

type SidebarHook = {
  subscribe?: (listener: () => void) => (() => void) | void;
};

type SidebarWindow = Window & { __laolaoSidebar?: SidebarHook };

type LibraryState = {
  page: HTMLDivElement;
  teardown: () => void;
  getState: () => ArtifactLibraryPublicState;
};

const PAGE_LIMIT = 60;
const SEARCH_DEBOUNCE_MS = 180;
const FOLLOW_INTERVAL_MS = 250;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(
  label: string,
  className: string,
  onClick: () => void,
  text = label,
): HTMLButtonElement {
  const node = el("button", className, text);
  node.type = "button";
  node.setAttribute("aria-label", label);
  node.addEventListener("click", onClick);
  return node;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isMetre(): boolean {
  return document.documentElement.getAttribute("data-laolao-mode") === "metre";
}

// The page covers the content area: it starts right of the sidebar only
// while the sidebar is really docked and shown; collapsed, peeking or
// hidden it starts at the window edge.
function sidebarRight(): number {
  const side = document.querySelector("aside.sidebar");
  if (!side || side.classList.contains("sidebar--collapsed") || side.closest("[inert]")) {
    return 0;
  }
  const style = getComputedStyle(side);
  if (
    style.visibility === "hidden" ||
    style.display === "none" ||
    Number(style.opacity) < 0.05 ||
    style.position === "fixed"
  ) {
    return 0;
  }
  const rect = side.getBoundingClientRect();
  if (rect.width < 40 || rect.left < -2 || rect.right > window.innerWidth / 2) {
    return 0;
  }
  return Math.round(rect.right);
}

function libraryBounds(page: HTMLElement): void {
  const left = `${sidebarRight()}px`;
  if (page.style.left !== left) {
    page.style.left = left;
  }
}

export function createArtifactLibraryView(ctx: ArtifactHostContext): ArtifactLibraryHandle {
  const preview = createArtifactPreviewHelpers(ctx);
  const win = window as SidebarWindow;
  let library: LibraryState | null = null;

  function closeLibrary(): void {
    const current = library;
    if (!current) {
      return;
    }
    library = null;
    current.teardown();
  }

  async function collectTitles(items: ArtifactItem[]): Promise<Map<string, string>> {
    const titles = new Map<string, string>();
    const agents = new Set(items.map((item) => str(item.mode)).filter(Boolean));
    for (const agent of agents) {
      try {
        for (const [key, value] of await preview.sessionTitles(agent)) {
          titles.set(key, value);
        }
      } catch {
        // Missing titles only drop the "from" label on a card.
      }
    }
    return titles;
  }

  function openLibrary(options: OpenLibraryOptions = {}): HTMLDivElement {
    closeLibrary();
    let opener = document.activeElement;
    while (opener?.shadowRoot?.activeElement) {
      opener = opener.shadowRoot.activeElement;
    }
    const plain = isMetre(); // Metre 里不带碧琪的称呼

    const page = el("div", "pinkie-art-page");
    page.setAttribute("role", "dialog");
    page.setAttribute("aria-label", "作品库");

    const head = el("header", "pinkie-art-page__head");
    const title = el("h2", "pinkie-art-page__title", "作品");
    const search = el("input", "pinkie-art-search");
    search.type = "search";
    search.placeholder = "搜索作品";
    search.setAttribute("aria-label", "搜索作品");
    const close = button("关闭作品库", "pinkie-art-close", closeLibrary, "×");
    const pageTools = (
      win as SidebarWindow & {
        Pinkie?: { pageTools?: { back?: (close: () => void, label: string) => HTMLElement } };
      }
    ).Pinkie?.pageTools;
    const back = pageTools?.back?.(closeLibrary, "返回上一页");
    if (back) {
      head.append(back);
    }
    head.append(title, search, close);

    const filters = el("div", "pinkie-art-filters");
    filters.setAttribute("role", "toolbar");
    const kinds = el("div", "pinkie-art-kinds");
    const chips: HTMLButtonElement[] = [];
    for (const kind of ARTIFACT_KINDS) {
      const chip = button(ARTIFACT_KIND_LABEL[kind] ?? kind, "pinkie-art-chip", () =>
        controller.setKind(kind),
      );
      chip.dataset.kind = kind;
      chips.push(chip);
      kinds.append(chip);
    }
    const scope = button("全部模式", "pinkie-art-chip pinkie-art-chip--scope", () =>
      controller.setAllModes(!controller.getSnapshot().allModes),
    );
    filters.append(kinds, scope);

    const note = el(
      "p",
      "pinkie-art-note",
      `${plain ? "" : "碧琪"}在这个模式里写出、改过、生成的文件都会放在这里，每次改动都留一个版本。`,
    );
    const grid = el("div", "pinkie-art-grid");
    const more = button("再看更多", "pinkie-art-more", () => void controller.loadMore());
    more.hidden = true;
    const body = el("div", "pinkie-art-page__body");
    body.append(note, grid, more);
    page.append(head, filters, body);

    // The controller sends kind/query/cursor; mode scope and page size are
    // the view's concern.
    const request: ArtifactRequest = (method, params, timeoutMs) =>
      ctx.request(
        method,
        {
          limit: PAGE_LIMIT,
          ...(controller.getSnapshot().allModes ? {} : { mode: ctx.currentAgent() }),
          ...params,
        },
        timeoutMs,
      );

    let paintSeq = 0;

    function paintFilters(snapshot: ArtifactLibrarySnapshot): void {
      for (const chip of chips) {
        chip.setAttribute("aria-pressed", String(chip.dataset.kind === snapshot.kind));
      }
      scope.setAttribute("aria-pressed", String(snapshot.allModes));
    }

    function renderCard(item: ArtifactItem, titles: Map<string, string>): HTMLElement {
      const itemTitle = str(item.title);
      const sessionKey = str(item.sessionKey);
      const total = Number(item.total) || 0;

      const card = el("article", "pinkie-art-card");
      card.tabIndex = 0;
      card.dataset.artifactId = item.id;
      card.dataset.kind = str(item.kind);
      card.setAttribute("aria-label", itemTitle);

      const thumb = el("div", "pinkie-art-thumb");
      preview.fillThumb(thumb, item);

      const info = el("div", "pinkie-art-card__info");
      const name = el("strong", "pinkie-art-card__title", itemTitle);
      const path = str(item.path);
      name.title = item.size === undefined ? path : `${path} · ${formatArtifactSize(item.size)}`;
      const from = titles.get(sessionKey) || (sessionKey ? "已删除的会话" : "");
      const meta = el(
        "span",
        "pinkie-art-card__meta",
        [from, formatArtifactWhen(item.updatedAt), total > 1 ? `${total} 个版本` : ""]
          .filter(Boolean)
          .join(" · "),
      );
      info.append(name, meta);
      if (item.exists === false) {
        info.append(el("span", "pinkie-art-card__gone", "原文件已不在"));
      }
      card.append(thumb, info);

      card.addEventListener("click", () => {
        void preview.openViewer(item.id, {
          libraryPage: page,
          onChange: () => void controller.load(),
        });
      });
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          card.click();
        }
      });
      return card;
    }

    async function paint(snapshot: ArtifactLibrarySnapshot): Promise<void> {
      paintFilters(snapshot);
      more.disabled = snapshot.loading;
      const seq = ++paintSeq;
      if (snapshot.error) {
        grid.replaceChildren(el("p", "pinkie-art-empty", `作品库没打开：${snapshot.error}`));
        more.hidden = true;
        return;
      }
      // Keep the previous grid on screen until the next page lands.
      if (snapshot.loading) {
        return;
      }
      const titles = await collectTitles(snapshot.items);
      if (seq !== paintSeq || library?.page !== page) {
        return;
      }
      grid.replaceChildren();
      if (snapshot.items.length === 0) {
        const filtered = Boolean(snapshot.query) || snapshot.kind !== "all";
        grid.append(
          el(
            "p",
            "pinkie-art-empty",
            filtered
              ? "没有找到符合条件的作品"
              : `还没有作品。${plain ? "" : "碧琪"}写出网页、文档、图片后会出现在这里。`,
          ),
        );
      }
      for (const item of snapshot.items) {
        grid.append(renderCard(item, titles));
      }
      more.hidden = !snapshot.cursor;
    }

    const controller = createArtifactLibraryController({
      request,
      onChange: (snapshot) => void paint(snapshot),
    });

    let searchTimer: ReturnType<typeof setTimeout> | undefined;
    const onInput = (): void => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => controller.setQuery(search.value.trim()), SEARCH_DEBOUNCE_MS);
    };
    search.addEventListener("input", onInput);

    const onKey = (event: KeyboardEvent): void => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector(".pinkie-art-viewer, .pinkie-art-confirm, .pinkie-shortcuts") ||
        !(event.target instanceof Node) ||
        !page.contains(event.target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      closeLibrary();
    };
    const onResize = (): void => libraryBounds(page);
    // Own Escape before legacy document-capture drawer handlers.
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);

    document.body.append(page);
    libraryBounds(page);
    // Follow the sidebar while open (⌘B, the collapse button, auto-hide).
    const follow = setInterval(onResize, FOLLOW_INTERVAL_MS);
    const unsubscribe = win["__laolaoSidebar"]?.subscribe?.(onResize);
    const focusTimer = setTimeout(() => search.focus(), 0);

    library = {
      page,
      getState: () => {
        const { query, kind, allModes, cursor, loading } = controller.getSnapshot();
        return Object.freeze({ query, kind, allModes, cursor, loading });
      },
      teardown: () => {
        clearTimeout(searchTimer);
        clearTimeout(focusTimer);
        clearInterval(follow);
        if (typeof unsubscribe === "function") {
          unsubscribe();
        }
        search.removeEventListener("input", onInput);
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("resize", onResize);
        controller.dispose();
        const owned = page.contains(document.activeElement);
        page.remove();
        if (
          owned &&
          opener instanceof HTMLElement &&
          opener.isConnected &&
          document.activeElement === document.body
        ) {
          opener.focus({ preventScroll: true });
        }
      },
    };

    const kind = options.kind && ARTIFACT_KINDS.includes(options.kind) ? options.kind : "all";
    paintFilters(controller.getSnapshot());
    if (options.allModes) {
      controller.setAllModes(true);
    }
    if (kind !== "all") {
      controller.setKind(kind);
    }
    if (!options.allModes && kind === "all") {
      void controller.load();
    }
    return page;
  }

  return {
    openLibrary,
    closeLibrary,
    openViewer: (id, options) => preview.openViewer(id, options),
    getLibrary: () => {
      const current = library;
      return current
        ? {
            page: current.page,
            close: closeLibrary,
            get state() {
              return current.getState();
            },
          }
        : null;
    },
    dispose: () => {
      closeLibrary();
      preview.dispose();
    },
  };
}
