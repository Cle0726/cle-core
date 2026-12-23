import { forkEntryId, type ForkHistoryEntry } from "../../pages/chat/session-cards.ts";
import { dateLabel, searchRanges } from "../session-list-tree.ts";

type SearchHit = {
  key: string;
  title?: string;
  snippet?: string;
  hitRanges?: unknown;
  updatedAt?: number;
  entryId?: string;
};
type SearchReply = { ok?: boolean; error?: string; results?: SearchHit[] };

export type SessionSearch = { close: () => void };

type SearchOptions = {
  agentId: string;
  mode: string;
  request: (params: {
    agentId: string;
    mode: string;
    query: string;
    includeArchived: boolean;
    limit: number;
  }) => Promise<SearchReply>;
  current: () => boolean;
  opener: () => HTMLElement | null;
  onClose: () => void;
  open: (hit: SearchHit) => void;
};

const composingKey = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function appendSnippet(node: HTMLElement, hit: SearchHit) {
  const text = String(hit.snippet || "");
  let offset = 0;
  for (const [start, end] of searchRanges(text, hit.hitRanges)) {
    node.append(document.createTextNode(text.slice(offset, start)));
    node.append(element("mark", "", text.slice(start, end)));
    offset = end;
  }
  node.append(document.createTextNode(text.slice(offset)));
}

/** Body-level search popover matching the Product session-list contract. */
export function openSessionSearch(options: SearchOptions): SessionSearch {
  const mask = element("div", "pinkie-session-search-mask");
  const dialog = element("section", "pinkie-session-search-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", "搜索当前模式的会话");
  const input = element("input", "pinkie-session-search-input");
  input.type = "search";
  input.placeholder = "搜索当前模式的会话和聊天内容";
  input.setAttribute("aria-label", input.placeholder);
  const filter = element("label", "pinkie-session-search-filter");
  const include = element("input");
  include.type = "checkbox";
  include.setAttribute("aria-label", "包含已归档会话");
  filter.append(include, document.createTextNode("含已归档"));
  const results = element("div", "pinkie-session-search-results");
  results.setAttribute("role", "listbox");
  results.setAttribute("aria-label", "搜索结果");
  const status = element("div", "pinkie-session-search-status", "输入关键词搜索当前模式");
  status.setAttribute("role", "status");
  dialog.append(input, filter, status, results);
  mask.append(dialog);
  document.body.append(mask);

  let timer = 0;
  let serial = 0;
  let items: SearchHit[] = [];
  let selected = 0;
  let closed = false;
  let composing = false;

  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    serial++;
    window.clearTimeout(timer);
    document.removeEventListener("keydown", escape, true);
    mask.remove();
    options.onClose();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || composing || composingKey(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    close();
    // Only Escape restores focus; re-query the opener in case Lit redrew it.
    if (options.current() && document.activeElement === document.body) {
      options.opener()?.focus({ preventScroll: true });
    }
  };
  document.addEventListener("keydown", escape, true);

  const open = (hit: SearchHit | undefined) => {
    if (hit && options.current()) {
      close();
      options.open(hit);
    }
  };
  const paint = () => {
    const refocus = results.contains(document.activeElement);
    results.replaceChildren();
    items.forEach((hit, index) => {
      const row = element("button", "pinkie-session-search-result");
      row.type = "button";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === selected));
      row.setAttribute("aria-label", "打开会话：" + (hit.title || "新会话"));
      const excerpt = element("span", "pinkie-session-search-snippet");
      appendSnippet(excerpt, hit);
      row.append(
        element("span", "pinkie-session-search-title", hit.title || "新会话"),
        excerpt,
        element("span", "pinkie-session-search-time", dateLabel(hit.updatedAt)),
      );
      row.addEventListener("click", () => open(hit));
      const select = (event: Event) => {
        if (
          selected === index ||
          (event.type === "pointermove" && results.contains(document.activeElement))
        ) {
          return;
        }
        results.children[selected]?.setAttribute("aria-selected", "false");
        selected = index;
        row.setAttribute("aria-selected", "true");
      };
      row.addEventListener("focus", select);
      row.addEventListener("pointermove", select);
      results.append(row);
    });
    if (refocus) {
      ((results.children[selected] as HTMLElement | undefined) ?? input).focus({
        preventScroll: true,
      });
    }
  };
  function schedule() {
    window.clearTimeout(timer);
    const id = ++serial;
    const query = input.value.trim();
    items = [];
    selected = 0;
    paint();
    if (composing) {
      return;
    }
    if (!query) {
      status.textContent = "输入关键词搜索当前模式";
      return;
    }
    status.textContent = "正在搜索…";
    timer = window.setTimeout(async () => {
      if (closed || id !== serial || !options.current()) {
        return;
      }
      try {
        const reply = await options.request({
          agentId: options.agentId,
          mode: options.mode,
          query,
          includeArchived: include.checked,
          limit: 30,
        });
        if (closed || id !== serial || !options.current()) {
          return;
        }
        if (reply?.ok === false) {
          throw new Error(reply.error || "搜索暂不可用");
        }
        items = Array.isArray(reply?.results)
          ? reply.results.filter((hit) =>
              String(hit?.key || "").startsWith("agent:" + options.agentId + ":"),
            )
          : [];
        status.textContent = items.length ? `找到 ${items.length} 条结果` : "没有找到匹配的会话";
        paint();
      } catch (error) {
        if (!closed && id === serial && options.current()) {
          status.textContent = error instanceof Error ? error.message : "搜索暂不可用";
        }
      }
    }, 200);
  }
  input.addEventListener("compositionstart", () => {
    composing = true;
    schedule();
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    schedule();
  });
  input.addEventListener("input", (event) => {
    if (!(event as InputEvent).isComposing) {
      schedule();
    }
  });
  include.addEventListener("change", schedule);
  mask.addEventListener("pointerdown", (event) => {
    if (event.target === mask) {
      close();
    }
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || composing || composingKey(event)) {
      return;
    }
    if (event.key === "Enter" && event.target === input && items.length) {
      event.preventDefault();
      open(items[selected]);
    } else if (event.key === "Tab" && !event.altKey && !event.metaKey && !event.ctrlKey) {
      const stops = [input, include, ...(Array.from(results.children) as HTMLElement[])];
      const step = event.shiftKey ? -1 : 1;
      event.preventDefault();
      const index = stops.indexOf(event.target as HTMLElement);
      stops[(index + step + stops.length) % stops.length].focus();
    } else if (items.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      selected = (selected + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      paint();
      results.children[selected]?.scrollIntoView?.({ block: "nearest" });
    }
  });
  input.focus();
  return { close };
}

