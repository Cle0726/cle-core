/**
 * K6 metre-board: native port of super-pinkie `ui/injections/laolao-metre-board.js`,
 * the Metre「总谱」console host (PLAN 2.12, 6.2 zone 9).
 *
 * Moved 1:1 from the injection, only typed:
 * - the panel skeleton (header + pause/stop + close, four overview stats, nine
 *   `[data-metre-slot]` cards showing「正在读取…」until a data layer fills them);
 * - placement: docked on the right (chat gives up `--metre-board-w`, left grip
 *   resizes, width kept in localStorage `pk.metre.board.width`), falling back to
 *   an overlay when the content area cannot fit chat 520 + panel 400;
 * - entries: the sidebar「总谱」row and the startup-home「谱架」quick cards;
 * - Esc / outside-click close rules, the animation-owned leave slide (skipped under
 *   reduced motion), and `pinkie:metre-board-open` / `-closed` events.
 *
 * The host API keeps the injection's shape (`slots`, `isOpen`, `open`, `close`,
 * `toggle`, `keepPlace`, `fill`, `reset`, `setStat`, `enableActions`) because
 * session-board-controller, metre-lock and metre-board-data read it through
 * `window.__pinkieMetreBoard`. No timers or requests beyond the injection's own
 * 120ms sync debounce; refresh cadence belongs to the data layer.
 */

import {
  createMetreInteraction,
  type MetreSplitter,
} from "../metre-interaction/metre-interaction.ts";

export type MetreBoardSlot = {
  readonly id: string;
  readonly en: string;
  readonly title: string;
  readonly wide?: boolean;
  readonly source: string;
};

export const METRE_BOARD_SLOTS: readonly MetreBoardSlot[] = Object.freeze([
  { id: "plan", en: "Programme", title: "节目单", source: "pinkie.metre.board → plan" },
  {
    id: "sessions",
    en: "Parts",
    title: "声部",
    wide: true,
    source: "pinkie.metre.board → sessions",
  },
  { id: "pending", en: "Cues", title: "等你", source: "pinkie.metre.board → pending" },
  { id: "timeline", en: "Bars", title: "小节", source: "pinkie.metre.board → timeline" },
  { id: "changes", en: "Revisions", title: "改谱", source: "pinkie.metre.board → changes" },
  { id: "runtime", en: "Tuning", title: "调音", source: "pinkie.metre.board → runtime" },
  {
    id: "memory",
    en: "Repertoire",
    title: "项目记忆",
    wide: true,
    source: "pinkie.metre.board → raw, pinkie.metre.memory + pinkie.fs.stat",
  },
  { id: "raw", en: "Log", title: "排练记录", source: "pinkie.metre.board → raw" },
  {
    id: "all",
    en: "Ensemble",
    title: "全部会话",
    wide: true,
    source: "window.Pinkie.sessionBoard（sessions.list + 事件）",
  },
]);

export const METRE_BOARD_STATS: readonly { readonly id: string; readonly label: string }[] =
  Object.freeze([
    { id: "state", label: "此刻" },
    { id: "elapsed", label: "奏了多久" },
    { id: "running", label: "在奏 / 上限" },
    { id: "returned", label: "交回 · 出错" },
  ]);

export const METRE_BOARD_WIDTH_KEY = "pk.metre.board.width";
export const METRE_BOARD_PANEL_MIN = 400;
export const METRE_BOARD_CHAT_MIN = 520;
const METRE_BOARD_MAX = 900;
const LEAVE_MS = 210;
const TARGET_MS = 1200;
const SYNC_MS = 120;

export type MetreBoardPlacement =
  | { readonly mode: "overlay"; readonly left: number }
  | { readonly mode: "dock"; readonly width: number };

/**
 * Where the panel goes. `navRect` is the docked sidebar's rect, or null when
 * the sidebar floats (autohide) and must not be measured.
 */
export function metreBoardPlacement(input: {
  innerWidth: number;
  navRect: { width: number; right: number } | null | undefined;
  savedWidth: number;
}): MetreBoardPlacement {
  const rect = input.navRect;
  const left =
    rect && rect.width > 40 && rect.right < input.innerWidth * 0.6 ? Math.round(rect.right) : 0;
  const room = input.innerWidth - left;
  if (room < METRE_BOARD_PANEL_MIN + METRE_BOARD_CHAT_MIN) {
    return { mode: "overlay", left };
  }
  const preferred = input.savedWidth || Math.round(room * 0.42);
  return {
    mode: "dock",
    width: Math.max(
      METRE_BOARD_PANEL_MIN,
      Math.min(preferred, room - METRE_BOARD_CHAT_MIN, METRE_BOARD_MAX),
    ),
  };
}

