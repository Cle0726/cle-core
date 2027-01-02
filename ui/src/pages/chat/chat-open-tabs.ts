import { render } from "lit";
import { icons } from "../../components/icons.ts";
import type { ArtifactHostContext } from "./artifact-dialogs.ts";
import { COMPOSER, prefillComposer } from "./artifact-pick.ts";
import type { OpenViewerOptions } from "./artifact-viewer.ts";
import { openTabMenu } from "./chat-tab-menu.ts";
import { workBarIcons } from "./chat-work-bar.ts";
import { hideChatWebsite, openChatWebsite } from "./link-viewer-boot.ts";

type Work = {
  id: string;
  title: string;
  path: string;
  v?: number | string;
  url?: string;
  scroll?: number;
  latest?: number;
  exists?: boolean;
  version?: number | string;
};

type Pane = Element & {
  state?: {
    sessionKey?: string;
    sessionsResult?: {
      sessions?: Array<{
        key: string;
        label?: string;
        derivedTitle?: string;
        displayName?: string;
      }>;
    };
  };
};

export class ChatTabSet {
  works: Work[] = [];
  active = "";
  unread = false;

  select(id: string) {
    if (id && !this.works.some((work) => work.id === id)) {
      return;
    }
    this.active = id;
    if (!id) {
      this.unread = false;
    }
  }

  add(work: Work) {
    const found = this.works.find((entry) => entry.id === work.id);
    if (!found) {
      this.works.push(work);
    }
    this.select(work.id);
    return found ?? work;
  }

  move(id: string, target: string) {
    const from = this.works.findIndex((entry) => entry.id === id);
    const to = this.works.findIndex((entry) => entry.id === target);
    if (from < 0 || to < 0 || from === to) {
      return;
    }
    this.works.splice(to, 0, ...this.works.splice(from, 1));
  }

  close(id: string) {
    const index = this.works.findIndex((work) => work.id === id);
    if (index < 0) {
      return;
    }
    this.works.splice(index, 1);
    if (this.active === id) {
      this.select(this.works[index - 1]?.id ?? "");
    }
  }
}

function normalizePath(value: string) {
  const path = value.replace(/^file:\/\/(localhost)?(\/(?=[a-z]:))?/i, "").replaceAll("\\", "/");
  return /^[a-z]:\//i.test(path) ? path.toLowerCase() : path;
}