/** Navigate-to-message handoff; never scroll an unrelated active pane. */
export function scrollToSessionSearchHit(
  hit: SearchHit,
  current: () => boolean,
  toast: (text: string) => void,
): () => void {
  if (!hit.entryId) {
    return () => {};
  }
  const deadline = Date.now() + 15_000;
  let timer = 0;
  let lastPage = 0;
  let highlighted: HTMLElement | undefined;
  type Pane = HTMLElement & {
    active?: boolean;
    state?: { sessionKey?: string; chatMessages?: ForkHistoryEntry[] };
  };
  const find = () => {
    if (current()) {
      const panes = [...document.querySelectorAll<Pane>("openclaw-chat-pane")];
      const pane = panes.find((item) => item.active === true) ?? panes[0];
      if (pane?.state?.sessionKey === hit.key) {
        const excerpt = String(hit.snippet || "")
          .replace(/^…|…$/g, "")
          .replace(/\s+/g, " ")
          .trim();
        const messages = [...pane.querySelectorAll<HTMLElement>("[data-message-id]")];
        const target =
          messages.find(
            (item) =>
              [hit.entryId, "msg:" + hit.entryId, "message:" + hit.entryId].includes(
                item.dataset.messageId ?? "",
              ) ||
              forkEntryId(item.dataset.messageId ?? "", pane.state?.chatMessages) === hit.entryId,
          ) ??
          (excerpt
            ? messages.find((item) =>
                (item.dataset.messageText || "").replace(/\s+/g, " ").includes(excerpt),
              )
            : undefined);
        if (target) {
          target.scrollIntoView?.({ block: "center", behavior: "auto" });
          target.classList.add("pinkie-search-hit");
          highlighted = target;
          timer = window.setTimeout(() => target.classList.remove("pinkie-search-hit"), 3000);
          return;
        }
        const earlier = pane.querySelector<HTMLButtonElement>(
          "[data-pinkie-load-earlier]:not(:disabled)",
        );
        if (earlier && Date.now() - lastPage > 750) {
          lastPage = Date.now();
          earlier.click();
        }
      }
    }
    if (Date.now() < deadline) {
      timer = window.setTimeout(find, 150);
    } else if (current()) {
      toast("已打开会话，暂时找不到命中的消息");
    }
  };
  timer = window.setTimeout(find, 100);
  return () => {
    window.clearTimeout(timer);
    highlighted?.classList.remove("pinkie-search-hit");
  };
}
