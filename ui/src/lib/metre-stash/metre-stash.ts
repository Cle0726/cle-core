/**
 * K6 metre-stash: Metre draft stash ("Rest") button and popup menu.
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-metre-stash.js`.
 * Active only in Metre mode (`html[data-laolao-mode="metre"]`). Stores up to 20
 * stashed drafts per session locally in `localStorage` under
 * `pinkie.metreStash.v1:<sessionKey>`, never sending them over the network.
 *
 * Restoring writes back through the pane's native `handleChatDraftChange` so the
 * composer draft persistence stays in sync. Re-renders strictly on explicit
 * events (`pinkie:composer-chips`, `pinkie:run-view`, `laolao:modechange`,
 * `pinkie:session-selected`, `resize`, composer `input`); no polling timers and
 * no MutationObserver.
 */

export const METRE_STASH_STORAGE_PREFIX = "pinkie.metreStash.v1:";
export const METRE_STASH_MAX_ITEMS = 20;

const SESSION_SELECT_DELAYS_MS = [0, 200] as const;

export interface MetreStashItem {
  id: string;
  text: string;
  at: number;
}

export interface ChatPaneStateLike {
  sessionKey?: string;
  chatMessage?: string;
  handleChatDraftChange?: (text: string) => void;
  requestUpdate?: () => void;
  [key: string]: unknown;
}

export interface ChatPaneLike extends HTMLElement {
  state?: ChatPaneStateLike;
  controller?: Record<string, unknown>;
  handleChatDraftChange?: (text: string) => void;
  requestUpdate?: () => void;
}

export interface MetreStashOptions {
  doc?: Document;
  win?: Window;
  storage?: () => Storage | null;
  now?: () => number;
  raf?: (cb: () => void) => void;
  createId?: () => string;
}

export interface MetreStashApi {
  paint: () => void;
  stashNow: (targetPane?: ChatPaneLike | null) => boolean;
  restore: (id: string, targetPane?: ChatPaneLike | null) => boolean;
  drop: (id: string, targetPane?: ChatPaneLike | null) => void;
}

export interface MetreStashController extends MetreStashApi {
  attach: () => void;
  dispose: () => void;
}

function clipText(value: string, maxChars: number): string {
  const normalized = String(value).replace(/\s+/g, " ").trim();
  const chars = [...normalized];
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}…` : normalized;
}

function formatAgo(timestampMs: number, nowMs: number): string {
  const seconds = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (seconds < 60) {
    return "刚才";
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} 分钟前`;
  }
  if (seconds < 86400) {
    return `${Math.floor(seconds / 3600)} 小时前`;
  }
  return `${Math.floor(seconds / 86400)} 天前`;
}

function isValidStashItem(value: unknown): value is MetreStashItem {
  if (!value || typeof value !== "object") {
    return false;
  }
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && typeof item.text === "string" && item.text.length > 0;
}

function resolveMethod(pane: ChatPaneLike | null, name: string): ((text: string) => void) | null {
  const candidates: Array<unknown> = [pane?.state, pane, pane?.controller];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object") {
      const fn = (candidate as Record<string, unknown>)[name];
      if (typeof fn === "function") {
        return (fn as (text: string) => void).bind(candidate);
      }
    }
  }
  return null;
}

function tooltipForButton(list: MetreStashItem[] | null, empty: boolean): string {
  if (!list) {
    return "暂存不可用，原文保留在输入框";
  }
  if (list.length >= METRE_STASH_MAX_ITEMS) {
    return "暂存已满，请先取回或删除";
  }
  if (empty) {
    return "暂存：输入框是空的，写点什么再收起来";
  }
  return "暂存：把输入框里写的先收起来，等会儿再取回";
}

function noticeForState(
  list: MetreStashItem[] | null,
  failedSession: string,
  sessionKey: string,
): string {
  if (!list || failedSession === sessionKey) {
    return "暂存不可用，原文保留在输入框";
  }
  if (list.length >= METRE_STASH_MAX_ITEMS) {
    return "暂存已满，请先取回或删除";
  }
  return "";
}

