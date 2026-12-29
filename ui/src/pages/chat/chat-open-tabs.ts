import { render } from "lit";
import { icons } from "../../components/icons.ts";
import type { ArtifactHostContext } from "./artifact-dialogs.ts";
import type { OpenViewerOptions } from "./artifact-viewer.ts";

type Work = { id: string; title: string; path: string; v?: number | string };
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
    if (id && !this.works.some((work) => work.id === id)) return;
    this.active = id;
    if (!id) this.unread = false;
  }

  add(work: Work) {
    const found = this.works.find((entry) => entry.id === work.id);
    if (!found) this.works.push(work);
    this.select(work.id);
    return found ?? work;
  }

  close(id: string) {
    const index = this.works.findIndex((work) => work.id === id);
    if (index < 0) return;
    this.works.splice(index, 1);
    if (this.active === id) this.select(this.works[index - 1]?.id ?? "");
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
  let key = "";
  let state = new ChatTabSet();
  let title = "";
  let thread: HTMLElement | null = null;
  let panel: HTMLElement | null = null;
  let disposeViewer: (() => void) | undefined;
  let top = 0;
  const size = () => {
    if (!thread || !panel) return;
    panel.style.top = thread.offsetTop + "px";
    panel.style.height = thread.offsetHeight + "px";
  };
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(size) : null;
  function leave() {
    disposeViewer?.();
    disposeViewer = undefined;
    resize?.disconnect();
    if (panel && thread) {
      thread.inert = false;
      thread.classList.remove("pinkie-thread-away");
      thread.scrollTop = top;
    }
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
  function paint() {
    const focus = strip.contains(doc.activeElement);
    strip.replaceChildren();
    const track = doc.createElement("div");
    track.className = "pinkie-tab-track";
    for (const work of [{ id: "", title }, ...state.works]) {
      const tab = doc.createElement("div");
      tab.className = "pinkie-tab";
      const selected = state.active === work.id;
      tab.classList.toggle("is-current", selected);
      const label = work.title || "作品";
      const button = control(label, () => void select(work.id), "pinkie-tab-label");
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(selected));
      const text = doc.createElement("span");
      text.textContent = label;
      if (!work.id && state.works.length) {
        const icon = doc.createElement("span");
        icon.className = "pinkie-tab-icon";
        icon.setAttribute("aria-hidden", "true");
        render(icons.messageSquare, icon);
        button.append(icon);
      }
      button.append(text);
      tab.append(button);
      if (work.id) {
        button.setAttribute("aria-label", label + "，可关闭");
        const close = control(
          "关闭 " + label,
          () => {
            state.close(work.id);
            void show();
          },
          "pinkie-tab-close",
        );
        close.textContent = "×";
        tab.append(close);
      } else if (state.unread) {
        button.setAttribute("aria-label", label + "，有新回答");
        tab.classList.add("has-reply");
      }
      (work.id ? track : strip).append(tab);
    }
    if (state.works.length) strip.append(track);
    const current = strip.querySelector<HTMLElement>(".is-current");
    if (focus) current?.querySelector("button")?.focus({ preventScroll: true });
    current?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
  }

  async function show() {
    leave();
    paint();
    const work = state.works.find((entry) => entry.id === state.active);
    if (!work || !thread) return;
    top = thread.scrollTop;
    thread.inert = true;
    thread.classList.add("pinkie-thread-away");
    const host = doc.createElement("div");
    panel = host;
    host.className = "pinkie-tab-panel";
    host.setAttribute("role", "tabpanel");
    host.setAttribute("aria-label", work.title);
    thread.after(host);
    size();
    resize?.observe(thread);
    await viewer(work.id, {
      v: work.v,
      panel: {
        host,
        ready(item, dispose) {
          disposeViewer = dispose;
          work.title = item.title || item.path.split(/[\\/]/).pop() || "作品";
          work.path = item.path;
          host.setAttribute("aria-label", work.title);
          paint();
        },
        exit: () => void select(""),
      },
    });
  }
  async function select(id: string) {
    if (id === state.active) return;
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
      thread = null;
      key = "";
      return false;
    }
    const usage = header.querySelector<HTMLElement>(".laolao-usage");
    if (usage && usage.tabIndex < 0) usage.tabIndex = 0;
    const changed = key !== session || next !== thread;
    if (changed) {
      leave();
      thread = next;
      key = session;
      state = sessions.get(key) ?? new ChatTabSet();
      sessions.set(key, state);
    }
    const row = active?.state?.sessionsResult?.sessions?.find((item) => item.key === key);
    const sidebar = Array.from(doc.querySelectorAll<HTMLElement>(".session-row-host")).find(
      (node) => node.dataset.sessionKey === key,
    );
    const label =
      sidebar?.querySelector(".sidebar-recent-session__name")?.textContent?.trim() ||
      row?.label ||
      row?.derivedTitle ||
      (row?.displayName !== key && row?.displayName) ||
      "新对话";
    const moved = strip.parentElement !== header;
    if (moved) header.prepend(strip);
    const renamed = label !== title;
    title = label;
    if (changed) void show();
    else if (moved || renamed) paint();
    return true;
  }
  async function open(id: string, options: OpenViewerOptions = {}) {
    if (options.libraryPage || !sync()) return viewer(id, options);
    const data = cards();
    const item = data.key === key ? data.items.find((entry) => entry.id === id) : undefined;
    if (state.active === id && panel) return;
    state.add({ id, title: item?.title || "作品", path: item?.path || "", v: options.v });
    await show();
  }
  const click = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const target = event.target;
    if (!(target instanceof Element) || !thread?.contains(target)) return;
    const link = target.closest<HTMLElement>(
      ".markdown-file-link[data-file-path], [data-pk-attachment-path], [data-laolao-material-path]",
    );
    if (!link || (target.closest("button") && target.closest("button") !== link)) return;
    const path =
      link.dataset.filePath || link.dataset.pkAttachmentPath || link.dataset.laolaoMaterialPath;
    const data = cards();
    if (!path || data.key !== key) return;
    const item = data.items.find((entry) => normalizePath(entry.path) === normalizePath(path));
    if (!item) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void open(item.id);
  };
  doc.addEventListener("click", click, true);
  return {
    open,
    sync,
    reply() {
      if (!state.active) return;
      state.unread = true;
      paint();
    },
    dispose() {
      doc.removeEventListener("click", click, true);
      leave();
      strip.remove();
      sessions.clear();
    },
  };
}
