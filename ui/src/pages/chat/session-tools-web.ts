/**
 * C4 web switch + source badges (laolao-session-tools.js "C3 / C4 composer
 * chips", C4 part): the 联网 chip in the composer chip row, and for each
 * finished assistant turn the URLs found in that turn's web_search /
 * web_fetch / pinkie_search results — `[n]` in the reply becomes a cite badge
 * and a 「来源：」 row sits above the group footer.
 */
import type { ExtraChip, SessionPrefs } from "./session-tools-chips.ts";
import { confirmed, NOT_SAVED } from "./session-tools-chips.ts";
import { INTERNAL, textOf, type ChatMessage, type SessionToolsKit } from "./session-tools-kit.ts";

const MESSAGE_ACTIONS_KEY = "__pinkieMessageActions";
const WEB_TOOLS = new Set(["web_search", "web_fetch", "pinkie_search"]);
const WEB_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18"/></svg>';

export type Source = { url: string; title: string; host: string };

/** URLs in one tool result: JSON walked up to depth 5, else bare URLs in text. */
export function sourcesFromResult(item: ChatMessage): Source[] {
  const text = textOf(item);
  const found: Source[] = [];
  const push = (url: string, title: unknown) => {
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol) || found.some((entry) => entry.url === parsed.href)) {
        return;
      }
      found.push({
        url: parsed.href,
        title: String(title || "").trim(),
        host: parsed.hostname.replace(/^www\./, ""),
      });
    } catch {
      // Not a URL.
    }
  };
  try {
    const data: unknown = JSON.parse(text);
    const walk = (value: unknown, depth = 0): void => {
      if (!value || depth > 5) {
        return;
      }
      if (Array.isArray(value)) {
        for (const entry of value) {
          walk(entry, depth + 1);
        }
        return;
      }
      if (typeof value === "object") {
        const record = value as Record<string, unknown>;
        const url = record.url || record.link || record.href || record.finalUrl;
        if (typeof url === "string") {
          push(url, record.title || record.name);
        }
        for (const child of Object.values(record)) {
          if (typeof child === "object") {
            walk(child, depth + 1);
          }
        }
      }
    };
    walk(data);
  } catch {
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) {
      push(match[0], "");
    }
  }
  return found;
}

/** Sources of the turn ending at `assistantIndex`, back to the previous real question (max 12). */
export function turnSources(history: readonly ChatMessage[], assistantIndex: number): Source[] {
  const sources: Source[] = [];
  for (let index = assistantIndex; index >= 0; index--) {
    const item = history[index];
    if (item?.role === "user" && textOf(item).trim() && !INTERNAL.test(textOf(item))) {
      break;
    }
    if (/^toolresult$/i.test(String(item?.role || "")) && WEB_TOOLS.has(String(item.toolName))) {
      for (const source of sourcesFromResult(item).toReversed()) {
        if (!sources.some((entry) => entry.url === source.url)) {
          sources.unshift(source);
        }
      }
    }
  }
  return sources.slice(0, 12);
}

export interface WebSources {
  webChip: ExtraChip;
  citeText(node: Element, sources: readonly Source[]): void;
  paintSources(): void;
}

export function createWebSources(kit: SessionToolsKit): WebSources {
  const { doc } = kit;

  const webChip: ExtraChip = (key: string, prefs: SessionPrefs, setSessionPref) => {
    const web = kit.button(
      prefs.web ? "联网已开，点一下关掉" : "联网已关，点一下打开",
      "pinkie-chip pinkie-chip--web",
      async () => {
        const want = !prefs.web;
        try {
          const fresh = await setSessionPref(key, { web: want });
          kit.toast(
            !confirmed(fresh, "web", want)
              ? NOT_SAVED
              : want
                ? "这个会话可以联网了"
                : "这个会话不再联网搜索",
          );
        } catch (error) {
          kit.toast((error as Error).message);
        }
      },
      "",
    );
    web.innerHTML = `${WEB_ICON}<span>联网</span>`;
    web.setAttribute("aria-pressed", String(prefs.web !== false));
    return web;
  };

  const citeText: WebSources["citeText"] = (node, sources) => {
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
      acceptNode: (text) =>
        /\[\d{1,2}\]/.test(text.nodeValue || "") &&
        !text.parentElement?.closest("code, pre, a, .pinkie-cite, .pinkie-sources")
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT,
    });
    const texts: Text[] = [];
    while (walker.nextNode()) {
      texts.push(walker.currentNode as Text);
    }
    for (const text of texts) {
      const value = text.nodeValue || "";
      const fragment = doc.createDocumentFragment();
      let last = 0;
      for (const match of value.matchAll(/\[(\d{1,2})\]/g)) {
        const source = sources[Number(match[1]) - 1];
        if (!source) {
          continue;
        }
        fragment.append(value.slice(last, match.index));
        const cite = kit.el("a", "pinkie-cite", match[1]);
        cite.href = source.url;
        cite.dataset.pinkieTooltip = (source.title ? `${source.title} · ` : "") + source.host;
        cite.setAttribute("aria-label", `来源 ${match[1]}：${source.host}`);
        fragment.append(cite);
        last = (match.index ?? 0) + match[0].length;
      }
      if (!last) {
        continue;
      }
      fragment.append(value.slice(last));
      text.replaceWith(fragment);
    }
  };

  const paintSources: WebSources["paintSources"] = () => {
    const p = kit.pane();
    const history = p?.state?.chatMessages;
    if (!p || !Array.isArray(history) || !history.length) {
      return;
    }
    const helpers = kit.at<{
      historyItem?: (id: string, list: ChatMessage[]) => ChatMessage | undefined;
    }>(MESSAGE_ACTIONS_KEY);
    const thread = p.querySelector(".chat-thread-inner") ?? p;
    for (const group of thread.querySelectorAll<HTMLElement>(".chat-group.assistant")) {
      if (group.querySelector(".chat-bubble.streaming") || group.closest(".pinkie-session-cards")) {
        continue;
      }
      const bubbles = [...group.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]")];
      const last = bubbles.at(-1);
      if (!last) {
        continue;
      }
      const item = helpers?.historyItem?.(last.dataset.messageId || "", history);
      const index = item ? history.indexOf(item) : -1;
      if (index < 0) {
        continue;
      }
      const sources = turnSources(history, index);
      const signature = sources.map((source) => source.url).join("|");
      if (group.dataset.pinkieSources === signature) {
        continue;
      }
      group.dataset.pinkieSources = signature;
      group.querySelector(".pinkie-sources")?.remove();
      if (!sources.length) {
        continue;
      }
      for (const bubble of bubbles) {
        citeText(bubble, sources);
      }
      const row = kit.el("div", "pinkie-sources");
      row.append(kit.el("span", "pinkie-sources__label", "来源："));
      sources.forEach((source, i) => {
        if (i) {
          row.append(kit.el("span", "pinkie-sources__dot", " · "));
        }
        const link = kit.el("a", "pinkie-sources__item", `[${i + 1}] ${source.host}`);
        link.href = source.url;
        link.dataset.pinkieTooltip = source.title || source.url;
        row.append(link);
      });
      const footer = group.querySelector(".chat-group-footer");
      if (footer) {
        footer.before(row);
      } else {
        group.append(row);
      }
    }
  };

  return { webChip, citeText, paintSources };
}
