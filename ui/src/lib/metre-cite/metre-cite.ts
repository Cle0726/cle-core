/**
 * Pure source-extraction and label-formatting logic for the Metre
 * "citation" feature, migrated from the legacy laolao-metre-cite.js
 * injection: `textOf()`, `parseResult()` and `sourcesFor()` -- the history
 * walk that finds the web-tool results behind one assistant turn -- plus
 * the two label strings (`fixCite()`'s aria-label and the sources row's
 * aria-label) that injection builds from that data.
 *
 * Zero DOM, zero globals: no `document`/`window` access, no mutation of
 * citation anchors or chip elements, no hover/click/paint wiring, no
 * open-in-browser dispatch. The `.pinkie-cite`/`.pk-mcite-row` DOM
 * painting, the hover card, and `openUrl()` live in metre-cite-controller.ts;
 * metre-cite-boot.ts publishes them as `window.Pinkie.metreCite`.
 */

/** The minimal shape this module reads off one chat-history entry. */
export interface HistoryItem {
  role?: string;
  toolName?: string;
  content?: unknown;
  text?: string;
}

/** One link extracted from a web-tool result. */
export interface Source {
  url: string;
  host: string;
  title: string;
  snippet: string;
}

// Same web-tool allowlist and "this message starts a fresh turn" regex as
// laolao-session-tools.js uses to decide where a turn's own [n] citations
// begin -- sourcesFor() must agree with it, or citations and the sources
// row would point at different tool results.
const WEB_TOOLS = new Set(["web_search", "web_fetch", "pinkie_search"]);
const INTERNAL =
  /^\s*(?:【子会话简报】|【来自关联会话的消息】|【就在这里继续】|NO_REPLY\s*$|HEARTBEAT_OK\s*$|\[Pinkie|\[CLE|<\w+-context)/u;

// Sources row caps at this many chips; matches the legacy injection.
const MAX = 12;

/** Collapses whitespace, strips `<<<...>>>` markers, and truncates to `n` chars (by code point) with an ellipsis. `n` of `0`/`undefined` disables truncation. */
export function clip(value: unknown, n?: number): string {
  const text = String(value || "")
    .replace(/<<<[^>]*>>>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...text];
  return n && chars.length > n ? chars.slice(0, n - 1).join("") + "…" : text;
}

/** The display text of one history item: its string `content`, the joined text parts of an array `content`, or its `text` field. */
export function textOf(item: HistoryItem | null | undefined): string {
  const content = item?.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof item?.text === "string" ? item.text : "";
  }
  return content
    .filter(
      (part): part is { type: string; text: string } =>
        Boolean(part) &&
        typeof part === "object" &&
        part.type === "text" &&
        typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

/**
 * Extracts the links from one web-tool result: walks its parsed-JSON body
 * for `url`/`link`/`href`/`finalUrl` fields (keeping each URL's first
 * title/snippet seen and filling in a later one's if the first was
 * blank), or falls back to a bare URL regex when the body isn't JSON.
 * Non-http(s) URLs are dropped.
 */
export function parseResult(item: HistoryItem): Source[] {
  const text = textOf(item);
  const found: Source[] = [];
  const push = (url: unknown, title: unknown, snippet: unknown): void => {
    if (typeof url !== "string") {
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return;
    }
    const old = found.find((entry) => entry.url === parsed.href);
    if (old) {
      old.title ||= clip(title, 160);
      old.snippet ||= clip(snippet, 280);
      return;
    }
    found.push({
      url: parsed.href,
      host: parsed.hostname.replace(/^www\./, ""),
      title: clip(title, 160),
      snippet: clip(snippet, 280),
    });
  };
  try {
    const walk = (value: unknown, depth = 0): void => {
      if (!value || depth > 5) {
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((entry) => walk(entry, depth + 1));
        return;
      }
      if (typeof value !== "object") {
        return;
      }
      const record = value as Record<string, unknown>;
      const url = record.url ?? record.link ?? record.href ?? record.finalUrl;
      if (typeof url === "string") {
        push(
          url,
          record.title ?? record.name,
          record.snippet ?? record.description ?? record.summary,
        );
      }
      for (const child of Object.values(record)) {
        if (child && typeof child === "object") {
          walk(child, depth + 1);
        }
      }
    };
    walk(JSON.parse(text));
  } catch {
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) {
      push(match[0], "", "");
    }
  }
  return found;
}

/**
 * Collects the web-tool sources behind the assistant turn at `index`:
 * walks back from `index` to the start of its turn (the most recent
 * non-internal user message), then forward across that turn's
 * `web_search`/`web_fetch`/`pinkie_search` tool results, merging links by
 * URL (first title/snippet wins). Capped at {@link MAX} sources.
 *
 * When no such user message exists (a paged history that starts mid-turn),
 * the walk runs from the top of `history`, as the legacy injection does.
 * `parse` lets a caller memoize {@link parseResult} per history entry (the
 * injection keeps a WeakMap, because streaming repaints every frame).
 */
export function sourcesFor(
  history: readonly HistoryItem[],
  index: number,
  parse: (item: HistoryItem) => readonly Source[] = parseResult,
): Source[] {
  let start = index;
  for (; start > 0; start--) {
    const item = history[start - 1];
    if (item?.role === "user" && textOf(item).trim() && !INTERNAL.test(textOf(item))) {
      break;
    }
  }
  const sources: Source[] = [];
  for (let i = start; i <= index; i++) {
    const item = history[i];
    if (
      !item ||
      !/^toolresult$/i.test(String(item.role || "")) ||
      !item.toolName ||
      !WEB_TOOLS.has(item.toolName)
    ) {
      continue;
    }
    for (const source of parse(item)) {
      const old = sources.find((entry) => entry.url === source.url);
      if (old) {
        old.title ||= source.title;
        old.snippet ||= source.snippet;
      } else {
        sources.push({ ...source });
      }
    }
  }
  return sources.slice(0, MAX);
}

/** The shared "来源 N：Title，host" (or "来源 N：host" when there's no title) aria-label used for both a citation anchor and its sources-row chip. */
export function sourceLabel(n: number, source: Pick<Source, "title" | "host">): string {
  return `来源 ${n}：${source.title ? source.title + "，" : ""}${source.host}`;
}

/** The sources row's own "来源，共 N 处" aria-label. */
export function sourcesRowLabel(count: number): string {
  return `来源，共 ${count} 处`;
}