/** `'3/24'` → `['3', '24']`; empty parts fall back to the em dash like the injection. */
export function runningParts(text: unknown): [string, string] {
  const value = text == null || text === "" ? "—" : String(text);
  const [top, bottom = "—"] = value.split("/").map((part) => part.trim());
  return [top || "—", bottom || "—"];
}

export type MetreBoardActionHandler = (button: HTMLButtonElement) => void;

export type MetreBoardApi = {
  readonly slots: string[];
  readonly isOpen: boolean;
  open(section?: string): boolean;
  close(): void;
  toggle(section?: string): boolean;
  keepPlace<T>(fn: () => T): T;
  fill(id: string, node: Node | null | undefined): boolean;
  reset(id: string): boolean;
  setStat(id: string, text: unknown): boolean;
  enableActions(handlers?: Partial<Record<string, MetreBoardActionHandler>>): void;
};

type DomWatchObserverLike = {
  watch?: (node: Node, options: MutationObserverInit) => unknown;
  disconnect?: () => void;
};

export type MetreBoardDeps = {
  doc: Document;
  win: Window;
  /** Lazy reader for `window.Pinkie.domWatch.createObserver` (shared shell observer). */
  createObserver?: (
    handler: (records: MutationRecord[]) => void,
  ) => DomWatchObserverLike | null | undefined;
  /** Lazy reader for `window.__pinkieMetreBrand.mark({ title: '' })`. */
  brandMark?: () => string | null | undefined;
};

export type MetreBoard = {
  readonly api: MetreBoardApi;
  /** Hooks up observers / listeners and runs the first sync (the injection's `start`). */
  start(): void;
  /** Disconnects both observers, drops the listeners and cancels the pending sync. */
  dispose(): void;
};

const svg = (w: number, h: number, body: string, cls = "") =>
  `<svg class="pk-mb-svg ${cls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="示意图" preserveAspectRatio="xMidYMid meet">${body}</svg>`;

// Home quick-card art: abstract shapes, no words or numbers.
const MINI: Record<string, () => string> = {
  sessions: () => {
    const lanes: [number, number, string][][] = [
      [
        [0, 70, "v2"],
        [78, 34, "v2"],
      ],
      [
        [18, 46, "v2"],
        [72, 86, "v1"],
      ],
      [
        [34, 40, "v2"],
        [80, 22, "v4"],
        [108, 50, "v1"],
      ],
      [[150, 44, "q"]],
    ];
    let out = "";
    for (let x = 40; x <= 220; x += 45) {
      out += `<path class="grid" d="M${x} 4v72"/>`;
    }
    lanes.forEach((blocks, i) => {
      for (const [x, w, c] of blocks) {
        out += `<rect class="${c}" x="${16 + x}" y="${10 + i * 17}" width="${w}" height="9" rx="3"/>`;
      }
    });
    return svg(240, 80, out + `<path class="now" d="M178 2v76"/>`);
  },
  memory: () =>
    svg(
      240,
      80,
      (
        [
          [150, "v1"],
          [112, "v2"],
          [86, "v3"],
          [50, "v4"],
        ] as const
      )
        .map(
          ([w, c], i) =>
            `<rect class="track" x="52" y="${12 + i * 16}" width="172" height="8" rx="4"/><rect class="${c}" x="52" y="${12 + i * 16}" width="${w}" height="8" rx="4"/><rect class="q" x="16" y="${12 + i * 16}" width="26" height="8" rx="4"/>`,
        )
        .join(""),
    ),
  runtime: () => {
    const C = 2 * Math.PI * 24;
    return svg(
      240,
      80,
      `<circle class="ring" cx="48" cy="40" r="24"/><circle class="ring-a" cx="48" cy="40" r="24" stroke-dasharray="${(C * 0.38).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 48 40)"/>` +
        `<path class="grid" d="M100 20h124M100 40h124M100 60h124"/><path class="spark" d="M100 50l12-8 12 6 12-20 12 12 12-16 12 8 12-18 12 12 12-6 4 2"/><circle class="dot" cx="224" cy="32" r="3"/>`,
    );
  },
};

