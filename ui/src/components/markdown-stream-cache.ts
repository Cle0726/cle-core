// Incremental block-level caching for streaming Markdown replies.
//
// Streaming replies append text to a growing stable prefix. Without prefix
// reuse, every time the stable boundary advances, markdown-it, highlight.js,
// DOMPurify and KaTeX re-run across the entire 0..N prefix (O(N^2)).
// When the new stable prefix cleanly extends the previous one at a safe
// top-level block boundary, we render only the newly finished suffix and keep
// the exact HTML strings of earlier blocks so Lit leaves their DOM untouched.

const STREAMING_BLOCK_CACHE_LIMIT = 4;
const STREAMING_PREFIX_CACHE_LIMIT = 6;

const REFERENCE_DEF_RE = /^[ \t]{0,3}\[[^\]]+\]:/m;
const SAFE_PREFIX_END_RE = /(?:\n[ \t]*\n|(?:^|\n)[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*\n)$/;
const UNSAFE_PREFIX_TAIL_RE = /^[ \t]*(?:[-*+]|\d+[.)]|>|\|)/;
// Any leading whitespace counts: each chunk is trimmed before rendering, which would
// drop indented code, list continuations and full-width paragraph indents.
const UNSAFE_DELTA_START_RE = /^(?:\s|(?:[-*+]|\d+[.)])(?:\s|$)|>|\|)/;
// Constructs that keep going across blank lines until their closer shows up.
const BRACKET_MATH_OPEN_RE = /^[ \t]{0,3}\\\[/gm;
const RAW_HTML_OPEN_RE = /^[ \t]{0,3}<(!--|!\[cdata\[|\?|pre\b|script\b|style\b|textarea\b)/gm;
const RAW_HTML_CLOSERS: Record<string, string> = { "!--": "-->", "![cdata[": "]]>", "?": "?>" };
const SETEXT_UNDERLINE_RE = /^[ \t]{0,3}(?:=+|-+)[ \t]*$/m;
const DISPLAY_MATH_FENCE_RE = /\$\$/g;

const streamingBlockCache = new Map<string, string[]>();

type StreamingPrefixEntry = {
  optionsKey: string;
  stableMarkdown: string;
  html: string;
  blocks: string[];
};

const streamingPrefixCache: StreamingPrefixEntry[] = [];

function escapePlainText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function splitTopLevelBlocks(html: string): string[] {
  const cached = streamingBlockCache.get(html);
  if (cached) {
    return cached;
  }
  const template = document.createElement("template");
  template.innerHTML = html;
  const blocks: string[] = [];
  for (const node of template.content.childNodes) {
    if (node instanceof Element) {
      blocks.push(node.outerHTML);
      continue;
    }
    // Whitespace between blocks stays with the block before it.
    const text = node.nodeType === Node.TEXT_NODE ? escapePlainText(node.textContent ?? "") : "";
    if (blocks.length > 0) {
      blocks[blocks.length - 1] += text;
    } else if (text) {
      blocks.push(text);
    }
  }
  if (streamingBlockCache.size >= STREAMING_BLOCK_CACHE_LIMIT) {
    const oldest = streamingBlockCache.keys().next().value;
    if (oldest !== undefined) {
      streamingBlockCache.delete(oldest);
    }
  }
  streamingBlockCache.set(html, blocks);
  return blocks;
}

function hasEvenDisplayMathFences(text: string): boolean {
  const matches = text.match(DISPLAY_MATH_FENCE_RE);
  return !matches || matches.length % 2 === 0;
}

function hasOpenBlock(text: string): boolean {
  for (const match of text.matchAll(BRACKET_MATH_OPEN_RE)) {
    if (!text.includes("\\]", match.index + match[0].length)) {
      return true;
    }
  }
  const lower = text.toLowerCase();
  for (const match of lower.matchAll(RAW_HTML_OPEN_RE)) {
    const closer = RAW_HTML_CLOSERS[match[1]] ?? `</${match[1]}`;
    if (!lower.includes(closer, match.index + match[0].length)) {
      return true;
    }
  }
  return false;
}

function lastNonEmptyLine(text: string): string {
  let end = text.length;
  while (end > 0) {
    const nl = text.lastIndexOf("\n", end - 1);
    const line = text.slice(nl + 1, end);
    if (line.trim().length > 0) {
      return line;
    }
    if (nl < 0) {
      break;
    }
    end = nl;
  }
  return "";
}

/**
 * True only when rendering `prefix` and `delta` separately is guaranteed to
 * produce the same top-level HTML blocks as rendering `prefix + delta`.
 */
export function isSafeIncrementalMarkdownBoundary(prefix: string, delta: string): boolean {
  if (!prefix || !delta) {
    return false;
  }
  if (!SAFE_PREFIX_END_RE.test(prefix)) {
    return false;
  }
  if (REFERENCE_DEF_RE.test(prefix) || REFERENCE_DEF_RE.test(delta)) {
    return false;
  }
  if (!hasEvenDisplayMathFences(prefix) || !hasEvenDisplayMathFences(delta)) {
    return false;
  }
  if (hasOpenBlock(prefix)) {
    return false;
  }
  if (UNSAFE_PREFIX_TAIL_RE.test(lastNonEmptyLine(prefix))) {
    return false;
  }
  const trimmedDelta = delta.replace(/^(?:[ \t]*\n)+/, "");
  if (!trimmedDelta) {
    return true;
  }
  if (UNSAFE_DELTA_START_RE.test(trimmedDelta)) {
    return false;
  }
  if (SETEXT_UNDERLINE_RE.test(trimmedDelta.split("\n", 1)[0] ?? "")) {
    return false;
  }
  return true;
}

function findBestPrefix(optionsKey: string, stableMarkdown: string): StreamingPrefixEntry | null {
  let best: StreamingPrefixEntry | null = null;
  for (const entry of streamingPrefixCache) {
    if (entry.optionsKey !== optionsKey) {
      continue;
    }
    if (
      stableMarkdown.startsWith(entry.stableMarkdown) &&
      (!best || entry.stableMarkdown.length > best.stableMarkdown.length)
    ) {
      best = entry;
    }
  }
  return best;
}

function rememberPrefix(entry: StreamingPrefixEntry): void {
  const existing = streamingPrefixCache.findIndex(
    (item) =>
      item.optionsKey === entry.optionsKey &&
      (entry.stableMarkdown.startsWith(item.stableMarkdown) ||
        item.stableMarkdown === entry.stableMarkdown),
  );
  if (existing >= 0) {
    streamingPrefixCache.splice(existing, 1);
  } else if (streamingPrefixCache.length >= STREAMING_PREFIX_CACHE_LIMIT) {
    streamingPrefixCache.shift();
  }
  streamingPrefixCache.push(entry);
}

export type RenderedChunk = {
  html: string;
  pendingMath: boolean;
};

/**
 * Renders `stableMarkdown` into `{ html, blocks }`, reusing previously rendered
 * blocks whenever `stableMarkdown` safely extends a cached prefix for the same
 * render options.
 */
export function renderStableStreamingBlocks(params: {
  optionsKey: string;
  stableMarkdown: string;
  parseLimit: number;
  isBlockArt: (value: string) => boolean;
  renderChunk: (chunk: string) => RenderedChunk;
}): { html: string; blocks: string[] } {
  const { optionsKey, stableMarkdown, parseLimit, isBlockArt, renderChunk } = params;
  if (!stableMarkdown.trim()) {
    return { html: "", blocks: [] };
  }

  const canCache = stableMarkdown.length <= parseLimit && !isBlockArt(stableMarkdown);
  if (canCache) {
    const previous = findBestPrefix(optionsKey, stableMarkdown);
    if (previous) {
      if (previous.stableMarkdown === stableMarkdown) {
        return { html: previous.html, blocks: previous.blocks };
      }
      const delta = stableMarkdown.slice(previous.stableMarkdown.length);
      if (isSafeIncrementalMarkdownBoundary(previous.stableMarkdown, delta)) {
        if (!delta.trim()) {
          const entry: StreamingPrefixEntry = {
            optionsKey,
            stableMarkdown,
            html: previous.html,
            blocks: previous.blocks,
          };
          rememberPrefix(entry);
          return { html: entry.html, blocks: entry.blocks };
        }
        if (!isBlockArt(delta)) {
          const rendered = renderChunk(delta);
          const deltaBlocks = rendered.html ? splitTopLevelBlocks(rendered.html) : [];
          const html = `${previous.html}${rendered.html}`;
          const blocks =
            deltaBlocks.length > 0 ? [...previous.blocks, ...deltaBlocks] : previous.blocks;
          if (!rendered.pendingMath) {
            rememberPrefix({ optionsKey, stableMarkdown, html, blocks });
          }
          return { html, blocks };
        }
      }
    }
  }

  const rendered = renderChunk(stableMarkdown);
  const blocks = rendered.html ? splitTopLevelBlocks(rendered.html) : [];
  if (canCache && !rendered.pendingMath) {
    rememberPrefix({ optionsKey, stableMarkdown, html: rendered.html, blocks });
  }
  return { html: rendered.html, blocks };
}

export function clearStreamingMarkdownCache(): void {
  streamingBlockCache.clear();
  streamingPrefixCache.length = 0;
}
