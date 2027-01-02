import { render } from "lit";
import { icons } from "../../components/icons.ts";
import {
  hasActiveMaterialBridge,
  requestActiveMaterialAction,
  showActiveMaterialToast,
} from "../config/material-preview-panel.ts";
import {
  extensionOf,
  normalizePath as normalizeLocalPath,
  previewKind,
  resolveRelativeFileCandidates,
  targetFromPath,
  type MaterialTarget,
} from "../config/material-preview-paths.ts";
import type { ArtifactHostContext } from "./artifact-dialogs.ts";
import { artifactCanOpen, artifactOutputPreview } from "./artifact-output-preview.ts";
import { COMPOSER, prefillComposer } from "./artifact-pick.ts";
import type { OpenViewerOptions } from "./artifact-viewer.ts";
import { openTabMenu } from "./chat-tab-menu.ts";
import { createWorkBar, workBarIcons } from "./chat-work-bar.ts";
import { hideChatWebsite, openChatWebsite } from "./link-viewer-boot.ts";

type Work = {
  id: string;
  title: string;
  path: string;
  v?: number | string;
  url?: string;
  file?: string;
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
  let fileProbeSeq = 0;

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
        .filter((work) => !work.url && !work.file)
        .map((work) => ({ id: work.id, title: work.title }));
      if (!works.length) {
        ctx.win.sessionStorage.removeItem(memoryKey(key));
      } else {
        ctx.win.sessionStorage.setItem(
          memoryKey(key),
          JSON.stringify({
            works,
            active:
              state.active.startsWith("url:") || state.active.startsWith("file:")
                ? ""
                : state.active,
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

    if (work.file) {
      renderLocalFileTab(host, work);
      return;
    }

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

  function renderLocalFileTab(host: HTMLElement, work: Work) {
    const filePath = work.file || work.path;
    const target: MaterialTarget = {
      path: filePath,
      name: work.title || filePath.split(/[\\/]/).pop() || "文件",
      kind: previewKind(filePath),
    };
    const inline = doc.createElement("div");
    inline.className = "pinkie-art-inline";
    const box = doc.createElement("section");
    box.className = "pinkie-art-view";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", `${target.name} 预览`);

    const canOpen = artifactCanOpen(ctx.win, target.path);
    const more = doc.createElement("div");
    more.className = "pinkie-work-more";
    more.popover = "auto";
    more.setAttribute("role", "menu");
    const actions = doc.createElement("div");
    actions.className = "pinkie-art-view__actions";
    const makeMenuBtn = (label: string, run: () => void, extraClass = "") => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = extraClass ? `pinkie-art-btn ${extraClass}` : "pinkie-art-btn";
      btn.textContent = label;
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        more.hidePopover?.();
        run();
      });
      return btn;
    };
    const saveBtn = makeMenuBtn("保存到下载", () => {
      void requestActiveMaterialAction(ctx.win, target, "save")
        .then((result) => {
          showActiveMaterialToast(ctx.win, {
            message: `已保存到下载：「${target.name}」`,
            path: typeof result.path === "string" ? result.path : target.path,
            actionLabel: ctx.revealLabel(),
          });
        })
        .catch((error: unknown) => {
          ctx.toast(error instanceof Error ? error.message : "保存文件失败。");
        });
    });
    const revealBtn = makeMenuBtn(ctx.revealLabel(), () => {
      void Promise.resolve(ctx.revealFile(target.path)).catch(() => {
        void requestActiveMaterialAction(ctx.win, target, "reveal").catch(() => {});
      });
    });
    const closeTabBtn = makeMenuBtn("关闭标签页", () => close(work.id), "pinkie-art-btn--quiet");
    actions.append(saveBtn, revealBtn, closeTabBtn);
    more.append(actions);

    let closed = false;
    let loadSeq = 0;
    let loadLife: AbortController | undefined;

    const workBar = createWorkBar({
      path: target.path,
      canOpen,
      onBack: () => {},
      onForward: () => {},
      onReload: () => void loadContent(),
      onOpen: () => {
        if (canOpen) {
          void Promise.resolve(ctx.openFile(target.path)).catch(() => {
            void requestActiveMaterialAction(ctx.win, target, "open-default").catch(() => {});
          });
        }
      },
      onToggleMenu: (anchor) => {
        const rect = anchor.getBoundingClientRect();
        more.style.right = `${Math.max(6, ctx.win.innerWidth - rect.right)}px`;
        more.style.top = `${rect.bottom + 6}px`;
        more.togglePopover?.();
      },
    });
    workBar.bar.append(more);

    const body = doc.createElement("div");
    body.className = "pinkie-art-view__body";
    const status = doc.createElement("p");
    status.className = "pinkie-art-status";
    status.setAttribute("role", "status");
    box.append(workBar.bar, body, status);
    inline.append(box);
    host.prepend(inline);

    disposeViewer = () => {
      if (closed) {
        return;
      }
      closed = true;
      loadSeq += 1;
      loadLife?.abort();
      inline.remove();
    };

    const renderFallback = (message: string) => {
      if (closed) {
        return;
      }
      const ext = extensionOf(target.path).toUpperCase();
      const boxEl = doc.createElement("div");
      boxEl.className = "pinkie-art-fallback";
      boxEl.append(ctx.icon(target.kind === "image" ? "image" : "doc"));
      const strong = doc.createElement("strong");
      strong.textContent = target.name;
      const small = doc.createElement("small");
      small.textContent = ext || "文件";
      const p = doc.createElement("p");
      p.textContent = message;
      boxEl.append(strong, small, p);
      const revealFallback = makeMenuBtn(ctx.revealLabel(), () => {
        void Promise.resolve(ctx.revealFile(target.path)).catch(() => {
          void requestActiveMaterialAction(ctx.win, target, "reveal").catch(() => {});
        });
      });
      boxEl.append(revealFallback);
      if (canOpen) {
        boxEl.append(
          makeMenuBtn("用默认应用打开", () => {
            void Promise.resolve(ctx.openFile(target.path)).catch(() => {
              void requestActiveMaterialAction(ctx.win, target, "open-default").catch(() => {});
            });
          }),
        );
      }
      body.replaceChildren(boxEl);
    };

    const hasMacWorkspaceBridge = () => {
      const webkit = ctx.win["webkit"] as
        | { messageHandlers?: { laolaoMaterialPreview?: { postMessage?: unknown } } }
        | undefined;
      return typeof webkit?.messageHandlers?.laolaoMaterialPreview?.postMessage === "function";
    };

    const loadContent = async () => {
      loadSeq += 1;
      const seq = loadSeq;
      loadLife?.abort();
      loadLife = new AbortController();
      const signal = loadLife.signal;
      const isCurrent = () => !closed && seq === loadSeq && host.isConnected && panel === host;

      const loading = doc.createElement("p");
      loading.className = "pinkie-art-loading";
      loading.textContent = "正在打开…";
      body.replaceChildren(loading);
      body.setAttribute("aria-busy", "true");

      try {
        if (target.kind === "external") {
          renderFallback("这类文件在碧琪里还看不了预览。");
          return;
        }
        let result: { url?: string; src?: unknown; ok?: boolean } | null = null;
        if (hasMacWorkspaceBridge()) {
          try {
            const ws = await requestActiveMaterialAction(ctx.win, target, "workspace");
            if (!isCurrent()) {
              return;
            }
            if (typeof ws.url === "string" && /^clekk-material:\/\/workspace\//i.test(ws.url)) {
              const frame = doc.createElement("iframe");
              frame.className = "pinkie-art-frame";
              frame.title = `${target.name} 预览`;
              frame.src = ws.url;
              body.replaceChildren(frame);
              return;
            }
            result = ws;
          } catch (wsError: unknown) {
            if (!isCurrent()) {
              return;
            }
            const msg = wsError instanceof Error ? wsError.message : "";
            if (!/不支持这个文件操作/.test(msg)) {
              throw wsError;
            }
          }
        }
        if (!result) {
          result = await requestActiveMaterialAction(ctx.win, target, "open");
        }
        if (!isCurrent()) {
          return;
        }
        const source =
          (typeof result.url === "string" && result.url) ||
          (typeof result.src === "string" && result.src) ||
          "";
        if (!source) {
          throw new Error("预览地址为空。");
        }
        body.replaceChildren();
        const documents = artifactOutputPreview(ctx.win) as
          | {
              isDocument?: (path: string) => boolean;
              fromNative?: (
                hostEl: HTMLElement,
                item: MaterialTarget,
                src: string,
                abortSignal?: AbortSignal,
              ) => Promise<void>;
            }
          | undefined;
        if (
          /^data:/i.test(source) &&
          documents?.isDocument?.(target.path) === true &&
          typeof documents.fromNative === "function"
        ) {
          await documents.fromNative(body, target, source, signal);
          return;
        }
        if (["word", "sheet", "slides"].includes(target.kind)) {
          renderFallback("此文档暂时无法预览，可以用默认应用打开。");
          return;
        }
        if (target.kind === "image") {
          const img = doc.createElement("img");
          img.className = "pinkie-art-view__img";
          img.alt = target.name;
          img.src = source;
          img.addEventListener("error", () => renderFallback("图片损坏或当前环境无法解码。"), {
            once: true,
            signal,
          });
          body.append(img);
          void import("./artifact-inspect.ts")
            .then(({ zoomImage }) => {
              if (isCurrent() && img.isConnected) {
                zoomImage(body, img);
              }
            })
            .catch(() => {});
          return;
        }
        if (target.kind === "video" || target.kind === "audio") {
          const wrap = doc.createElement("div");
          wrap.className = "pinkie-doc-preview";
          const media = doc.createElement(target.kind === "video" ? "video" : "audio");
          media.src = source;
          media.controls = true;
          media.preload = "metadata";
          media.setAttribute("aria-label", target.name);
          if (target.kind === "video") {
            media.setAttribute("playsinline", "");
          }
          wrap.append(media);
          body.append(wrap);
          return;
        }
        if (target.kind === "pdf" || target.kind === "html" || target.kind === "text") {
          const frame = doc.createElement("iframe");
          frame.className = "pinkie-art-frame";
          frame.title = `${target.name} 预览`;
          if (target.kind === "html") {
            frame.setAttribute("sandbox", "allow-scripts");
            frame.referrerPolicy = "no-referrer";
          } else if (target.kind === "text") {
            frame.setAttribute("sandbox", "");
          }
          frame.src = source;
          body.append(frame);
          return;
        }
        renderFallback("这类文件在碧琪里还看不了预览。");
      } catch (error: unknown) {
        if (isCurrent()) {
          renderFallback(
            error instanceof Error && error.message ? error.message : "预览没有打开。",
          );
        }
      } finally {
        if (isCurrent()) {
          body.removeAttribute("aria-busy");
        }
      }
    };

    void loadContent();
  }

  function activeWorkspaceRoots(): string[] {
    const roots: string[] = [];
    const addRoot = (candidate: unknown) => {
      const normalized = normalizeLocalPath(candidate);
      if (normalized && !roots.includes(normalized)) {
        roots.push(normalized);
      }
    };
    const scopeEl = doc.getElementById("laolao-project-scope");
    if (scopeEl) {
      const rawScope = (scopeEl.getAttribute("title") || scopeEl.textContent || "").trim();
      const marker = "当前项目 · ";
      if (rawScope.startsWith(marker)) {
        addRoot(rawScope.slice(marker.length).trim());
      }
    }
    const sidebar = ctx.win["__laolaoSidebar"] as
      | {
          state?: {
            projects?: Record<string, unknown>;
            projectFolders?: Record<string, unknown>;
          };
        }
      | undefined;
    const projects = sidebar?.state?.projects;
    const projectFolders = sidebar?.state?.projectFolders;
    if (projects && projectFolders) {
      let session = key;
      if (!session) {
        try {
          session = new URLSearchParams(ctx.win.location?.search ?? "").get("session") ?? "";
        } catch {
          session = "";
        }
      }
      if (session) {
        const matched = Object.keys(projects).find((name) => {
          const keys = projects[name];
          return Array.isArray(keys) && keys.includes(session);
        });
        if (matched) {
          addRoot(projectFolders[matched]);
        }
      }
    }
    const railPath = doc
      .querySelector(
        '.chat-workspace-rail:not([data-laolao-fallback-rail="1"]) .chat-workspace-rail__path',
      )
      ?.textContent?.trim();
    if (railPath) {
      addRoot(railPath);
    }
    return roots;
  }

  function candidatesFromLinkPath(rawPath: string): MaterialTarget[] {
    let cleaned = rawPath.trim();
    if (!cleaned) {
      return [];
    }
    if (/^file:/i.test(cleaned)) {
      try {
        const pathname = decodeURIComponent(new URL(cleaned).pathname);
        cleaned = pathname.replace(/^\/([a-z]:[\\/])/i, "$1");
      } catch {
        try {
          cleaned = decodeURIComponent(cleaned);
        } catch {
          return [];
        }
      }
    }
    const direct = targetFromPath(cleaned);
    if (direct) {
      return [direct];
    }
    return resolveRelativeFileCandidates(cleaned, activeWorkspaceRoots());
  }

  function findMatchingArtifact(
    items: Work[],
    rawPath: string,
    candidates: MaterialTarget[],
  ): Work | undefined {
    const normalizedCandidates = new Set(candidates.map((c) => normalizePath(c.path)));
    let directNormalized = normalizePath(rawPath);
    if (/^file:/i.test(rawPath)) {
      try {
        directNormalized = normalizePath(decodeURIComponent(rawPath));
      } catch {
        directNormalized = "";
      }
    }
    if (directNormalized) {
      normalizedCandidates.add(directNormalized);
    }
    const exact = items.find((entry) => normalizedCandidates.has(normalizePath(entry.path)));
    if (exact) {
      return exact;
    }
    const cleanRel = rawPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/^(?:\.\/)+/, "");
    if (
      cleanRel &&
      !cleanRel.includes("://") &&
      !cleanRel.startsWith("/") &&
      !/^[a-z]:\//i.test(cleanRel)
    ) {
      const suffix = "/" + cleanRel;
      return items.find((entry) => {
        const norm = normalizePath(entry.path);
        return norm === cleanRel || norm.endsWith(suffix);
      });
    }
    return undefined;
  }

  async function openLocalFile(pathOrTarget: string | MaterialTarget) {
    if (!sync()) {
      return;
    }
    const target = typeof pathOrTarget === "string" ? targetFromPath(pathOrTarget) : pathOrTarget;
    if (!target) {
      return;
    }
    const data = cards();
    if (data.key === key) {
      const matched = data.items.find(
        (entry) => normalizePath(entry.path) === normalizePath(target.path),
      );
      if (matched) {
        await open(matched.id);
        return;
      }
    }
    const id = "file:" + normalizePath(target.path);
    if (state.active === id && panel) {
      closeQuickChat();
      return;
    }
    state.add({
      id,
      title: target.name,
      path: target.path,
      file: target.path,
    });
    await show();
  }

  // Window capture precedes the desktop material action menu on document.
  // Jump clicked chat file links straight into the chat tab strip (matching
  // indexed artifacts first, then verified local workspace files).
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
    if (!(target instanceof Element)) {
      return;
    }
    const chatMain = thread?.parentElement ?? null;
    const inChatSurface =
      Boolean(thread?.contains(target)) ||
      Boolean(chatMain?.querySelector(".pk-eng-stage")?.contains(target));
    if (!inChatSurface) {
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
    if (!path) {
      return;
    }
    const candidates = candidatesFromLinkPath(path);
    const data = cards();
    if (data.key === key) {
      const item = findMatchingArtifact(data.items, path, candidates);
      if (item) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void open(item.id);
        return;
      }
    }
    if (candidates.length === 0 || !hasActiveMaterialBridge(ctx.win)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const probeId = ++fileProbeSeq;
    const originSession = key;
    void (async () => {
      let lastError = "";
      for (const candidate of candidates) {
        if (probeId !== fileProbeSeq || key !== originSession) {
          return;
        }
        try {
          await requestActiveMaterialAction(ctx.win, candidate, "check");
          if (probeId === fileProbeSeq && key === originSession) {
            await openLocalFile(candidate);
          }
          return;
        } catch (error: unknown) {
          const msg = error instanceof Error ? error.message : "";
          if (!lastError || (/不存在|已移动|已删除|没有找到|原位置/.test(lastError) && msg)) {
            lastError = msg;
          }
        }
      }
      if (probeId === fileProbeSeq && key === originSession) {
        ctx.toast(lastError || "这个文件不存在或无法打开。");
      }
    })();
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

  const openFileTabEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ path?: unknown }>).detail;
    const raw = typeof detail?.path === "string" ? detail.path : "";
    if (!raw || !sync()) {
      return;
    }
    const target = targetFromPath(raw);
    if (!target) {
      return;
    }
    event.preventDefault();
    void openLocalFile(target);
  };

  doc.addEventListener("pinkie:workspace-url", website);
  doc.addEventListener("pinkie:open-file-tab", openFileTabEvent);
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
      fileProbeSeq += 1;
      doc.removeEventListener("pinkie:workspace-url", website);
      doc.removeEventListener("pinkie:open-file-tab", openFileTabEvent);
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