const ICON: Record<string, string> = {
  plan: "M5 5.5h1.5M5 10h1.5M5 14.5h1.5M9 5.5h6M9 10h6M9 14.5h6",
  sessions: "M10 3.5v4M10 7.5H5.5v3.5M10 7.5h4.5v3.5M3.5 11h4v4.5h-4zM12.5 11h4v4.5h-4z",
  timeline: "M10 5.5v4.5l3 2M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z",
  changes: "M6 3.5h5.5L15 7v9.5H6zM11 3.5V7h4M8.5 11h4M10.5 9v4",
  pending: "M3.5 11.5l2-7h9l2 7v4h-13zM3.5 11.5h3.5l1 2h4l1-2h3.5",
  runtime: "M3 10h3l2-5 3.5 10 2-5H17",
  raw: "M7 6.5L3.5 10 7 13.5M13 6.5l3.5 3.5-3.5 3.5M11 5l-2 10",
  memory: "M10 3.5l6 6.5-6 6.5L4 10z",
  board: "M3.5 4.5h13v11h-13zM3.5 8.5h13M8.5 8.5v7",
  all: "M3.5 5h13M3.5 10h13M3.5 15h13M6 3.5v3M11 8.5v3M8 13.5v3",
};
const icon = (name: string) =>
  `<svg class="pk-mb-ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;
const BEAT_LOGO = `<svg class="pk-metre-board__beat" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 3.5v13M8.5 8v8.5M12.5 8v8.5M16.5 8v8.5"/></svg>`;
const CLOSE_ICON = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>`;

const HOME_CARDS = [
  { slot: "", art: "sessions", title: "总谱", text: "节目单、声部、小节" },
  { slot: "memory", art: "memory", title: "项目记忆", text: "这个文件夹记住了什么" },
  { slot: "runtime", art: "runtime", title: "调音", text: "连接、模型、用量" },
] as const;

const isElement = (value: unknown): value is Element =>
  typeof value === "object" && value !== null && (value as Node).nodeType === 1;

export function createMetreBoard(deps: MetreBoardDeps): MetreBoard {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";

  const h = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    html?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (html != null) {
      node.innerHTML = html;
    }
    return node;
  };

  let page: HTMLElement | null = null;
  const actionHandlers = new Map<string, MetreBoardActionHandler>();
  let lastFocus: Element | null = null;
  let leaveTimer = 0;
  let targetTimer = 0;
  let splitter: MetreSplitter | undefined;
  const interaction = createMetreInteraction(doc.defaultView ?? win, doc);
  const expanded = (value: boolean) =>
    doc.querySelector(".pk-metre-nav--board")?.setAttribute("aria-expanded", String(value));
  const clearTarget = () => {
    win.clearTimeout(targetTimer);
    page?.querySelector(".pk-metre-board__card.is-target")?.classList.remove("is-target");
  };
  const finishClose = () => {
    if (!page?.classList.contains("is-leaving")) {
      return;
    }
    win.clearTimeout(leaveTimer);
    page.classList.remove("is-leaving");
    page.hidden = true;
    root.removeAttribute("data-metre-board");
    root.style.removeProperty("--metre-board-w");
    win.dispatchEvent(new Event("pinkie:metre-board-closed"));
  };
  const reduced = () =>
    root.hasAttribute("data-pinkie-reduce-motion") ||
    Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  let savedWidth = 0;
  try {
    savedWidth = Number(win.localStorage.getItem(METRE_BOARD_WIDTH_KEY)) || 0;
  } catch {
    // Unreadable storage: default width.
  }

  // Placeholder until the data layer fills a slot: only「正在读取…」(K8-4).
  const placeholder = () => {
    const body = h("div", "pk-metre-board__body is-placeholder");
    body.append(h("div", "pk-mb-empty", "正在读取…"));
    return body;
  };

  // Only write when the value changes: the data layer re-reads on every write.
  const setMode = (value: string) => {
    if (root.getAttribute("data-metre-board") !== value) {
      root.setAttribute("data-metre-board", value);
    }
  };

  function place(): void {
    if (!page || page.hidden) {
      return;
    }
    // Auto-hide and fixed drawers do not reserve room, even while their
    // transition still reports the last visible sidebar rect.
    const floating = root.getAttribute("data-pinkie-sidebar-auto") === "1";
    const nav = floating ? null : doc.querySelector(".shell-nav");
    const navRect =
      nav && win.getComputedStyle(nav).position !== "fixed"
        ? nav.getBoundingClientRect()
        : undefined;
    const placement = metreBoardPlacement({ innerWidth: win.innerWidth, navRect, savedWidth });
    if (placement.mode === "overlay") {
      page.classList.remove("is-docked");
      page.classList.add("is-overlay");
      page.style.left = placement.left + "px";
      page.style.width = "";
      // The overlay runs down to the backstage band (--metre-bs-room) so every card scrolls into reach.
      page.style.bottom = "var(--metre-bs-room, 0px)";
      setMode("overlay");
      root.style.removeProperty("--metre-board-w");
      return;
    }
    const maxPlacement = metreBoardPlacement({
      innerWidth: win.innerWidth,
      navRect,
      savedWidth: METRE_BOARD_MAX,
    });
    if (maxPlacement.mode === "dock") {
      splitter?.update(placement.width, maxPlacement.width);
    }
    page.classList.remove("is-overlay");
    page.classList.add("is-docked");
    page.style.left = "auto";
    page.style.bottom = "";
    page.style.width = placement.width + "px";
    setMode("dock");
    root.style.setProperty("--metre-board-w", placement.width + "px");
  }

  function build(): HTMLElement {
    const section = h("section", "pk-metre-board");
    section.id = "pk-metre-board";
    section.setAttribute("role", "region");
    section.setAttribute("aria-label", "总谱");
    section.hidden = true;
    section.inert = true;
    section.tabIndex = -1;
    page = section;

    const head = h("header", "pk-metre-board__head");
    const logo = deps.brandMark?.() || BEAT_LOGO;
    const title = h(
      "div",
      "pk-metre-board__title",
      `<h2><span class="pk-metre-board__beat">${logo}</span>总谱</h2>`,
    );
    const actions = h("div", "pk-metre-board__actions");
    for (const [id, text] of [
      ["pause", "暂停分谱"],
      ["stop", "全体收住"],
    ] as const) {
      const btn = h("button", `pk-metre-board__btn pk-metre-board__btn--${id}`, text);
      btn.type = "button";
      btn.disabled = true;
      btn.dataset.metreAction = id;
      btn.addEventListener("click", () => actionHandlers.get(id)?.(btn));
      actions.append(btn);
    }
    const close = h("button", "pk-metre-board__close", CLOSE_ICON);
    close.type = "button";
    close.setAttribute("aria-label", "收起总谱");
    close.addEventListener("click", () => api.close());
    actions.append(close);
    head.append(title, actions);

    const stats = h("div", "pk-metre-board__stats");
    stats.dataset.metreSlot = "overview";
    for (const stat of METRE_BOARD_STATS) {
      // 「在奏 / 上限」is drawn like a time signature: two stacked numbers.
      const value =
        stat.id === "running"
          ? `<strong class="pk-metre-board__stat-value pk-metre-board__sig" data-metre-stat="running"><b>—</b><b>—</b></strong>`
          : `<strong class="pk-metre-board__stat-value" data-metre-stat="${stat.id}">—</strong>`;
      stats.append(
        h(
          "div",
          "pk-metre-board__stat",
          `<span class="pk-metre-board__stat-label">${stat.label}</span>${value}`,
        ),
      );
    }

    const grid = h("div", "pk-metre-board__grid");
    for (const slot of METRE_BOARD_SLOTS) {
      const cardNode = h(
        "article",
        "pk-metre-board__card" + (slot.wide ? " pk-metre-board__card--wide" : ""),
      );
      cardNode.dataset.metreSlot = slot.id;
      cardNode.dataset.metreState = "placeholder";
      cardNode.id = "pk-metre-board-" + slot.id;
      cardNode.append(
        h(
          "header",
          "pk-metre-board__card-head",
          `${icon(slot.id)}<h3>${slot.title}</h3><span class="pk-metre-board__en" aria-hidden="true">${slot.en}</span>`,
        ),
      );
      cardNode.append(placeholder());
      grid.append(cardNode);
    }
    const scroll = h("div", "pk-metre-board__scroll");
    scroll.append(stats, grid);

    // Left-edge grip: drag to resize, double-click for the default; width kept locally.
    const grip = h("div", "pk-metre-board__grip");
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "vertical");
    grip.setAttribute("aria-label", "拖动调整总谱宽度");
    splitter = interaction.api.splitter(grip, section, {
      key: METRE_BOARD_WIDTH_KEY,
      min: METRE_BOARD_PANEL_MIN,
      get: () => savedWidth,
      set: (width) => {
        savedWidth = width;
        place();
      },
    });
    section.addEventListener(
      "animationend",
      (event) => {
        if (
          event.target === section &&
          ["pk-metre-board-out", "pk-metre-board-lift"].includes(event.animationName)
        ) {
          finishClose();
        }
      },
      { signal: listeners.signal },
    );
    section.append(grip, head, scroll);
    (doc.querySelector("openclaw-app") || doc.body).append(section);
    return section;
  }

  const ensure = () => page ?? build();
  const card = (id: string) =>
    page?.querySelector<HTMLElement>(`.pk-metre-board__card[data-metre-slot="${id}"]`) ?? null;

  const api: MetreBoardApi = {
    slots: METRE_BOARD_SLOTS.map((slot) => slot.id),
    get isOpen() {
      return Boolean(page && !page.hidden && !page.classList.contains("is-leaving"));
    },
    open(section) {
      if (!isMetre()) {
        return false;
      }
      const node = ensure();
      // Reopening during the leave slide starts a new focus session before the node is hidden.
      if (!api.isOpen && !node.contains(doc.activeElement)) {
        lastFocus = doc.activeElement;
      }
      node.inert = false;
      clearTarget();
      expanded(true);
      win.clearTimeout(leaveTimer);
      node.classList.remove("is-leaving");
      node.hidden = false;
      place();
      win.dispatchEvent(new Event("pinkie:metre-board-open"));
      const target = section ? card(section) : null;
      const scroll = node.querySelector<HTMLElement>(".pk-metre-board__scroll");
      if (scroll && target) {
        scroll.scrollTop = Math.max(0, target.offsetTop - scroll.offsetTop - 12);
        target.classList.add("is-target");
        targetTimer = win.setTimeout(clearTarget, TARGET_MS);
      } else if (scroll) {
        scroll.scrollTop = 0;
      }
      // Docked: leave focus in the composer. Overlay: focus the panel.
      if (node.classList.contains("is-overlay")) {
        node.focus({ preventScroll: true });
      }
      return true;
    },
    // Release interaction immediately; animationend owns visual completion.
    close() {
      const node = page;
      if (!node || !api.isOpen) {
        return;
      }
      splitter?.cancel();
      clearTarget();
      const hadFocus = node.contains(doc.activeElement);
      node.classList.add("is-leaving");
      node.inert = true;
      expanded(false);
      if (reduced() || doc.hidden || !isMetre()) {
        finishClose();
      } else {
        leaveTimer = win.setTimeout(finishClose, LEAVE_MS);
      }
      // A synchronous closed listener may have reopened the board or focused another control.
      const active = doc.activeElement;
      if (hadFocus && !api.isOpen && (!active || active === doc.body || node.contains(active))) {
        (lastFocus as HTMLElement | null)?.focus?.({ preventScroll: true });
      }
    },
    toggle(section) {
      if (api.isOpen) {
        api.close();
        return false;
      }
      return api.open(section);
    },
    // Keep the reading position across a refill (WebKit has no scroll anchoring):
    // remember the block at the viewport top and its offset, put it back after.
    keepPlace<T>(fn: () => T): T {
      const scroll = page?.querySelector<HTMLElement>(".pk-metre-board__scroll");
      if (!scroll || !page || page.hidden || scroll.scrollTop <= 0) {
        return fn();
      }
      const top = scroll.scrollTop;
      const blocks: HTMLElement[] = [];
      for (const node of scroll.children) {
        if (node.classList.contains("pk-metre-board__grid")) {
          for (const child of node.children) {
            blocks.push(child as HTMLElement);
          }
        } else {
          blocks.push(node as HTMLElement);
        }
      }
      const anchor = blocks.find(
        (node) => node.offsetTop + node.offsetHeight > top + scroll.offsetTop,
      );
      const gap = anchor ? anchor.offsetTop - top : 0;
      try {
        return fn();
      } finally {
        const want = anchor?.isConnected ? anchor.offsetTop - gap : top;
        if (Math.abs(scroll.scrollTop - want) >= 1) {
          scroll.scrollTop = want;
        }
      }
    },
    fill(id, node) {
      ensure();
      const host = card(id);
      if (!host || !node) {
        return false;
      }
      const body = h("div", "pk-metre-board__body");
      body.append(node);
      host.querySelector(".pk-metre-board__body")?.replaceWith(body);
      host.dataset.metreState = "live";
      return true;
    },
    reset(id) {
      const host = card(id);
      const slot = METRE_BOARD_SLOTS.find((item) => item.id === id);
      if (!host || !slot) {
        return false;
      }
      host.querySelector(".pk-metre-board__body")?.replaceWith(placeholder());
      host.dataset.metreState = "placeholder";
      return true;
    },
    setStat(id, text) {
      const node = ensure().querySelector<HTMLElement>(`[data-metre-stat="${id}"]`);
      if (!node) {
        return false;
      }
      const value = text == null || text === "" ? "—" : String(text);
      const previous = node.dataset.metreValue;
      if (previous === value) {
        return true;
      }
      node.dataset.metreValue = value;
      if (id === "running") {
        node.replaceChildren(
          ...runningParts(value).map((part) => {
            const b = doc.createElement("b");
            b.textContent = part;
            return b;
          }),
        );
      } else {
        node.textContent = value;
      }
      // Keep the running signature stable on identical refreshes. Only a real
      // changed value in an open, visible board gets the existing motion-owned pulse.
      if (
        id !== "elapsed" &&
        previous &&
        previous !== "—" &&
        value !== "—" &&
        api.isOpen &&
        !doc.hidden &&
        !reduced()
      ) {
        interaction.api.pulse(node);
      }
      return true;
    },
    // Each call replaces the previous handlers (the injection assigned `onclick`).
    enableActions(handlers = {}) {
      actionHandlers.clear();
      for (const btn of ensure().querySelectorAll<HTMLButtonElement>("[data-metre-action]")) {
        const id = btn.dataset.metreAction ?? "";
        const fn = handlers[id];
        btn.disabled = typeof fn !== "function";
        if (typeof fn === "function") {
          actionHandlers.set(id, fn);
        }
        btn.removeAttribute("title");
      }
    },
  };

  // ---------- entries: sidebar row, home quick cards ----------
  function sidebarEntry(): void {
    const controls = doc.querySelector("aside.sidebar .laolao-session-controls");
    if (!controls || controls.querySelector(".pk-metre-nav--board")) {
      return;
    }
    const btn = h(
      "button",
      "pinkie-sidebar-entry pk-metre-nav pk-metre-nav--board",
      "<span>总谱</span>",
    );
    btn.type = "button";
    btn.setAttribute("aria-expanded", String(api.isOpen));
    btn.addEventListener("click", () => api.toggle());
    controls.append(btn);
    // The shell can replace the entire sidebar while the board is open.
    if (api.isOpen && lastFocus?.matches("button.pk-metre-nav--board") && !lastFocus.isConnected) {
      lastFocus = btn;
    }
  }

  function homeCards(): void {
    const recent = doc.querySelector(".laolao-startup-home__recent");
    const home = doc.querySelector(".laolao-startup-home");
    const anchor = recent || home;
    if (!anchor || !root.hasAttribute("data-laolao-startup-home")) {
      return;
    }
    const parent = recent ? recent.parentElement : home;
    if (!parent) {
      return;
    }
    let row = parent.querySelector(":scope > .pk-metre-quick");
    if (!row) {
      row = h("div", "pk-metre-quick");
      const label = h("h3", "pk-metre-quick__label", "<span>谱架</span>");
      const all = h("button", "pk-metre-quick__all", "打开总谱");
      all.type = "button";
      all.addEventListener("click", () => api.open());
      label.append(all);
      row.append(label);
      const list = h("div", "pk-metre-quick__list");
      for (const item of HOME_CARDS) {
        const btn = h(
          "button",
          "pk-metre-quick__card",
          `<span class="pk-metre-quick__art">${MINI[item.art]()}</span><span class="pk-metre-quick__title">${item.title}</span>`,
        );
        btn.type = "button";
        btn.addEventListener("click", () => api.open(item.slot));
        list.append(btn);
      }
      row.append(list);
      // Let the status strip (cat) re-measure the composer once the home has laid out.
      win.setTimeout(() => win.dispatchEvent(new Event("resize")), 400);
    }
    if (recent) {
      if (row.nextElementSibling !== recent) {
        parent.insertBefore(row, recent);
      }
    } else if (row.parentElement !== parent) {
      parent.append(row);
    }
  }

  let queued = false;
  let disposed = false;
  let syncTimer = 0;
  let shellObserver: DomWatchObserverLike | null = null;
  let rootObserver: MutationObserver | null = null;
  const listeners = new AbortController();
  function sync(): void {
    queued = false;
    if (disposed) {
      return;
    }
    if (!isMetre()) {
      if (api.isOpen) {
        api.close();
      }
      return;
    }
    sidebarEntry();
    homeCards();
    place();
  }
  const queue = () => {
    if (!queued && !disposed) {
      queued = true;
      syncTimer = win.setTimeout(sync, SYNC_MS);
    }
  };

  let started = false;
  function start(): void {
    if (started || disposed) {
      return;
    }
    started = true;
    // The sidebar entry area is cleared on every repaint and the home is replaced wholesale:
    // watch only the shell that holds them, never the chat thread.
    const shell = doc.querySelector(".shell") || doc.body;
    shellObserver =
      deps.createObserver?.((records) => {
        if (!isMetre()) {
          return;
        }
        if (
          records.some(
            (r) =>
              !isElement(r.target) ||
              !r.target.closest(".chat-thread, .pk-metre-board, .pk-metre-quick"),
          )
        ) {
          queue();
        }
      }) ?? null;
    shellObserver?.watch?.(shell, { childList: true });
    // 1:1 port of super-pinkie ui/injections/laolao-metre-board.js:342 (same root target,
    // attributeFilter and callback); moves onto Pinkie.domWatch with the dom-watch sweep.
    rootObserver = new (
      win as Window & Pick<typeof globalThis, "MutationObserver">
    ).MutationObserver(queue);
    rootObserver.observe(root, {
      attributes: true,
      attributeFilter: ["data-laolao-mode", "data-laolao-startup-home"],
    });
    win.addEventListener(
      "resize",
      () => {
        // Keep the dock and chat reserve in sync during the resize event.
        if (api.isOpen) {
          place();
        }
        queue();
      },
      { signal: listeners.signal },
    );
    // A motion preference change can remove the leave animation before animationend.
    win.addEventListener(
      "pinkie:motion-change",
      () => {
        if (reduced()) {
          finishClose();
        }
      },
      { signal: listeners.signal },
    );
    // Esc closes only with focus in the panel or as an overlay; inputs handle their own Esc (K8-4).
    doc.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && splitter?.cancel()) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const active = doc.activeElement;
        if (
          event.key !== "Escape" ||
          !api.isOpen ||
          active?.matches?.('input, textarea, select, [contenteditable="true"]') ||
          active?.closest?.('[contenteditable="true"]')
        ) {
          return;
        }
        if (!page?.classList.contains("is-overlay") && !page?.contains(active)) {
          return;
        }
        event.stopPropagation();
        api.close();
      },
      { capture: true, signal: listeners.signal },
    );
    // Overlay: clicking something else in the sidebar returns to the chat. Docked: stay open.
    doc.addEventListener(
      "click",
      (event) => {
        if (!api.isOpen || !page?.classList.contains("is-overlay")) {
          return;
        }
        const target = isElement(event.target) ? event.target : null;
        if (
          target?.closest("aside.sidebar") &&
          !target.closest(".pk-metre-nav--board, .laolao-mode-switcher, .laolao-mode-menu")
        ) {
          api.close();
        }
      },
      { capture: true, signal: listeners.signal },
    );
    sync();
  }

  function dispose(): void {
    disposed = true;
    queued = false;
    win.clearTimeout(syncTimer);
    win.clearTimeout(leaveTimer);
    clearTarget();
    interaction.dispose();
    shellObserver?.disconnect?.();
    shellObserver = null;
    rootObserver?.disconnect();
    rootObserver = null;
    listeners.abort();
  }

  return { api, start, dispose };
}