export function createChatTabs(
  ctx: ArtifactHostContext,
  viewer: (id: string, options?: OpenViewerOptions) => Promise<void>,
  cards: () => { key: string; items: Work[] },
  pane: () => Pane | null,
) {
  const { doc } = ctx;
  const sessions = new Map<string, ChatTabSet>();
  const strip = doc.createElement("div");
  strip.className = "pinkie-tabs";
  strip.setAttribute("role", "tablist");
  strip.setAttribute("aria-label", "会话和作品");
  const workActions = doc.createElement("div");
  workActions.className = "pinkie-tab-work-actions";
  workActions.hidden = true;

  let key = "";
  let state = new ChatTabSet();
  let title = "";
  let thread: HTMLElement | null = null;
  let panel: HTMLElement | null = null;
  let hiddenSurface: HTMLElement | null = null;
  let disposeViewer: (() => void) | undefined;
  let top = 0;
  let menu: HTMLElement | undefined;
  let dragging = "";
  let displayed: Work | undefined;
  let fullscreen = false;
  let overlayOpen = false;

  // Topbar right-end fullscreen pill (shown only when an artifact tab is active).
  const fullscreenBtn = doc.createElement("button");
  fullscreenBtn.type = "button";
  fullscreenBtn.className = "pinkie-tab-fullscreen";
  const fullscreenIcon = doc.createElement("span");
  fullscreenIcon.className = "pinkie-work-ic";
  fullscreenIcon.setAttribute("aria-hidden", "true");
  const fullscreenText = doc.createElement("span");
  fullscreenBtn.append(fullscreenIcon, fullscreenText);
  fullscreenBtn.addEventListener("click", () => setFullscreen(!fullscreen));
  workActions.append(fullscreenBtn);

  // Bottom-right floating quick-chat bubble inside the artifact panel.
  const chatFab = doc.createElement("button");
  chatFab.type = "button";
  chatFab.className = "pinkie-work-chat-fab";
  const chatFabIcon = doc.createElement("span");
  chatFabIcon.className = "pinkie-work-ic";
  chatFabIcon.setAttribute("aria-hidden", "true");
  render(workBarIcons.chatBubble, chatFabIcon);
  chatFab.append(chatFabIcon);
  chatFab.addEventListener("click", () => openQuickChat({ focusComposer: true }));

  // Floating quick-chat popup header (mounted inside .chat-main only while overlay is open).
  const chatHead = doc.createElement("div");
  chatHead.className = "pinkie-work-chat-head";
  const chatHeadTitle = doc.createElement("button");
  chatHeadTitle.type = "button";
  chatHeadTitle.className = "pinkie-work-chat-head__title";
  chatHeadTitle.title = "切换到完整会话标签";
  const chatHeadTitleText = doc.createElement("span");
  const chatHeadTitleJump = doc.createElement("span");
  chatHeadTitleJump.className = "pinkie-work-ic pinkie-work-chat-head__jump";
  chatHeadTitleJump.setAttribute("aria-hidden", "true");
  render(workBarIcons.arrowUpRight, chatHeadTitleJump);
  chatHeadTitle.append(chatHeadTitleText, chatHeadTitleJump);
  chatHeadTitle.addEventListener("click", () => void select(""));
  const chatHeadMin = doc.createElement("button");
  chatHeadMin.type = "button";
  chatHeadMin.className = "pinkie-work-chat-head__min";
  chatHeadMin.title = "最小化（Esc）";
  chatHeadMin.setAttribute("aria-label", "最小化对话浮窗");
  const chatHeadMinIcon = doc.createElement("span");
  chatHeadMinIcon.className = "pinkie-work-ic";
  chatHeadMinIcon.setAttribute("aria-hidden", "true");
  render(workBarIcons.minus, chatHeadMinIcon);
  chatHeadMin.append(chatHeadMinIcon);
  chatHeadMin.addEventListener("click", () => closeQuickChat());
  chatHead.append(chatHeadTitle, chatHeadMin);

  function syncFullscreenButton() {
    render(fullscreen ? workBarIcons.compress : workBarIcons.expand, fullscreenIcon);
    const label = fullscreen ? "退出全屏视图" : "全屏视图";
    fullscreenText.textContent = label;
    fullscreenBtn.title = label;
    fullscreenBtn.setAttribute("aria-label", label);
    fullscreenBtn.setAttribute("aria-pressed", String(fullscreen));
  }
  syncFullscreenButton();

  function setFullscreen(next: boolean) {
    fullscreen = Boolean(next && panel);
    doc.documentElement.toggleAttribute("data-work-fullscreen", fullscreen);
    syncFullscreenButton();
  }

  function syncChatFab() {
    chatFab.classList.toggle("has-reply", state.unread);
    const label = state.unread ? "展开快捷对话（有新回答）" : "展开快捷对话";
    chatFab.title = label;
    chatFab.setAttribute("aria-label", label);
  }
  syncChatFab();

  function closeQuickChat() {
    if (!overlayOpen) {
      return;
    }
    if (thread) {
      top = thread.scrollTop;
    }
    overlayOpen = false;
    doc.documentElement.removeAttribute("data-work-chat-overlay");
    chatHead.remove();
    if (panel) {
      if (hiddenSurface) {
        hiddenSurface.inert = true;
      }
      if (thread) {
        thread.inert = true;
      }
    }
  }

  function openQuickChat(opts: { focusComposer?: boolean } = {}) {
    if (!panel || !thread) {
      return;
    }
    overlayOpen = true;
    if (state.unread) {
      state.unread = false;
      paint();
    }
    syncChatFab();
    if (hiddenSurface) {
      hiddenSurface.inert = false;
    }
    thread.inert = false;
    chatHeadTitleText.textContent = title || "新对话";
    const chatMain = thread.parentElement;
    if (chatMain && chatHead.parentElement !== chatMain) {
      chatMain.append(chatHead);
    }
    doc.documentElement.setAttribute("data-work-chat-overlay", "open");
    if (opts.focusComposer) {
      const box = doc.querySelector<HTMLTextAreaElement>(COMPOSER);
      box?.focus({ preventScroll: true });
    }
  }

  const memoryKey = (session: string) => "pinkie.openWorks.v1:" + session;

  function remember() {
    if (!key) {
      return;
    }
    try {
      // Never persist local paths or private browsing URLs. Re-resolve IDs at the gateway.
      const works = state.works
        .filter((work) => !work.url)
        .map((work) => ({ id: work.id, title: work.title }));
      if (!works.length) {
        ctx.win.sessionStorage.removeItem(memoryKey(key));
      } else {
        ctx.win.sessionStorage.setItem(
          memoryKey(key),
          JSON.stringify({
            works,
            active: state.active.startsWith("url:") ? "" : state.active,
          }),
        );
      }
    } catch {
      /* In-memory tabs still work. */
    }
  }

  function restore() {
    const next = new ChatTabSet();
    try {
      const saved = JSON.parse(ctx.win.sessionStorage.getItem(memoryKey(key)) || "null");
      if (Array.isArray(saved?.works)) {
        for (const item of saved.works.slice(0, 200)) {
          if (typeof item?.id === "string" && typeof item.title === "string") {
            next.add({ id: item.id, title: item.title, path: "" });
          }
        }
        next.select("");
        next.select(saved.active);
      }
    } catch {
      /* Invalid or unavailable session storage. */
    }
    return next;
  }

  function leave(opts: { keepFullscreen?: boolean } = {}) {
    closeQuickChat();
    disposeViewer?.();
    disposeViewer = undefined;
    workActions.hidden = true;
    doc.documentElement.removeAttribute("data-work-active");
    if (!opts.keepFullscreen) {
      fullscreen = false;
      doc.documentElement.removeAttribute("data-work-fullscreen");
      syncFullscreenButton();
    }
    if (displayed?.url) {
      hideChatWebsite();
    }
    displayed = undefined;
    menu?.remove();
    if (hiddenSurface) {
      hiddenSurface.inert = false;
      hiddenSurface = null;
    }
    if (panel && thread) {
      thread.inert = false;
      if (pane()?.state?.sessionKey === key) {
        thread.scrollTop = top;
      }
    }
    chatFab.remove();
    panel?.parentElement?.removeAttribute("data-pinkie-tab-host");
    panel?.remove();
    panel = null;
  }

  function control(label: string, action: () => void, name: string) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = name;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", action);
    return button;
  }

  function close(id: string) {
    if (!id) {
      return;
    }
    const current = state.active;
    state.close(id);
    if (current !== state.active) {
      void show();
    } else {
      paint();
    }
  }

  function iconFor(work: { id: string; path?: string }) {
    if (!work.id) {
      return icons.messageSquare;
    }
    const path = work.path ?? "";
    if (work.id.startsWith("url:") || /\.html?$/i.test(path)) {
      return icons.globe;
    }
    if (/\.(png|jpe?g|webp|svg|gif|avif|bmp|ico|psd|heic|tiff?)$/i.test(path)) {
      return icons.image;
    }
    if (/\.(js|ts|py|css|jsx|tsx|sql|xml|json)$/i.test(path)) {
      return icons.fileCode;
    }
    return icons.fileText;
  }

  function paint() {
    remember();
    const focus = strip.contains(doc.activeElement);
    const previous = strip.querySelector(".is-current");
    if (previous) {
      observer?.unobserve(previous);
    }
    strip.replaceChildren();
    const track = doc.createElement("div");
    track.className = "pinkie-tab-track";
    for (const work of [{ id: "", title }, ...state.works]) {
      const tab = doc.createElement("div");
      tab.className = "pinkie-tab";
      tab.addEventListener("auxclick", (event) => {
        if (event.button === 1) {
          event.preventDefault();
          close(work.id);
        }
      });
      const selected = state.active === work.id;
      tab.classList.toggle("is-current", selected);
      const label = work.title || "作品";
      const button = control(label, () => void select(work.id), "pinkie-tab-label");
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(selected));
      const icon = doc.createElement("span");
      icon.className = "pinkie-tab-icon";
      icon.setAttribute("aria-hidden", "true");
      render(iconFor(work), icon);
      const text = doc.createElement("span");
      text.textContent = label;
      button.append(icon, text);
      tab.append(button);
      if (work.id) {
        button.setAttribute("aria-label", label + "，可关闭");
        tab.draggable = true;
        tab.addEventListener("dragstart", (event) => {
          dragging = work.id;
          event.dataTransfer?.setData("text/plain", work.title);
        });
        tab.addEventListener("dragend", () => {
          dragging = "";
        });
        tab.addEventListener("dragover", (event) => {
          if (dragging) {
            event.preventDefault();
          }
        });
        tab.addEventListener("drop", (event) => {
          if (!dragging) {
            return;
          }
          event.preventDefault();
          state.move(dragging, work.id);
          dragging = "";
          paint();
        });
        const dismiss = control("关闭 " + label, () => close(work.id), "pinkie-tab-close");
        dismiss.textContent = "×";
        tab.append(dismiss);
      } else if (state.unread) {
        button.setAttribute("aria-label", label + "，有新回答");
        tab.classList.add("has-reply");
      }
      (work.id ? track : strip).append(tab);
    }
    if (state.works.length) {
      const sep = doc.createElement("span");
      sep.className = "pinkie-tab-sep";
      sep.setAttribute("aria-hidden", "true");
      render(workBarIcons.chevronRight, sep);
      strip.append(sep, track);
    }
    const add = control(
      "打开作品或网页",
      () => {
        menu?.remove();
        menu = openTabMenu(ctx, add, key, open);
      },
      "pinkie-tab-add",
    );
    render(icons.plus, add);
    strip.append(add);
    syncChatFab();
    chatHeadTitleText.textContent = title || "新对话";
    const current = strip.querySelector<HTMLElement>(".is-current");
    if (focus) {
      current?.querySelector("button")?.focus({ preventScroll: true });
    }
    // paint() replaces every tab. Its first ResizeObserver delivery runs after
    // layout, before paint, even if the strip itself has not changed size.
    // Reading both rects here would flush the entire incoming conversation.
    if (observer && current) {
      observer.observe(current);
    } else {
      resize();
    }
  }

  async function show(alreadyOpen = false) {
    const work = state.works.find((entry) => entry.id === state.active);
    const keepFullscreen = Boolean(work && !work.url && fullscreen);
    leave({ keepFullscreen });
    paint();
    if (!work || !thread) {
      return;
    }
    displayed = work;
    if (work.url) {
      if (!alreadyOpen) {
        openChatWebsite(work.url);
      }
      return;
    }
    top = thread.scrollTop;
    const contentStage = doc.querySelector<HTMLElement>(".shell--chat > main.content");
    const stage = contentStage ?? thread.parentElement;
    if (!stage) {
      return;
    }
    const host = doc.createElement("div");
    panel = host;
    host.className = "pinkie-tab-panel";
    host.setAttribute("role", "tabpanel");
    host.setAttribute("aria-label", work.title);
    host.append(chatFab);
    stage.setAttribute("data-pinkie-tab-host", "");
    stage.append(host);
    const outlet =
      contentStage?.querySelector<HTMLElement>(":scope > openclaw-router-outlet") ?? null;
    if (outlet) {
      outlet.inert = true;
      hiddenSurface = outlet;
    }
    thread.inert = true;
    doc.documentElement.setAttribute("data-work-active", "");
    doc.documentElement.toggleAttribute("data-work-fullscreen", fullscreen);
    syncFullscreenButton();
    syncChatFab();
    workActions.hidden = false;

    await viewer(work.id, {
      v: work.v,
      panel: {
        host,
        position: work,
        ready(item, dispose) {
          if (panel !== host) {
            dispose();
            return;
          }
          work.latest = item.versions.at(-1)?.v;
          work.exists = item.exists;
          disposeViewer = dispose;
          work.title = item.title || item.path.split(/[\\/]/).pop() || "作品";
          work.path = item.path;
          host.setAttribute("aria-label", work.title);
          paint();
        },
        onTitle(nextTitle) {
          if (panel !== host) {
            return;
          }
          work.title = nextTitle;
          host.setAttribute("aria-label", nextTitle);
          paint();
        },
        onBeforePick() {
          closeQuickChat();
        },
        onPicked(text) {
          openQuickChat({ focusComposer: false });
          return prefillComposer(doc, text);
        },
        exit: (removed) => (removed ? close(work.id) : void select("")),
      },
    });
  }

  async function select(id: string) {
    if (id === state.active) {
      if (displayed?.url) {
        openChatWebsite(displayed.url);
      }
      return;
    }
    state.select(id);
    await show();
  }

  function sync() {
    const active = pane();
    const next = active?.querySelector<HTMLElement>(".chat-main > .chat-thread") ?? null;
    const header = doc.querySelector(".shell--chat .dashboard-header");
    const session = active?.state?.sessionKey || ctx.currentKey();
    if (!header || !next || !session) {
      leave();
      strip.remove();
      workActions.remove();
      thread = null;
      key = "";
      return false;
    }
    const usage = header.querySelector<HTMLElement>(".laolao-usage");
    if (usage && usage.tabIndex < 0) {
      usage.tabIndex = 0;
    }
    const changed = key !== session || next !== thread;
    if (changed) {
      leave();
      thread = next;
      key = session;
      state = sessions.get(key) ?? restore();
      sessions.set(key, state);
    }
    const row = active?.state?.sessionsResult?.sessions?.find((item) => item.key === key);
    const sidebar = Array.from(doc.querySelectorAll<HTMLElement>(".session-row-host")).find(
      (node) => node.dataset.sessionKey === key,
    );
    const usableTabTitle = (candidate: string | undefined | null): string => {
      const value = candidate?.trim() ?? "";
      if (
        !value ||
        value === key ||
        /^(?:agent:[a-z0-9_-]+:|(?:direct|dm|group|channel):[^\s]+$)/i.test(value)
      ) {
        return "";
      }
      return value;
    };
    const label =
      usableTabTitle(sidebar?.querySelector(".sidebar-recent-session__name")?.textContent) ||
      usableTabTitle(row?.label) ||
      usableTabTitle(row?.derivedTitle) ||
      usableTabTitle(row?.displayName) ||
      "新对话";
    const moved = strip.parentElement !== header;
    if (moved) {
      header.prepend(strip);
    }
    if (workActions.parentElement !== header) {
      header.append(workActions);
    }
    const renamed = label !== title;
    title = label;
    if (changed) {
      void show();
    } else if (moved || renamed) {
      paint();
    }
    return true;
  }

  async function open(id: string, options: OpenViewerOptions = {}) {
    if (options.libraryPage || !sync()) {
      return viewer(id, options);
    }
    const data = cards();
    const item = data.key === key ? data.items.find((entry) => entry.id === id) : undefined;
    const existing = state.works.find((work) => work.id === id);
    if (state.active === id && panel && (options.v === undefined || existing?.v === options.v)) {
      closeQuickChat();
      return;
    }
    if (existing && options.v !== undefined) {
      if (existing.v !== options.v && existing.latest !== options.v) {
        existing.scroll = 0;
      }
      existing.v = options.v;
    }
    state.add({ id, title: item?.title || "作品", path: item?.path || "", v: options.v });
    await show();
  }

  // Window capture precedes the desktop material action menu on document.
  // Intercept only exact indexed paths in this conversation.
  const click = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element) || !thread?.contains(target)) {
      return;
    }
    const link = target.closest<HTMLElement>(
      ".markdown-file-link[data-file-path], [data-pk-attachment-path], [data-laolao-material-path], a[href^='file:']",
    );
    const action = target.closest("button");
    if (
      !link ||
      (action &&
        action !== link &&
        !action.matches(".laolao-delivery-card__button.is-primary, .laolao-delivery-card__play"))
    ) {
      return;
    }
    const path =
      link.dataset.filePath ||
      link.dataset.pkAttachmentPath ||
      link.dataset.laolaoMaterialPath ||
      link.getAttribute("href");
    const data = cards();
    if (!path || data.key !== key) {
      return;
    }
    let normalized = normalizePath(path);
    if (/^file:/i.test(path)) {
      try {
        normalized = normalizePath(decodeURIComponent(path));
      } catch {
        return;
      }
    }
    const item = data.items.find((entry) => normalizePath(entry.path) === normalized);
    if (!item) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    void open(item.id);
  };

  const resize = () => {
    const current = strip.querySelector<HTMLElement>(".pinkie-tab.is-current");
    if (current) {
      const sRect = strip.getBoundingClientRect();
      const cRect = current.getBoundingClientRect();
      if (cRect.left < sRect.left) {
        strip.scrollLeft += cRect.left - sRect.left;
      } else if (cRect.right > sRect.right) {
        strip.scrollLeft += cRect.right - sRect.right;
      }
    }
  };

  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : undefined;
  observer?.observe(strip);

  const keyboard = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || !strip.isConnected) {
      return;
    }
    if (
      overlayOpen &&
      event.key === "Escape" &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      if (doc.querySelector(".chat-main :popover-open, .chat-main details[open], dialog[open]")) {
        return;
      }
      event.preventDefault();
      closeQuickChat();
      chatFab.focus({ preventScroll: true });
      return;
    }
    if (!event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }
    if (event.key.toLowerCase() === "w" && !event.shiftKey) {
      event.preventDefault();
      close(state.active);
    } else if (event.key === "Tab" && state.works.length) {
      event.preventDefault();
      const ids = ["", ...state.works.map((work) => work.id)];
      void select(
        ids[(ids.indexOf(state.active) + (event.shiftKey ? -1 : 1) + ids.length) % ids.length],
      );
    }
  };

  const forget = (event: Event) => {
    const session = (event as CustomEvent<string>).detail;
    sessions.delete(session);
    try {
      ctx.win.sessionStorage.removeItem(memoryKey(session));
    } catch {
      /* unavailable */
    }
    if (key === session) {
      state = new ChatTabSet();
      void show();
    }
  };

  const website = (event: Event) => {
    const url = (event as CustomEvent<string>).detail;
    if (typeof url !== "string" || !URL.canParse(url) || !/^https?:\/\//i.test(url) || !sync()) {
      return;
    }
    if (displayed?.url) {
      displayed = undefined;
    }
    state.add({ id: "url:" + url, url, path: "", title: new URL(url).host });
    void show(true);
  };

  doc.addEventListener("pinkie:workspace-url", website);
  ctx.win.addEventListener("pinkie:forget-work-tabs", forget);
  ctx.win.addEventListener("keydown", keyboard);
  ctx.win.addEventListener("click", click, true);

  return {
    open,
    sync,
    refresh() {
      const data = cards();
      if (data.key !== key) {
        return;
      }
      for (const work of state.works) {
        const item = data.items.find((entry) => entry.id === work.id);
        if (!item || work.latest === undefined) {
          continue;
        }
        if (
          Number(item.version) > work.latest ||
          (item.exists !== undefined && work.exists !== item.exists)
        ) {
          work.v = undefined;
          work.latest = undefined;
          if (work === displayed) {
            const wasOverlay = overlayOpen;
            void show().then(() => {
              if (wasOverlay && displayed === work) {
                openQuickChat({ focusComposer: false });
              }
            });
          }
        }
      }
    },
    reply() {
      if (!state.active || overlayOpen || state.unread) {
        return;
      }
      state.unread = true;
      paint();
    },
    dispose() {
      doc.removeEventListener("pinkie:workspace-url", website);
      ctx.win.removeEventListener("pinkie:forget-work-tabs", forget);
      ctx.win.removeEventListener("keydown", keyboard);
      ctx.win.removeEventListener("click", click, true);
      leave();
      strip.remove();
      workActions.remove();
      observer?.disconnect();
      sessions.clear();
    },
  };
}