export function createMetreStash(options: MetreStashOptions = {}): MetreStashController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const getNow = options.now ?? (() => Date.now());
  const getStorage =
    options.storage ??
    (() => {
      try {
        return win.localStorage ?? null;
      } catch {
        return null;
      }
    });
  const scheduleFrame =
    options.raf ??
    ((cb: () => void) => {
      if (typeof win.requestAnimationFrame === "function") {
        win.requestAnimationFrame(() => cb());
      } else {
        cb();
      }
    });
  const createId =
    options.createId ?? (() => getNow().toString(36) + Math.random().toString(36).slice(2, 6));

  const root = doc.documentElement;
  let menu: HTMLDivElement | null = null;
  let failedSession = "";
  let attached = false;
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";

  const findPane = (): ChatPaneLike | null =>
    (doc.querySelector(".chat-main")?.closest("openclaw-chat-pane") ??
      doc.querySelector("openclaw-chat-pane")) as ChatPaneLike | null;

  const findTextarea = (pane: ChatPaneLike | null): HTMLTextAreaElement | null =>
    pane?.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea") ?? null;

  const sessionOf = (pane: ChatPaneLike | null): string => pane?.state?.sessionKey || "";

  const createEl = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const load = (sessionKey: string): MetreStashItem[] | null => {
    try {
      const store = getStorage();
      if (!store) {
        return null;
      }
      const raw = store.getItem(METRE_STASH_STORAGE_PREFIX + sessionKey) || "[]";
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.every(isValidStashItem) ? parsed : null;
    } catch {
      return null;
    }
  };

  // Returns false when storage is full or unavailable so callers keep the draft intact.
  const save = (sessionKey: string, list: MetreStashItem[]): boolean => {
    try {
      const store = getStorage();
      if (!store) {
        return false;
      }
      if (list.length > 0) {
        store.setItem(METRE_STASH_STORAGE_PREFIX + sessionKey, JSON.stringify(list));
      } else {
        store.removeItem(METRE_STASH_STORAGE_PREFIX + sessionKey);
      }
      return true;
    } catch {
      return false;
    }
  };

  const setDraft = (pane: ChatPaneLike | null, text: string): void => {
    const set = resolveMethod(pane, "handleChatDraftChange");
    if (set) {
      set(text);
    } else if (pane?.state) {
      pane.state.chatMessage = text;
    }
    const ta = findTextarea(pane);
    if (ta) {
      ta.value = text;
      const EventCtor = (win as unknown as { Event?: typeof Event }).Event ?? Event;
      ta.dispatchEvent(new EventCtor("input", { bubbles: true }));
    }
    pane?.state?.requestUpdate?.();
    pane?.requestUpdate?.();
  };

  const closeMenu = (refocus: boolean): void => {
    if (!menu) {
      return;
    }
    menu.remove();
    menu = null;
    const countBtn = doc.querySelector<HTMLButtonElement>(".pk-stash__count");
    countBtn?.setAttribute("aria-expanded", "false");
    if (refocus) {
      const target =
        countBtn && !countBtn.hidden
          ? countBtn
          : doc.querySelector<HTMLButtonElement>(".pk-stash__btn");
      target?.focus();
    }
  };

  const openMenu = (): void => {
    const pane = findPane();
    const sk = sessionOf(pane);
    const list = (sk ? load(sk) : null) ?? [];
    const anchor = doc.querySelector<HTMLButtonElement>(".pk-stash__count");
    if (!anchor || list.length === 0) {
      closeMenu(false);
      return;
    }
    menu?.remove();
    menu = createEl("div", "pk-stash-menu");
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", "暂存的草稿");
    menu.append(createEl("div", "pk-stash-menu__head", `暂存 ${list.length} · 输入框为空时可取回`));
    const ol = createEl("ol", "pk-stash-menu__list");
    const nowMs = getNow();
    const ta = findTextarea(pane);
    const takeDisabled = ta?.value !== "";
    for (const item of list) {
      const li = createEl("li", "pk-stash-menu__row");
      const body = createEl("span", "pk-stash-menu__text", clipText(item.text, 60));
      body.title = item.text.slice(0, 400);
      const when = createEl(
        "span",
        "pk-stash-menu__when",
        formatAgo(Number(item.at) || nowMs, nowMs),
      );
      const take = createEl("button", "pk-stash-menu__btn pk-stash-menu__btn--take", "取回");
      take.type = "button";
      take.disabled = takeDisabled;
      take.dataset.act = "take";
      take.dataset.id = item.id;
      take.setAttribute("aria-label", `取回到输入框：${clipText(item.text, 20)}`);
      const del = createEl("button", "pk-stash-menu__btn pk-stash-menu__btn--drop", "×");
      del.type = "button";
      del.dataset.act = "drop";
      del.dataset.id = item.id;
      del.setAttribute("aria-label", "删除这条暂存");
      del.dataset.pinkieTooltip = "删除这条暂存";
      li.append(body, when, take, del);
      ol.append(li);
    }
    menu.append(ol);
    doc.body.append(menu);
    const rect = anchor.getBoundingClientRect();
    const innerWidth = win.innerWidth;
    const innerHeight = win.innerHeight;
    const width = Math.min(360, innerWidth - 16);
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(8, Math.min(Math.round(rect.left), innerWidth - width - 8))}px`;
    menu.style.bottom = `${Math.round(innerHeight - rect.top + 6)}px`;
    anchor.setAttribute("aria-expanded", "true");
    menu.querySelector<HTMLButtonElement>("button")?.focus();
  };

  const paint = (): void => {
    const pane = findPane();
    const controls = pane?.querySelector(".agent-chat__composer-combobox");
    const sk = sessionOf(pane);
    if (!controls || !isMetre() || !sk) {
      doc.querySelectorAll(".pk-stash").forEach((node) => node.remove());
      closeMenu(false);
      return;
    }
    let box = Array.from(controls.children).find((child) =>
      child.classList.contains("pk-stash"),
    ) as HTMLSpanElement | undefined;
    if (!box) {
      box = createEl("span", "pk-stash");
      const btn = createEl("button", "pk-stash__btn", "Rest");
      btn.type = "button";
      btn.dataset.act = "stash";
      btn.setAttribute("aria-label", "暂存：把输入框里写的先收起来");
      const action = createEl("span", "pk-stash__action");
      action.append(btn);
      const count = createEl("button", "pk-stash__count");
      count.type = "button";
      count.dataset.act = "menu";
      count.setAttribute("aria-haspopup", "dialog");
      count.setAttribute("aria-expanded", "false");
      const notice = createEl("span", "pk-stash__notice");
      notice.setAttribute("role", "status");
      box.append(action, count, notice);
    }
    if (box.parentElement !== controls || controls.firstElementChild !== box) {
      controls.prepend(box);
    }
    const list = load(sk);
    const countValue = list?.length ?? 0;
    const btn = box.querySelector<HTMLButtonElement>(".pk-stash__btn");
    const count = box.querySelector<HTMLButtonElement>(".pk-stash__count");
    const notice = box.querySelector<HTMLSpanElement>(".pk-stash__notice");
    const ta = findTextarea(pane);
    const empty = !(ta?.value || "").trim();
    menu?.querySelectorAll<HTMLButtonElement>(".pk-stash-menu__btn--take").forEach((take) => {
      take.disabled = ta?.value !== "";
    });
    if (btn) {
      btn.parentElement?.setAttribute(
        "aria-disabled",
        String(empty || !list || list.length >= METRE_STASH_MAX_ITEMS),
      );
      btn.dataset.pinkieTooltip = tooltipForButton(list, empty);
    }
    if (notice) {
      notice.textContent = noticeForState(list, failedSession, sk);
    }
    if (count) {
      count.hidden = countValue === 0;
      count.textContent = String(countValue);
      count.setAttribute("aria-label", `查看暂存的 ${countValue} 条草稿`);
      count.dataset.pinkieTooltip = `暂存的 ${countValue} 条草稿`;
    }
    if (countValue === 0) {
      closeMenu(false);
    }
  };

  const stashNow = (targetPane: ChatPaneLike | null = findPane()): boolean => {
    const sk = sessionOf(targetPane);
    const text = findTextarea(targetPane)?.value || "";
    if (!isMetre() || !sk || !text.trim()) {
      return false;
    }
    const list = load(sk);
    if (!list || list.length >= METRE_STASH_MAX_ITEMS) {
      return false;
    }
    list.unshift({ id: createId(), text, at: getNow() });
    if (!save(sk, list)) {
      failedSession = sk;
      paint();
      return false;
    }
    failedSession = "";
    setDraft(targetPane, "");
    paint();
    scheduleFrame(() => findTextarea(targetPane)?.focus());
    return true;
  };

  const restore = (id: string, targetPane: ChatPaneLike | null = findPane()): boolean => {
    const sk = sessionOf(targetPane);
    const current = sk ? load(sk) : null;
    const ta = findTextarea(targetPane);
    if (!isMetre() || !current || !ta || ta.value !== "") {
      return false;
    }
    const item = current.find((entry) => entry.id === id);
    if (!item) {
      return false;
    }
    const next = current.filter((entry) => entry.id !== id);
    setDraft(targetPane, item.text);
    // Restore into the composer before removing from storage so a storage write failure never loses text.
    if (!save(sk, next)) {
      paint();
      return false;
    }
    closeMenu(false);
    paint();
    scheduleFrame(() => {
      const currentTa = findTextarea(targetPane);
      if (currentTa) {
        currentTa.focus();
        currentTa.setSelectionRange(currentTa.value.length, currentTa.value.length);
      }
    });
    return true;
  };

  const drop = (id: string, targetPane: ChatPaneLike | null = findPane()): void => {
    const sk = sessionOf(targetPane);
    const current = sk ? load(sk) : null;
    if (!isMetre() || !current) {
      return;
    }
    const next = current.filter((entry) => entry.id !== id);
    if (!save(sk, next)) {
      return;
    }
    paint();
    if (menu) {
      if (next.length > 0) {
        openMenu();
      } else {
        closeMenu(true);
      }
    }
  };

  const onClick = (event: Event): void => {
    const targetEl = event.target as Element | null;
    const button =
      typeof targetEl?.closest === "function"
        ? targetEl.closest<HTMLButtonElement>(".pk-stash button, .pk-stash-menu button")
        : null;
    if (button && isMetre()) {
      event.preventDefault();
      event.stopPropagation();
      const act = button.dataset.act;
      if (act === "stash") {
        stashNow();
      } else if (act === "menu") {
        if (menu) {
          closeMenu(true);
        } else {
          openMenu();
        }
      } else if (act === "take" && button.dataset.id) {
        restore(button.dataset.id);
      } else if (act === "drop" && button.dataset.id) {
        drop(button.dataset.id);
      }
      return;
    }
    if (menu && (!targetEl || !menu.contains(targetEl))) {
      closeMenu(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (menu && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    }
  };

  const onInput = (event: Event): void => {
    const targetEl = event.target as Element | null;
    if (
      isMetre() &&
      typeof targetEl?.closest === "function" &&
      targetEl.closest(".agent-chat__composer-combobox")
    ) {
      paint();
    }
  };

  const onRefresh = (): void => {
    paint();
  };

  const onResize = (): void => {
    closeMenu(false);
    paint();
  };

  const onSessionSelected = (): void => {
    closeMenu(false);
    for (const ms of SESSION_SELECT_DELAYS_MS) {
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        paint();
      }, ms);
      pendingTimers.add(timer);
    }
  };

  const refreshEvents = ["pinkie:composer-chips", "pinkie:run-view", "laolao:modechange"] as const;

  const attach = (): void => {
    if (attached) {
      return;
    }
    attached = true;
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("keydown", onKeyDown, true);
    doc.addEventListener("input", onInput, true);
    for (const type of refreshEvents) {
      win.addEventListener(type, onRefresh);
    }
    win.addEventListener("resize", onResize);
    win.addEventListener("pinkie:session-selected", onSessionSelected);
    paint();
  };

  const dispose = (): void => {
    if (!attached) {
      return;
    }
    attached = false;
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("input", onInput, true);
    for (const type of refreshEvents) {
      win.removeEventListener(type, onRefresh);
    }
    win.removeEventListener("resize", onResize);
    win.removeEventListener("pinkie:session-selected", onSessionSelected);
    closeMenu(false);
    doc.querySelectorAll(".pk-stash").forEach((node) => node.remove());
  };

  return {
    paint,
    stashNow,
    restore,
    drop,
    attach,
    dispose,
  };
}
