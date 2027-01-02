// Control UI module implements markdown behavior.
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import MarkdownIt from "markdown-it";
import markdownItTaskLists from "markdown-it-task-lists";
import { stripUnsupportedCitationControlMarkers } from "../../../src/shared/text/citation-control-markers.js";
import { routeIdFromPath } from "../app-route-paths.ts";
import { resolveControlUiBasePath } from "../app/browser.ts";
import { i18n, t } from "../i18n/index.ts";
import { copyToClipboard } from "../lib/clipboard.ts";
import { truncateText } from "../lib/format.ts";
import { hasPendingMath, renderMarkdownMath } from "../lib/rich-math/render-markdown-math.ts";
import { normalizeLowercaseStringOrEmpty } from "../lib/string-coerce.ts";
import { renderStableStreamingBlocks, type RenderedChunk } from "./markdown-stream-cache.ts";

const allowedTags = [
  "a",
  "b",
  "blockquote",
  "br",
  "button",
  "code",
  "del",
  "details",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "hr",
  "i",
  "input",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "span",
  "strong",
  "summary",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
  "img",
];

const allowedAttrs = [
  "checked",
  "class",
  "disabled",
  "href",
  "rel",
  "target",
  "title",
  "start",
  "src",
  "alt",
  "data-code",
  "data-code-encoding",
  "data-file-line",
  "data-file-path",
  "data-file-short",
  "data-session-key",
  "type",
  "aria-label",
];
const sanitizeOptions = {
  ALLOWED_TAGS: allowedTags,
  ALLOWED_ATTR: allowedAttrs,
  ADD_DATA_URI_TAGS: ["img"],
};

let hooksInstalled = false;
const LONG_BARE_URL_CHARS = 48;
const BARE_URL_TEXT_RE = /^(?:https?:\/\/|www\.)\S+$/i;
const MARKDOWN_CHAR_LIMIT = 140_000;
const MARKDOWN_PARSE_LIMIT = 40_000;
const MARKDOWN_CACHE_LIMIT = 200;
const MARKDOWN_CACHE_MAX_CHARS = 50_000;
const INLINE_DATA_IMAGE_RE = /^data:image\/[a-z0-9.+-]+;base64,/i;
const BLOCK_ART_LINE_RE = /^[\t \u00a0▀▄█]+$/u;
const BLOCK_ART_GLYPH_RE = /[▀▄█]/u;
const blockArtCopyPayloadPrefix = "openclaw:block-art-code:";
export const blockArtCodeBlockCopyPayloadEncoding = "block-art-json";
const HOST_LOCAL_FILE_HREF_RE =
  /^(?:~\/|\/(?:Users|home|Volumes|tmp|private\/tmp|var\/folders|private\/var\/folders)\/|\/[A-Za-z]:\/|[A-Za-z]:[\\/])/;
const FILE_SEGMENT_SOURCE = "[A-Za-z0-9_.@#+-]+";
const FILE_EXTENSION_SOURCE = "[A-Za-z0-9]{1,8}";
const FILE_LINE_SUFFIX_SOURCE = ":\\d{1,6}(?::\\d{1,6})?";
const FILE_NAME_SOURCE = `${FILE_SEGMENT_SOURCE}\\.${FILE_EXTENSION_SOURCE}`;
const UNICODE_SEGMENT_SOURCE = "[\\p{L}\\p{N}_.@#+-]+";
const UNICODE_SPACE_SEGMENT_SOURCE = "[\\p{L}\\p{N}_.@#+-]+(?: [\\p{L}\\p{N}_.@#+-]+)*";
const UNICODE_FILE_NAME_SOURCE = `${UNICODE_SEGMENT_SOURCE}\\.${FILE_EXTENSION_SOURCE}`;
const PREFIXED_FILE_SOURCE = `(?:~\\/|\\.\\.\\/|\\.\\/|\\/)(?:${UNICODE_SEGMENT_SOURCE}\\/)*${UNICODE_FILE_NAME_SOURCE}`;
const ABSOLUTE_UNICODE_FILE_SOURCE = `(?:[A-Za-z]:[\\\\/]|~\\/|\\/(?:Users|home|Volumes)\\/)(?:${UNICODE_SEGMENT_SOURCE}[\\\\/])*${UNICODE_FILE_NAME_SOURCE}`;
const ABSOLUTE_PATH_RE = /^(?:~?\/|[A-Za-z]:[\\/])/;
const UNPREFIXED_FILE_SOURCE = `${FILE_SEGMENT_SOURCE}(?:\\/${FILE_SEGMENT_SOURCE})*\\/${FILE_NAME_SOURCE}`;
const UNPREFIXED_UNICODE_FILE_SOURCE = `${UNICODE_SEGMENT_SOURCE}(?:\\/${UNICODE_SEGMENT_SOURCE})*\\/${UNICODE_FILE_NAME_SOURCE}`;
const WINDOWS_ABSOLUTE_FILE_SOURCE = `[A-Za-z]:[\\\\/](?:${UNICODE_SEGMENT_SOURCE}[\\\\/])*${UNICODE_FILE_NAME_SOURCE}`;
const MULTI_SEGMENT_FILE_SOURCE = `(?:${ABSOLUTE_UNICODE_FILE_SOURCE}|${PREFIXED_FILE_SOURCE}|${WINDOWS_ABSOLUTE_FILE_SOURCE}|${UNPREFIXED_FILE_SOURCE})(?:${FILE_LINE_SUFFIX_SOURCE})?`;
const DELIMITED_MULTI_SEGMENT_FILE_SOURCE = `(?:${ABSOLUTE_UNICODE_FILE_SOURCE}|${PREFIXED_FILE_SOURCE}|${WINDOWS_ABSOLUTE_FILE_SOURCE}|${UNPREFIXED_UNICODE_FILE_SOURCE})(?:${FILE_LINE_SUFFIX_SOURCE})?`;
const BARE_FILE_WITH_LINE_SOURCE = `${FILE_SEGMENT_SOURCE}\\.${FILE_EXTENSION_SOURCE}${FILE_LINE_SUFFIX_SOURCE}`;
const DELIMITED_BARE_FILE_WITH_LINE_SOURCE = `${UNICODE_SEGMENT_SOURCE}\\.${FILE_EXTENSION_SOURCE}${FILE_LINE_SUFFIX_SOURCE}`;
const SPACED_FILE_EXTENSION_SOURCE = "[A-Za-z][A-Za-z0-9]{0,7}";
const SPACED_FILE_NAME_SOURCE = `${UNICODE_SPACE_SEGMENT_SOURCE}\\.${SPACED_FILE_EXTENSION_SOURCE}`;
const DELIMITED_SPACED_FILE_RE = new RegExp(
  `^(?:(?:[A-Za-z]:[\\\\/]|~\\/|\\.\\.\\/|\\.\\/|\\/)(?:${UNICODE_SPACE_SEGMENT_SOURCE}[\\\\/])*${SPACED_FILE_NAME_SOURCE}|${UNICODE_SPACE_SEGMENT_SOURCE}(?:\\/${UNICODE_SPACE_SEGMENT_SOURCE})*\\/${SPACED_FILE_NAME_SOURCE})(?:${FILE_LINE_SUFFIX_SOURCE})?$`,
  "u",
);
const MULTI_SEGMENT_FILE_RE = new RegExp(`^${MULTI_SEGMENT_FILE_SOURCE}$`, "u");
const DELIMITED_MULTI_SEGMENT_FILE_RE = new RegExp(`^${DELIMITED_MULTI_SEGMENT_FILE_SOURCE}$`, "u");
const BARE_FILE_WITH_LINE_RE = new RegExp(`^${BARE_FILE_WITH_LINE_SOURCE}$`);
const DELIMITED_BARE_FILE_WITH_LINE_RE = new RegExp(
  `^${DELIMITED_BARE_FILE_WITH_LINE_SOURCE}$`,
  "u",
);
const BARE_FILENAME_RE = new RegExp(
  `^${UNICODE_SEGMENT_SOURCE}\\.(${FILE_EXTENSION_SOURCE})$`,
  "iu",
);
const FILE_LINK_SCAN_RE = new RegExp(
  `${ABSOLUTE_UNICODE_FILE_SOURCE}(?:${FILE_LINE_SUFFIX_SOURCE})?|${PREFIXED_FILE_SOURCE}(?:${FILE_LINE_SUFFIX_SOURCE})?|${WINDOWS_ABSOLUTE_FILE_SOURCE}(?:${FILE_LINE_SUFFIX_SOURCE})?|${UNPREFIXED_UNICODE_FILE_SOURCE}(?:${FILE_LINE_SUFFIX_SOURCE})?|${BARE_FILE_WITH_LINE_SOURCE}`,
  "gu",
);
const FILE_LINE_SUFFIX_RE = /:(\d{1,6})(?::\d{1,6})?$/;
const BARE_FILE_EXTENSIONS = new Set([
  "astro",
  "bash",
  "c",
  "cc",
  "cfg",
  "cjs",
  "conf",
  "cpp",
  "cs",
  "css",
  "csv",
  "diff",
  "doc",
  "docx",
  "fish",
  "gif",
  "go",
  "h",
  "heic",
  "hpp",
  "htm",
  "html",
  "ini",
  "java",
  "jpeg",
  "jpg",
  "js",
  "json",
  "jsonc",
  "jsx",
  "key",
  "kt",
  "kts",
  "less",
  "lock",
  "log",
  "m4a",
  "markdown",
  "md",
  "mdx",
  "mjs",
  "mov",
  "mp3",
  "mp4",
  "numbers",
  "pages",
  "patch",
  "pdf",
  "plist",
  "png",
  "ppt",
  "pptx",
  "proto",
  "py",
  "rb",
  "rs",
  "rtf",
  "scss",
  "sh",
  "sql",
  "svelte",
  "svg",
  "swift",
  "toml",
  "ts",
  "tsv",
  "tsx",
  "txt",
  "vue",
  "wav",
  "webm",
  "webp",
  "xls",
  "xlsx",
  "xml",
  "yaml",
  "yml",
  "zip",
  "zsh",
]);
const DOCS_ORIGIN = "https://docs.openclaw.ai";
const DOCS_ROOT_SEGMENTS = new Set([
  "agent-runtime-architecture",
  "announcements",
  "auth-credential-semantics",
  "automation",
  "brave-search",
  "channels",
  "ci",
  "clawhub",
  "cli",
  "concepts",
  "date-time",
  "debug",
  "diagnostics",
  "gateway",
  "help",
  "index",
  "install",
  "logging",
  "maturity-scorecard",
  "network",
  "nodes",
  "openclaw-agent-runtime",
  "perplexity",
  "plan",
  "platforms",
  "plugins",
  "prose",
  "providers",
  "refactor",
  "reference",
  "security",
  "specs",
  "start",
  "tools",
  "tts",
  "vps",
  "web",
]);
const DOCS_SHORTLINK_PATHS = new Set([
  "/AGENTS.default",
  "/RELEASING",
  "/agent",
  "/agent-loop",
  "/agent-send",
  "/agent-workspace",
  "/android",
  "/anthropic",
  "/architecture",
  "/audio",
  "/auth-monitoring",
  "/azure",
  "/background-process",
  "/bash",
  "/bonjour",
  "/browser",
  "/browser-linux-troubleshooting",
  "/bun",
  "/camera",
  "/clawd",
  "/clawdhub",
  "/compaction",
  "/configuration",
  "/context",
  "/context-engine",
  "/control-ui",
  "/cron",
  "/cron-jobs",
  "/cron-vs-heartbeat",
  "/dashboard",
  "/device-models",
  "/discord",
  "/discovery",
  "/docker",
  "/doctor",
  "/duckduckgo-search",
  "/elevated",
  "/exa-search",
  "/experiments/plans/cron-add-hardening",
  "/experiments/plans/group-policy-hardening",
  "/faq",
  "/gateway-lock",
  "/gcp",
  "/gemini-search",
  "/getting-started",
  "/glm",
  "/gmail-pubsub",
  "/grammy",
  "/grok-search",
  "/group-messages",
  "/groups",
  "/health",
  "/heartbeat",
  "/hubs",
  "/images",
  "/imessage",
  "/ios",
  "/kimi-search",
  "/line",
  "/linux",
  "/location",
  "/location-command",
  "/lore",
  "/mac/bun",
  "/mac/canvas",
  "/mac/child-process",
  "/mac/dev-setup",
  "/mac/health",
  "/mac/icon",
  "/mac/logging",
  "/mac/menu-bar",
  "/mac/peekaboo",
  "/mac/permissions",
  "/mac/release",
  "/mac/remote",
  "/mac/signing",
  "/mac/skills",
  "/mac/voice-overlay",
  "/mac/voicewake",
  "/mac/webchat",
  "/mac/xpc",
  "/macos",
  "/mattermost",
  "/mcp",
  "/message",
  "/messages",
  "/minimax",
  "/mistral",
  "/model",
  "/model-failover",
  "/models",
  "/moonshot",
  "/multi-agent",
  "/nix",
  "/northflank",
  "/oauth",
  "/onboarding",
  "/openai",
  "/opencode",
  "/opencode-go",
  "/openrouter",
  "/pairing",
  "/pi",
  "/pi-dev",
  "/plugin",
  "/podman",
  "/poll",
  "/presence",
  "/provider-routing",
  "/qianfan",
  "/queue",
  "/quickstart",
  "/railway",
  "/remote",
  "/remote-gateway-readme",
  "/render",
  "/rpc",
  "/sandbox",
  "/sandboxing",
  "/session",
  "/session-tool",
  "/sessions",
  "/setup",
  "/showcase",
  "/signal",
  "/skill-workshop",
  "/skills",
  "/skills-config",
  "/slack",
  "/slash-commands",
  "/subagents",
  "/tailscale",
  "/talk",
  "/telegram",
  "/templates/AGENTS",
  "/templates/BOOT",
  "/templates/BOOTSTRAP",
  "/templates/HEARTBEAT",
  "/templates/IDENTITY",
  "/templates/SOUL",
  "/templates/TOOLS",
  "/templates/USER",
  "/test",
  "/thinking",
  "/timezone",
  "/troubleshooting",
  "/tui",
  "/typebox",
  "/updating",
  "/voicewake",
  "/web-fetch",
  "/webchat",
  "/webhook",
  "/whatsapp",
  "/windows",
  "/wizard",
  "/xiaomi",
  "/zai",
]);
const APP_RESOURCE_ROOT_SEGMENTS = new Set([
  "__openclaw",
  "__openclaw__",
  "_next",
  "api",
  "apple-touch-icon.png",
  "assets",
  "avatar",
  "favicon-32.png",
  "favicon.ico",
  "favicon.svg",
  "manifest.json",
  "manifest.webmanifest",
  "media",
  "res",
  "socket.io",
  "sw.js",
  "static",
  "ws",
]);
const APP_RESOURCE_PATH_PREFIXES = [
  ["plugins", "diffs"],
  ["plugins", "diffs-language-pack"],
];
const markdownCache = new Map<string, string>();
const TAIL_LINK_BLUR_CLASS = "chat-link-tail-blur";
const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const FENCE_CONTAINER_PREFIX_RE = /^[ \t]{0,3}(?:(?:>\s?)|(?:(?:[-+*]|\d{1,9}[.)])[ \t]+))/;

type MarkdownCodeBlockChrome = "copy" | "none";

export type MarkdownRenderOptions = {
  codeBlockChrome?: MarkdownCodeBlockChrome;
  fileLinks?: boolean;
  /** 聊天正文里把绝对路径链接的文字缩成文件名（文档预览保持原文）。 */
  shortFileLinks?: boolean;
  /** `@「标题」` labels to draw as conversation reference chips. */
  mentions?: readonly MarkdownMention[];
};

export type MarkdownMention = {
  /** Exactly as typed, such as `@「旅行计划」`. */
  label: string;
  title: string;
  /** Opens that conversation when set. */
  sessionKey?: string;
};

type MarkdownRenderEnv = {
  codeBlockChrome: MarkdownCodeBlockChrome;
  fileLinks: boolean;
  shortFileLinks: boolean;
  mentions: readonly MarkdownMention[];
};

// CJK character ranges for URL boundary detection (RFC 3986: CJK is not valid in raw URLs).
// CJK Unified Ideographs, CJK Symbols/Punctuation, Fullwidth Forms, Hiragana, Katakana,
// Hangul Syllables, and CJK Compatibility Ideographs.
const CJK_RE = new RegExp(
  "[\\u2E80-\\u2FFF\\u3000-\\u303F\\u3040-\\u309F\\u30A0-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF\\uFF01-\\uFF60]",
);

function getCachedMarkdown(key: string): string | null {
  const cached = markdownCache.get(key);
  if (cached === undefined) {
    return null;
  }
  markdownCache.delete(key);
  markdownCache.set(key, cached);
  return cached;
}

function setCachedMarkdown(key: string, value: string) {
  markdownCache.set(key, value);
  if (markdownCache.size <= MARKDOWN_CACHE_LIMIT) {
    return;
  }
  const oldest = markdownCache.keys().next().value;
  if (oldest) {
    markdownCache.delete(oldest);
  }
}

function normalizeMarkdownRenderOptions(options: MarkdownRenderOptions = {}): MarkdownRenderEnv {
  return {
    codeBlockChrome: options.codeBlockChrome ?? "copy",
    fileLinks: options.fileLinks ?? false,
    shortFileLinks: options.shortFileLinks ?? false,
    mentions: options.mentions ?? [],
  };
}

function shouldRenderCodeBlockCopy(env: unknown): boolean {
  return (env as Partial<MarkdownRenderEnv> | undefined)?.codeBlockChrome !== "none";
}

export function encodeBlockArtCodeBlockCopyPayload(value: string): string {
  return `${blockArtCopyPayloadPrefix}${JSON.stringify(value)}`;
}

export function decodeCodeBlockCopyPayload(value: string, encoding?: string): string {
  if (
    encoding !== blockArtCodeBlockCopyPayloadEncoding ||
    !value.startsWith(blockArtCopyPayloadPrefix)
  ) {
    return value;
  }
  try {
    const decoded = JSON.parse(value.slice(blockArtCopyPayloadPrefix.length));
    return typeof decoded === "string" ? decoded : value;
  } catch {
    return value;
  }
}

export function handleMarkdownCodeBlockCopy(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const button = target.closest<HTMLElement>(".code-block-copy");
  if (!button) {
    return;
  }
  const code = decodeCodeBlockCopyPayload(button.dataset.code ?? "", button.dataset.codeEncoding);
  void copyToClipboard(code).then((copied) => {
    if (!copied) {
      return;
    }
    button.classList.add("copied");
    setTimeout(() => button.classList.remove("copied"), 1500);
  });
}

export function markdownFileLinkFromEvent(
  event: Event,
): { path: string; line: number | null } | null {
  const target = event.target;
  if (!(target instanceof Element)) {
    return null;
  }
  const link = target.closest<HTMLButtonElement>("button.markdown-file-link[data-file-path]");
  const path = link?.dataset.filePath;
  if (!path) {
    return null;
  }
  const line = link.dataset.fileLine;
  return { path, line: line ? Number.parseInt(line, 10) : null };
}

function splitFileLineSuffix(raw: string): { path: string; line: number | null } {
  const match = FILE_LINE_SUFFIX_RE.exec(raw);
  return match
    ? { path: raw.slice(0, match.index), line: Number.parseInt(match[1], 10) }
    : { path: raw, line: null };
}

function isAllowlistedBareFilename(raw: string): boolean {
  if (raw.includes("/") || raw.includes("\\")) {
    return false;
  }
  const match = BARE_FILENAME_RE.exec(raw);
  return Boolean(match?.[1] && BARE_FILE_EXTENSIONS.has(match[1].toLowerCase()));
}

function parseFileLinkTarget(
  raw: string,
  options: { delimited?: boolean } = {},
): { path: string; line: number | null } | null {
  const target = raw.trim();
  if (!target || /[\r\n\t]/.test(target) || target.includes("://")) {
    return null;
  }
  const matches = options.delimited
    ? DELIMITED_MULTI_SEGMENT_FILE_RE.test(target) ||
      DELIMITED_SPACED_FILE_RE.test(target) ||
      DELIMITED_BARE_FILE_WITH_LINE_RE.test(target) ||
      isAllowlistedBareFilename(target)
    : MULTI_SEGMENT_FILE_RE.test(target) ||
      BARE_FILE_WITH_LINE_RE.test(target) ||
      isAllowlistedBareFilename(target);
  if (!matches) {
    return null;
  }
  return splitFileLineSuffix(target);
}

function isHostLocalFileHref(href: string): boolean {
  return HOST_LOCAL_FILE_HREF_RE.test(href.trim());
}

function isControlUiRoutePath(pathname: string): boolean {
  if (routeIdFromPath(pathname) !== null) {
    return true;
  }
  const basePath = currentControlUiBasePath();
  if (!basePath) {
    return false;
  }
  if (pathname !== basePath && !pathname.startsWith(`${basePath}/`)) {
    return false;
  }
  return routeIdFromPath(pathname, basePath) !== null;
}

function currentControlUiBasePath(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return resolveControlUiBasePath(window.location.pathname);
}

function pathSegments(pathname: string): string[] {
  return pathname.split("/").filter(Boolean);
}

function stripCurrentControlUiBasePath(pathname: string): string[] {
  const segments = pathSegments(pathname);
  const baseSegments = pathSegments(currentControlUiBasePath());
  if (
    baseSegments.length === 0 ||
    baseSegments.some((segment, index) => segments[index] !== segment)
  ) {
    return segments;
  }
  return segments.slice(baseSegments.length);
}

function segmentsStartWith(segments: string[], prefix: string[]): boolean {
  return prefix.every((segment, index) => segments[index] === segment);
}

function isControlUiResourcePath(segments: string[]): boolean {
  if (segments.includes("__openclaw__") || segments.includes("__openclaw")) {
    return true;
  }
  const segment = segments[0];
  if (!segment || APP_RESOURCE_ROOT_SEGMENTS.has(segment)) {
    return true;
  }
  return APP_RESOURCE_PATH_PREFIXES.some((prefix) => segmentsStartWith(segments, prefix));
}

function isDocsRootPath(normalizedPath: string, segments: string[]): boolean {
  if (DOCS_SHORTLINK_PATHS.has(normalizedPath)) {
    return true;
  }
  const segment = segments[0];
  return segment ? DOCS_ROOT_SEGMENTS.has(segment) : false;
}

function normalizeDocsRootHref(href: string): string {
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return href;
  }
  try {
    const url = new URL(trimmed, DOCS_ORIGIN);
    if (url.origin !== DOCS_ORIGIN) {
      return href;
    }
    const normalizedPath = url.pathname.replace(/\/+$/, "") || "/";
    if (isControlUiRoutePath(normalizedPath)) {
      return href;
    }
    const segments = pathSegments(normalizedPath);
    const resourceSegments = stripCurrentControlUiBasePath(normalizedPath);
    if (isControlUiResourcePath(resourceSegments)) {
      return href;
    }
    if (isDocsRootPath(normalizedPath, segments)) {
      return url.href;
    }
    return href;
  } catch {
    return href;
  }
}

function installHooks() {
  if (hooksInstalled) {
    return;
  }
  hooksInstalled = true;

  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (!(node instanceof HTMLAnchorElement)) {
      return;
    }
    const href = node.getAttribute("href");
    if (!href) {
      return;
    }

    if (isHostLocalFileHref(href)) {
      node.removeAttribute("href");
      return;
    }

    const normalizedHref = normalizeDocsRootHref(href);
    if (normalizedHref !== href) {
      node.setAttribute("href", normalizedHref);
    }

    // Block dangerous URL schemes (javascript:, data:, vbscript:, etc.)
    try {
      const url = new URL(normalizedHref, window.location.href);
      if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") {
        node.removeAttribute("href");
        return;
      }
    } catch {
      // Relative URLs are fine; malformed absolute URLs with dangerous schemes
      // will fail to parse and keep their href — but DOMPurify already strips
      // javascript: by default. This is defense-in-depth.
    }

    node.setAttribute("rel", "noreferrer noopener");
    node.setAttribute("target", "_blank");
    const text = node.textContent ?? "";
    if (text.length > LONG_BARE_URL_CHARS && BARE_URL_TEXT_RE.test(text)) {
      node.classList.add("markdown-bare-url");
      node.setAttribute("title", text);
    }
    if (normalizeLowercaseStringOrEmpty(href).includes("tail")) {
      node.classList.add(TAIL_LINK_BLUR_CLASS);
    }
  });
}

// ── markdown-it instance with custom renderers ──

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeMarkdownImageLabel(text?: string | null): string {
  const trimmed = text?.trim();
  return trimmed ? trimmed : "image";
}

function normalizeMarkdownInput(markdownLocal: string): string {
  const input = stripUnsupportedCitationControlMarkers(markdownLocal).trim();
  if (!input) {
    return "";
  }
  return formatTruncatedMarkdownInput(input);
}

function formatTruncatedMarkdownInput(input: string): string {
  const truncated = truncateText(input, MARKDOWN_CHAR_LIMIT);
  return appendMarkdownTruncationNotice(truncated).replace(/\r\n?/g, "\n");
}

function appendMarkdownTruncationNotice(truncated: {
  text: string;
  truncated: boolean;
  total: number;
}): string {
  const notice = truncated.truncated
    ? `\n\n… truncated (${truncated.total} chars, showing first ${truncated.text.length}).`
    : "";
  return `${truncated.text}${notice}`;
}

export function isMarkdownBlockArtText(value: string): boolean {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  const artLines = lines.filter((line) => line.trim().length > 0);
  if (artLines.length < 2) {
    return false;
  }

  // QR generators commonly use spaces plus upper/lower/full block glyphs.
  // Require multiple glyph-only lines so ordinary prose with a stray block character stays markdown.
  let glyphCount = 0;
  for (const line of artLines) {
    if (!BLOCK_ART_LINE_RE.test(line) || !BLOCK_ART_GLYPH_RE.test(line)) {
      return false;
    }
    glyphCount += Array.from(line).filter((char) => BLOCK_ART_GLYPH_RE.test(char)).length;
  }
  return glyphCount >= 8;
}

function getFenceMarker(line: string): { marker: "`" | "~"; length: number } | null {
  const match = FENCE_OPEN_RE.exec(stripFenceContainerPrefixes(line));
  if (!match) {
    return null;
  }
  const fence = match[1];
  const marker = fence[0] as "`" | "~";
  return { marker, length: fence.length };
}

function stripFenceContainerPrefixes(line: string): string {
  let current = line;
  for (let index = 0; index < 8; index += 1) {
    const next = current.replace(FENCE_CONTAINER_PREFIX_RE, "");
    if (next === current) {
      return current;
    }
    current = next;
  }
  return current;
}

function isFenceClose(line: string, fence: { marker: "`" | "~"; length: number }): boolean {
  const trimmed = stripFenceContainerPrefixes(line).trimEnd();
  const match = FENCE_OPEN_RE.exec(trimmed);
  if (!match) {
    return false;
  }
  const marker = match[1][0];
  if (marker !== fence.marker || match[1].length < fence.length) {
    return false;
  }
  return trimmed.slice(match[0].length).trim() === "";
}

function findStableStreamingMarkdownBoundary(markdownLocal: string): number {
  let boundary = 0;
  let index = 0;
  let openFence: { marker: "`" | "~"; length: number } | null = null;

  while (index < markdownLocal.length) {
    const nextLineBreak = markdownLocal.indexOf("\n", index);
    const lineEnd = nextLineBreak === -1 ? markdownLocal.length : nextLineBreak + 1;
    const line = markdownLocal.slice(index, nextLineBreak === -1 ? lineEnd : nextLineBreak);

    if (openFence) {
      if (isFenceClose(line, openFence)) {
        openFence = null;
        boundary = lineEnd;
      }
      index = lineEnd;
      continue;
    }

    const openingFence = getFenceMarker(line);
    if (openingFence) {
      openFence = openingFence;
      index = lineEnd;
      continue;
    }

    if (line.trim() === "") {
      boundary = lineEnd;
    }
    index = lineEnd;
  }

  return boundary;
}

for (const [language, definition, aliases] of [
  ["bash", bash, ["sh", "shell"]],
  ["cpp", cpp, ["c++", "cxx"]],
  ["css", css, []],
  ["diff", diff, ["patch"]],
  ["go", go, ["golang"]],
  ["java", java, []],
  ["javascript", javascript, ["js", "jsx"]],
  ["json", json, []],
  ["markdown", markdown, ["md"]],
  ["python", python, ["py"]],
  ["rust", rust, ["rs"]],
  ["typescript", typescript, ["ts", "tsx"]],
  ["xml", xml, ["html", "svg"]],
  ["yaml", yaml, ["yml"]],
] as const) {
  hljs.registerLanguage(language, definition);
  if (aliases.length > 0) {
    hljs.registerAliases([...aliases], { languageName: language });
  }
}

function normalizeHighlightLanguage(lang: string): string {
  const normalized = lang.trim().toLowerCase();
  if (!normalized) {
    return "";
  }
  const aliases: Record<string, string> = {
    "c++": "cpp",
    cxx: "cpp",
    js: "javascript",
    jsx: "javascript",
    md: "markdown",
    sh: "bash",
    shell: "bash",
    ts: "typescript",
    tsx: "typescript",
  };
  return aliases[normalized] ?? normalized;
}

const autoHighlightLanguages = [
  "bash",
  "cpp",
  "css",
  "diff",
  "go",
  "java",
  "javascript",
  "json",
  "markdown",
  "python",
  "rust",
  "typescript",
  "xml",
  "yaml",
];

export function highlightCode(text: string, lang: string): string {
  const language = normalizeHighlightLanguage(lang);
  try {
    if (language && hljs.getLanguage(language)) {
      return hljs.highlight(text, { language, ignoreIllegals: true }).value;
    }
    if (!language && text.trim()) {
      const result = hljs.highlightAuto(text, autoHighlightLanguages);
      if (result.relevance >= 2) {
        return result.value;
      }
    }
  } catch {
    // Fall back to escaped plaintext; malformed input should not break chat rendering.
  }
  return escapeHtml(text);
}

function codeClassAttribute(lang: string, highlighted: string): string {
  const classes = [
    highlighted.includes("hljs-") ? "hljs" : "",
    lang ? `language-${lang}` : "",
  ].filter(Boolean);
  return classes.length > 0 ? ` class="${escapeHtml(classes.join(" "))}"` : "";
}

function renderCodeElement(
  text: string,
  lang: string,
  options: { blockArt?: boolean } = {},
): string {
  if (options.blockArt || isMarkdownBlockArtText(text)) {
    return `<pre><code class="markdown-block-art">${escapeHtml(text)}</code></pre>`;
  }
  const highlighted = highlightCode(text, lang);
  const classAttr = codeClassAttribute(lang, highlighted);
  return `<pre><code${classAttr}>${highlighted}</code></pre>`;
}

function renderCodeBlock(
  text: string,
  lang: string,
  env: unknown,
  options: { blockArt?: boolean; copyText?: string } = {},
): string {
  const blockArt = options.blockArt || isMarkdownBlockArtText(text);
  const codeBlock = renderCodeElement(text, lang, { blockArt });
  if (!shouldRenderCodeBlockCopy(env)) {
    return codeBlock;
  }
  const langLabel = lang ? `<span class="code-block-lang">${escapeHtml(lang)}</span>` : "";
  const copyText = options.copyText ?? text;
  const copyPayload = blockArt ? encodeBlockArtCodeBlockCopyPayload(copyText) : copyText;
  const attrSafe = escapeHtml(copyPayload);
  const encodingAttr = blockArt
    ? ` data-code-encoding="${blockArtCodeBlockCopyPayloadEncoding}"`
    : "";
  const copyBtn = `<button type="button" class="code-block-copy" data-code="${attrSafe}"${encodingAttr} aria-label="${escapeHtml(t("common.copyCode"))}"><span class="code-block-copy__idle">${escapeHtml(t("common.copy"))}</span><span class="code-block-copy__done">${escapeHtml(t("common.copied"))}</span></button>`;
  const header = `<div class="code-block-header">${langLabel}${copyBtn}</div>`;

  const trimmed = text.trim();
  const isJson =
    lang === "json" ||
    (!lang &&
      ((trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]"))));

  if (isJson) {
    const lineCount = text.split("\n").length;
    const label = lineCount > 1 ? `JSON &middot; ${lineCount} lines` : "JSON";
    return `<details class="json-collapse"><summary>${label}</summary><div class="code-block-wrapper">${header}${codeBlock}</div></details>`;
  }

  return `<div class="code-block-wrapper">${header}${codeBlock}</div>`;
}

function codeBlockCopyTextFromMarkdownToken(content: string): string {
  return content.endsWith("\n") ? content.slice(0, -1) : content;
}

export const md = new MarkdownIt({
  html: true, // Enable HTML recognition so html_block/html_inline overrides can escape it
  breaks: true,
  linkify: true,
});

// Super Pinkie patch apply-chat-math: plain markdown eats TeX (`\\` -> `\`, `\{` -> `{`,
// `\(` -> `(`). An inline rule ($…$, $$…$$, \(…\), \[…\]) runs before markdown-it's escape
// rule and a block rule takes $$ … $$ / \[ … \] on their own lines. Matches render as
// <span|div class="pk-math"> holding the raw TeX as text until the sanitized
// Markdown is passed to KaTeX. Prices such as "$5 到 $10" stay text (no space after the opening $, none
// before the closing $, no digit right after it).
function pkMathEscape(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// An @-mentioned conversation shows as one chip. Matched on the source text, before
// any other rule, so a title with `*`, `[` or backticks stays in one piece.
md.inline.ruler.before("escape", "pk_mention", (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x40 /* @ */) {
    return false;
  }
  const mentions = (state.env as Partial<MarkdownRenderEnv> | undefined)?.mentions;
  const mention = mentions?.find((item) => state.src.startsWith(item.label, state.pos));
  if (!mention) {
    return false;
  }
  if (!silent) {
    const tag = mention.sessionKey ? "button" : "span";
    const open = state.push("mention_ref_open", tag, 1);
    open.attrSet("class", "pinkie-mention-ref");
    if (mention.sessionKey) {
      open.attrSet("type", "button");
      open.attrSet("data-session-key", mention.sessionKey);
      open.attrSet("title", `打开会话「${mention.title}」`);
    } else {
      open.attrSet("title", `引用的会话「${mention.title}」`);
    }
    // Its own token type keeps file links and linkify out of the title.
    state.push("mention_ref_name", "", 0).content = mention.label.slice(2, -1);
    state.push("mention_ref_close", tag, -1);
  }
  state.pos += mention.label.length;
  return true;
});

md.renderer.rules.mention_ref_name = (tokens, idx) =>
  `<span class="pinkie-mention-ref__name">${escapeHtml(tokens[idx].content)}</span>`;

md.inline.ruler.before("escape", "pk_math", (state, silent) => {
  const src = state.src;
  const pos = state.pos;
  const max = state.posMax;
  const ch = src.charCodeAt(pos);
  let open: string;
  let close: string;
  let start: number;
  if (ch === 36) {
    const dbl = src.charCodeAt(pos + 1) === 36;
    open = dbl ? "$$" : "$";
    close = open;
    start = pos + open.length;
    if (start >= max) {
      return false;
    }
    const c = src.charCodeAt(start);
    if (!dbl && (c === 32 || c === 9 || c === 10)) {
      return false;
    }
  } else if (ch === 92 && (src.charCodeAt(pos + 1) === 40 || src.charCodeAt(pos + 1) === 91)) {
    open = src.slice(pos, pos + 2);
    close = open === "\\(" ? "\\)" : "\\]";
    start = pos + 2;
  } else {
    return false;
  }
  let end = start;
  for (;;) {
    end = src.indexOf(close, end);
    if (end === -1 || end >= max) {
      return false;
    }
    let k = end - 1;
    let backslashes = 0;
    while (k >= start && src.charCodeAt(k) === 92) {
      backslashes++;
      k--;
    }
    if (close === "$" || close === "$$") {
      if (backslashes % 2 === 0) {
        break;
      }
    } else {
      break;
    }
    end += 1;
  }
  if (end === start) {
    return false;
  }
  if (close === "$") {
    const pc = src.charCodeAt(end - 1);
    const nc = src.charCodeAt(end + 1);
    if (pc === 32 || pc === 9 || pc === 10) {
      return false;
    }
    if (nc >= 48 && nc <= 57) {
      return false;
    }
  }
  if (!silent) {
    const token = state.push("pk_math", "", 0);
    token.content = src.slice(start, end);
    token.markup = open;
    token.info = open === "$$" || open === "\\[" ? "display" : "";
  }
  state.pos = end + close.length;
  return true;
});

// Windows 路径里的反斜杠不是转义符：交给 markdown-it 会在每个 `\U`、`\周` 处拆成几段（认不出链接），
// `\.openclaw` 还会丢掉反斜杠。盘符后面的整条文件路径一次吃掉。
const WINDOWS_PATH_TAIL_RE = new RegExp(
  `(?:\\\\${UNICODE_SEGMENT_SOURCE})*\\\\${UNICODE_SEGMENT_SOURCE}\\.${FILE_EXTENSION_SOURCE}`,
  "uy",
);
md.inline.ruler.before("escape", "pk_windows_path", (state, silent) => {
  const env = state.env as Partial<MarkdownRenderEnv> | undefined;
  if (
    env?.fileLinks !== true ||
    state.src.charCodeAt(state.pos) !== 92 ||
    !/(?:^|[^A-Za-z])[A-Za-z]:$/.test(state.pending)
  ) {
    return false;
  }
  WINDOWS_PATH_TAIL_RE.lastIndex = state.pos;
  const match = WINDOWS_PATH_TAIL_RE.exec(state.src);
  if (!match || state.pos + match[0].length > state.posMax) {
    return false;
  }
  if (!silent) {
    state.pending += match[0];
  }
  state.pos += match[0].length;
  return true;
});

md.block.ruler.before(
  "fence",
  "pk_math_block",
  (state, startLine, endLine, silent) => {
    if (state.sCount[startLine] - state.blkIndent >= 4) {
      return false;
    }
    const first = state.src.slice(
      state.bMarks[startLine] + state.tShift[startLine],
      state.eMarks[startLine],
    );
    let open: string;
    let close: string;
    if (first.startsWith("$$")) {
      open = "$$";
      close = "$$";
    } else if (first.startsWith("\\[")) {
      open = "\\[";
      close = "\\]";
    } else {
      return false;
    }
    const rest = first.slice(open.length);
    let line = startLine;
    let body: string | null = null;
    const sameLine = rest.indexOf(close);
    if (sameLine !== -1) {
      if (rest.slice(sameLine + close.length).trim() !== "") {
        return false;
      }
      body = rest.slice(0, sameLine);
    } else {
      const parts = [rest];
      for (line = startLine + 1; line < endLine; line++) {
        const text = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
        const at = text.indexOf(close);
        if (at !== -1) {
          if (text.slice(at + close.length).trim() !== "") {
            return false;
          }
          parts.push(text.slice(0, at));
          body = parts.join("\n");
          break;
        }
        parts.push(text);
      }
      if (body === null) {
        return false;
      }
    }
    if (silent) {
      return true;
    }
    state.line = line + 1;
    const token = state.push("pk_math_block", "", 0);
    token.block = true;
    token.content = body.trim();
    token.map = [startLine, state.line];
    token.markup = open;
    return true;
  },
  { alt: ["paragraph", "reference", "blockquote", "list"] },
);

md.renderer.rules.pk_math = (tokens, idx) =>
  `<span class="pk-math${tokens[idx].info ? " pk-math--display" : ""}">${pkMathEscape(tokens[idx].content)}</span>`;
md.renderer.rules.pk_math_block = (tokens, idx) =>
  `<div class="pk-math pk-math--block">${pkMathEscape(tokens[idx].content)}</div>\n`;

// Super Pinkie patch apply-chat-linebreaks: CommonMark treats punctuation right inside a
// closing/opening `**` next to a Han character as literal, so `按照**【四步法】**复盘` showed
// the asterisks. Accept that narrow Chinese prose case as strong text; code spans/fences and
// ordinary emphasis keep the original parser behavior. Nested text is parsed into its own
// token array so outer emphasis delimiter indices are not disturbed.
md.inline.ruler.before("emphasis", "pk_cjk_strong", (state, silent) => {
  const src = state.src;
  const start = state.pos;
  if (src.slice(start, start + 2) !== "**") {
    return false;
  }
  const end = src.indexOf("**", start + 2);
  if (end < 0 || end >= state.posMax) {
    return false;
  }
  const text = src.slice(start + 2, end);
  if (!text || /[\r\n]/.test(text) || /^\s|\s$/.test(text) || !/\p{Script=Han}/u.test(text)) {
    return false;
  }
  const before = src[start - 1] || "";
  const after = src[end + 2] || "";
  if (
    !(/\p{Script=Han}/u.test(before) && /^\p{P}/u.test(text)) &&
    !(/\p{Script=Han}/u.test(after) && /\p{P}$/u.test(text))
  ) {
    return false;
  }
  if (!silent) {
    const open = state.push("strong_open", "strong", 1);
    open.markup = "**";
    const children: typeof state.tokens = [];
    state.md.inline.parse(text, state.md, state.env, children);
    for (const child of children) {
      const token = state.push(child.type, child.tag, child.nesting);
      const level = token.level;
      Object.assign(token, child);
      token.level = level;
    }
    const close = state.push("strong_close", "strong", -1);
    close.markup = "**";
  }
  state.pos = end + 2;
  return true;
});

// Enable GFM strikethrough (~~text~~) to match original marked.js behavior.
// markdown-it uses <s> tags; we added "s" to allowedTags for DOMPurify.
md.enable("strikethrough");

// Disable fuzzy link detection to prevent bare filenames like "README.md"
// from being auto-linked as "http://README.md". URLs with explicit protocol
// (https://...) and emails are still linkified.
//
// Alternative considered: extensions/matrix/src/matrix/format.ts uses fuzzyLink
// with a file-extension blocklist to filter false positives at render time.
// We chose the www-only approach instead because:
// 1. Matches original marked.js GFM behavior exactly (bare domains were never linked)
// 2. No blocklist to maintain — new TLDs like .ai, .io, .dev would need constant updates
// 3. Predictable behavior — users can always use explicit https:// for any URL
md.linkify.set({ fuzzyLink: false });

// Re-enable www. prefix detection per GFM spec: bare URLs without protocol
// must start with "www." to be auto-linked. This avoids false positives on
// filenames while preserving expected behavior for "www.example.com".
// GFM spec: valid domain = alphanumeric/underscore/hyphen segments separated
// by periods, at least one period, no underscores in last two segments.
md.linkify.add("www", {
  validate(text, pos) {
    const tail = text.slice(pos);
    // Match: . followed by domain and optional path, matching marked.js behavior.
    // Stops at whitespace, < (HTML tag boundary), or CJK characters (RFC 3986:
    // raw CJK is not valid in URLs; percent-encoded CJK like %E4%BD%A0 is fine).
    const match = tail.match(
      /^\.(?:[a-zA-Z0-9-]+\.?)+[^\s<\u2E80-\u2FFF\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF01-\uFF60]*/,
    );
    if (!match) {
      return 0;
    }
    let len = match[0].length;

    // Strip trailing punctuation per GFM extended autolink spec.
    // GFM says: ?, !, ., ,, :, *, _, ~ are not part of the autolink if trailing.

    // Balance checking config: closeChar -> openChar mapping.
    // Strip trailing close chars only when unbalanced (more closes than opens).
    // For self-matching pairs like "", open === close (strip if odd count).
    const balancePairs: Record<string, string> = {
      ")": "(",
      "]": "[",
      "}": "{",
      '"': '"',
      "'": "'",
    };

    // Pre-count balanced pairs to avoid O(n²) rescans.
    // balance[closeChar] = count(open) - count(close), negative means unbalanced
    const balance: Record<string, number> = {};
    for (const [close, open] of Object.entries(balancePairs)) {
      balance[close] = 0;
      for (let i = 0; i < len; i++) {
        const c = tail[i];
        if (open === close) {
          // Self-matching pair (e.g., "") — toggle between 0 and 1
          if (c === open) {
            balance[close] = balance[close] === 0 ? 1 : 0;
          }
        } else if (c === open) {
          // Distinct open/close (e.g., ())
          balance[close]++;
        } else if (c === close) {
          balance[close]--;
        }
      }
    }

    while (len > 0) {
      const ch = tail[len - 1];
      // GFM trailing punctuation: ?, !, ., ,, :, *, _, ~ stripped unconditionally.
      // Semicolon is handled specially below (entity reference rule).
      if (/[?!.,:*_~]/.test(ch)) {
        len--;
        continue;
      }
      // GFM entity reference rule: strip trailing &entity; sequences.
      // Only strip ; when preceded by &<alphanumeric>+ (e.g., &amp; &lt; &hl;).
      if (ch === ";") {
        // Backward scan to find & (O(n) total, avoids string allocation)
        let j = len - 2;
        while (j >= 0 && /[a-zA-Z0-9]/.test(tail[j])) {
          j--;
        }
        // j < len - 2 ensures at least one alphanumeric between & and ;
        if (j >= 0 && tail[j] === "&" && j < len - 2) {
          len = j;
          continue;
        }
        // Not an entity reference, stop stripping
        break;
      }
      // Handle balanced pairs — only strip close char if unbalanced.
      const open = balancePairs[ch];
      if (open !== undefined) {
        if (open === ch) {
          // Self-matching: strip if odd count (unbalanced)
          if (balance[ch] !== 0) {
            balance[ch] = 0;
            len--;
            continue;
          }
        } else if (balance[ch] < 0) {
          // Distinct pair: strip if more closes than opens
          balance[ch]++;
          len--;
          continue;
        }
      }
      break;
    }
    return len;
  },
  normalize(match) {
    match.url = "http://" + match.url;
  },
});

// Override default link validator to allow all URLs through to renderers.
// marked.js does not validate URLs at all — it generates <a>/<img> tags for
// everything and relies on DOMPurify to strip dangerous schemes.
//
// We match this behavior exactly:
// - All URLs pass validation, including javascript:, vbscript:, file:, data:
// - Images: renderer.rules.image shows alt text for non-data-image URLs
// - Links: DOMPurify strips dangerous href schemes, leaving safe anchor text
// - Blocking at validateLink would skip token generation entirely, causing raw
//   markdown source to appear instead of graceful fallbacks.
md.validateLink = () => true;

// Trim trailing CJK characters from auto-linked URLs (RFC 3986: raw CJK is
// not valid in URLs). markdown-it's built-in linkify for https:// URLs may
// swallow adjacent CJK text into the URL. This core rule runs after linkify
// and splits the CJK suffix back into a plain text token.
md.core.ruler.after("linkify", "linkify-cjk-trim", (state) => {
  for (const blockToken of state.tokens) {
    if (blockToken.type !== "inline" || !blockToken.children) {
      continue;
    }
    const children = blockToken.children;
    for (let i = children.length - 1; i >= 0; i--) {
      const token = children[i];
      if (token.type !== "link_open") {
        continue;
      }
      // Only trim linkify-generated autolinks, not explicit markdown links
      // like [OpenClaw中文](https://docs.openclaw.ai) where CJK in display
      // text is intentional and href must not be rewritten.
      if (token.markup !== "linkify") {
        continue;
      }
      // Use the display text to find CJK boundary (href may be percent-encoded)
      const textToken = children[i + 1];
      if (!textToken || textToken.type !== "text") {
        continue;
      }
      const displayText = textToken.content;
      // Scan backward to find trailing CJK suffix only.
      // Middle CJK must be preserved (e.g. https://example.com/你/test stays intact);
      // only strip a contiguous CJK tail adjacent to non-URL text.
      let cjkIdx = displayText.length;
      while (cjkIdx > 0 && CJK_RE.test(displayText[cjkIdx - 1])) {
        cjkIdx--;
      }
      if (cjkIdx <= 0 || cjkIdx === displayText.length) {
        continue;
      }
      // Split: URL part and CJK tail from display text
      const trimmedDisplay = displayText.slice(0, cjkIdx);
      const cjkTail = displayText.slice(cjkIdx);
      // Rebuild href by preserving the scheme prefix that linkify added but
      // display text omits (e.g. "mailto:" for emails, "http://" for www links).
      const href = token.attrGet("href") ?? "";
      const prefixLen = href.indexOf(displayText);
      const hrefPrefix = prefixLen > 0 ? href.slice(0, prefixLen) : "";
      token.attrSet("href", hrefPrefix + trimmedDisplay);
      textToken.content = trimmedDisplay;
      // Find link_close and insert CJK text after it
      for (let j = i + 1; j < children.length; j++) {
        if (children[j].type === "link_close") {
          const tailToken = new state.Token("text", "", 0);
          tailToken.content = cjkTail;
          children.splice(j + 1, 0, tailToken);
          break;
        }
      }
    }
  }
});

function isFileLinkBoundaryBefore(value: string, index: number): boolean {
  const char = value[index - 1];
  return char === undefined || /\s/.test(char) || "([{<\"'`（「『《【：，。；、".includes(char);
}

function isFileLinkBoundaryAfter(value: string, index: number): boolean {
  const char = value[index];
  return (
    char === undefined || /\s/.test(char) || ".,;:!?)]}>\"'）」』》】：，。；、！？".includes(char)
  );
}

md.core.ruler.after("linkify", "file-links", (state) => {
  const env = state.env as Partial<MarkdownRenderEnv> | undefined;
  if (env?.fileLinks !== true) {
    return;
  }
  function openFileAction(target: { path: string; line: number | null }) {
    const open = new state.Token("file_preview_open", "button", 1);
    open.attrSet("type", "button");
    open.attrSet("class", "markdown-file-link");
    open.attrSet("data-file-path", target.path);
    if (target.line !== null) {
      open.attrSet("data-file-line", String(target.line));
    }
    return open;
  }
  for (const blockToken of state.tokens) {
    if (blockToken.type !== "inline" || !blockToken.children) {
      continue;
    }
    const children = blockToken.children;
    const linkTags: string[] = [];
    for (let index = 0; index < children.length; index += 1) {
      const token = children[index];
      if (token.type === "link_open") {
        const href = token.attrGet("href");
        if (href) {
          let decodedHref = href;
          try {
            decodedHref = decodeURIComponent(href);
          } catch {
            // Keep the raw href when malformed percent escapes cannot be decoded.
          }
          if (!decodedHref.includes("://")) {
            const target =
              parseFileLinkTarget(decodedHref, { delimited: true }) ??
              (isHostLocalFileHref(decodedHref) ? splitFileLineSuffix(decodedHref.trim()) : null);
            if (target) {
              const action = openFileAction(target);
              const title = token.attrGet("title");
              if (title !== null) {
                action.attrSet("title", title);
              }
              children[index] = action;
            }
          }
        }
        linkTags.push(children[index].tag);
        continue;
      }
      if (token.type === "link_close") {
        token.tag = linkTags.pop() ?? token.tag;
        continue;
      }
      // Labels (including inline code) must not become a second interactive control.
      if (linkTags.length > 0) {
        continue;
      }
      if (token.type === "code_inline") {
        const target = parseFileLinkTarget(token.content, { delimited: true });
        if (target) {
          children.splice(
            index,
            1,
            openFileAction(target),
            token,
            new state.Token("file_preview_close", "button", -1),
          );
          index += 2;
        }
        continue;
      }
      if (token.type !== "text") {
        continue;
      }

      const replacements: typeof children = [];
      let cursor = 0;
      FILE_LINK_SCAN_RE.lastIndex = 0;
      for (const match of token.content.matchAll(FILE_LINK_SCAN_RE)) {
        const matchIndex = match.index;
        const matched = match[0];
        const matchEnd = matchIndex + matched.length;
        if (
          !isFileLinkBoundaryBefore(token.content, matchIndex) ||
          !isFileLinkBoundaryAfter(token.content, matchEnd)
        ) {
          continue;
        }
        const isPrefixed = /^(?:~\/|\.\.\/|\.\/|\/|[A-Za-z]:[\\/])/.test(matched);
        const hasNonAscii = /[^\x20-\x7E]/.test(matched);
        // Unprefixed Unicode paths in bare prose must follow an explicit label or
        // container delimiter (whitespace, colon, quote, bracket — never a clause
        // separator like `，` or sentence start) so CJK prose is never swallowed.
        if (hasNonAscii && !isPrefixed) {
          const prevChar = token.content[matchIndex - 1];
          const explicitUnicodeDelimiter =
            prevChar !== undefined && (/\s/.test(prevChar) || "([{<\"'`（「『《【：:".includes(prevChar));
          if (!explicitUnicodeDelimiter && !(matchIndex === 0 && matchEnd === token.content.length)) {
            continue;
          }
        }
        const target = parseFileLinkTarget(matched, { delimited: hasNonAscii });
        if (!target) {
          continue;
        }
        if (matchIndex > cursor) {
          const leading = new state.Token("text", "", 0);
          leading.content = token.content.slice(cursor, matchIndex);
          replacements.push(leading);
        }
        const label = new state.Token("text", "", 0);
        const action = openFileAction(target);
        label.content = matched;
        if (env.shortFileLinks === true && ABSOLUTE_PATH_RE.test(target.path)) {
          label.content = matched.slice(
            Math.max(matched.lastIndexOf("/"), matched.lastIndexOf("\\")) + 1,
          );
          action.attrSet("title", matched);
          action.attrSet("data-file-short", "1");
        }
        replacements.push(action, label, new state.Token("file_preview_close", "button", -1));
        cursor = matchEnd;
      }
      if (replacements.length === 0) {
        continue;
      }
      if (cursor < token.content.length) {
        const trailing = new state.Token("text", "", 0);
        trailing.content = token.content.slice(cursor);
        replacements.push(trailing);
      }
      children.splice(index, 1, ...replacements);
      index += replacements.length - 1;
    }
  }
});

// Older Product shells scan individual text nodes for [n], but do not
// recognize native file preview buttons as controls. Keep markers in these
// labels literal. Run after text_join so entity escapes are already decoded.
md.core.ruler.after("text_join", "file-preview-citation-labels", (state) => {
  const env = state.env as Partial<MarkdownRenderEnv> | undefined;
  if (env?.fileLinks !== true) {
    return;
  }
  for (const block of state.tokens) {
    const children = block.type === "inline" ? block.children : null;
    if (!children) {
      continue;
    }
    let inFilePreview = false;
    for (let index = 0; index < children.length; index += 1) {
      const token = children[index];
      if (token.tag === "button") {
        inFilePreview = token.type === "file_preview_open";
      }
      if (!inFilePreview || token.type !== "text") {
        continue;
      }

      const label: typeof children = [];
      let cursor = 0;
      const appendText = (content: string) => {
        const text = new state.Token("text", "", 0);
        text.content = content;
        label.push(text);
      };
      for (const match of token.content.matchAll(/\[(\d{1,2})\]/g)) {
        appendText(token.content.slice(cursor, match.index + 1));
        label.push(new state.Token("span_open", "span", 1));
        appendText(match[1]);
        label.push(new state.Token("span_close", "span", -1));
        cursor = match.index + match[0].length - 1;
      }
      if (cursor > 0) {
        appendText(token.content.slice(cursor));
        children.splice(index, 1, ...label);
        index += label.length - 1;
      }
    }
  }
});

// Enable GFM task list checkboxes (- [x] / - [ ]).
// enabled: false keeps checkboxes read-only (disabled="") — task lists in
// chat messages are display-only, not interactive forms.
// label: false avoids wrapping item text in <label>, which would break
// accessibility when the item contains links (MDN warns against anchors inside labels).
md.use(markdownItTaskLists, { enabled: false, label: false });

// Mark the <input> html_inline token inside task-list items as trusted so the
// html_inline override lets it through. With label: false, the plugin generates
// only a single <input ...> token per item.
// We identify task-list items by the class="task-list-item" the plugin sets.
md.core.ruler.after("github-task-lists", "task-list-allowlist", (state) => {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i].type !== "inline" || !tokens[i].children) {
      continue;
    }
    if (tokens[i - 1].type !== "paragraph_open") {
      continue;
    }
    if (tokens[i - 2].type !== "list_item_open") {
      continue;
    }
    const listItem = tokens[i - 2];
    const cls = listItem.attrGet("class") ?? "";
    if (!cls.includes("task-list-item")) {
      continue;
    }
    // Only trust the checkbox <input> token from the plugin, not other user-supplied HTML.
    // The plugin inserts an <input> at the start; user HTML elsewhere must stay escaped.
    for (const child of tokens[i].children!) {
      if (child.type === "html_inline" && /^<input\s/i.test(child.content)) {
        child.meta = { taskListPlugin: true };
        break; // Only one checkbox per item
      }
    }
  }
});

// Override html_block and html_inline to escape raw HTML (#13937).
// Exception: html_inline tokens marked by a trusted plugin (meta.taskListPlugin)
// are allowed through — they are generated by our own plugin pipeline, not user input,
// and DOMPurify provides the final safety net regardless.
md.renderer.rules.html_block = (tokens, idx) => {
  return escapeHtml(tokens[idx].content) + "\n";
};
md.renderer.rules.html_inline = (tokens, idx) => {
  const token = tokens[idx];
  if (token.meta?.taskListPlugin === true) {
    return token.content;
  }
  // Super Pinkie patch apply-chat-linebreaks: a lone `<br>` is a line break, not text.
  if (isStandaloneLineBreak(token)) {
    return "<br>";
  }
  return escapeHtml(token.content);
};

function isStandaloneLineBreak(token: { type: string; content?: string }): boolean {
  return token.type === "html_inline" && /^<br\s*\/?\s*>$/i.test(String(token.content || ""));
}

// Override image to only allow base64 data URIs (#15437)
md.renderer.rules.image = (tokens, idx) => {
  const token = tokens[idx];
  const src = token.attrGet("src")?.trim() ?? "";
  // Use token.content which preserves raw markdown formatting (e.g. **bold**)
  // to match original marked.js behavior.
  const alt = normalizeMarkdownImageLabel(token.content);
  if (!INLINE_DATA_IMAGE_RE.test(src)) {
    return escapeHtml(alt);
  }
  return `<img class="markdown-inline-image" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`;
};

// Override fenced code blocks with copy button + JSON collapse
md.renderer.rules.fence = (tokens, idx, _options, env) => {
  const token = tokens[idx];
  // token.info contains the full fence info string (e.g., "json title=foo");
  // extract only the first whitespace-separated token as the language.
  const lang = token.info.trim().split(/\s+/)[0] || "";
  return renderCodeBlock(token.content, lang, env, {
    copyText: codeBlockCopyTextFromMarkdownToken(token.content),
  });
};

// Override indented code blocks (code_block) with the same treatment as fence
md.renderer.rules.code_block = (tokens, idx, _options, env) => {
  const content = tokens[idx].content;
  return renderCodeBlock(content, "", env, {
    copyText: codeBlockCopyTextFromMarkdownToken(content),
  });
};

function markdownOptionsPrefix(renderOptions: NormalizedMarkdownRenderOptions): string {
  const mentionKey = renderOptions.mentions.length ? JSON.stringify(renderOptions.mentions) : "";
  return `${i18n.getLocale()}\0${renderOptions.codeBlockChrome}\0${renderOptions.fileLinks}\0${renderOptions.shortFileLinks}\0${mentionKey}`;
}

function renderSanitizedMarkdownResult(
  markdownLocal: string,
  options: MarkdownRenderOptions = {},
): RenderedChunk {
  const renderOptions = normalizeMarkdownRenderOptions(options);
  const rawInput = stripUnsupportedCitationControlMarkers(markdownLocal).replace(/\r\n?/g, "\n");
  const input = rawInput.trim();
  if (!input) {
    return { html: "", pendingMath: false };
  }
  installHooks();
  const renderInput = isMarkdownBlockArtText(rawInput) ? rawInput : input;
  const cacheKey = `${markdownOptionsPrefix(renderOptions)}\0${renderInput}`;
  if (input.length <= MARKDOWN_CACHE_MAX_CHARS) {
    const cached = getCachedMarkdown(cacheKey);
    if (cached !== null) {
      return { html: cached, pendingMath: false };
    }
  }
  const truncated = truncateText(renderInput, MARKDOWN_CHAR_LIMIT);
  if (isMarkdownBlockArtText(truncated.text)) {
    const rendered = renderCodeBlock(appendMarkdownTruncationNotice(truncated), "", renderOptions, {
      blockArt: true,
    });
    const sanitized = DOMPurify.sanitize(rendered, sanitizeOptions);
    if (input.length <= MARKDOWN_CACHE_MAX_CHARS) {
      setCachedMarkdown(cacheKey, sanitized);
    }
    return { html: sanitized, pendingMath: false };
  }
  if (truncated.text.length > MARKDOWN_PARSE_LIMIT) {
    // Large plain-text replies should stay readable without inheriting the
    // capped code-block chrome, while still preserving whitespace for logs
    // and other structured text that commonly trips the parse guard.
    const html = toEscapedPlainTextHtml(appendMarkdownTruncationNotice(truncated));
    const sanitized = DOMPurify.sanitize(html, sanitizeOptions);
    if (input.length <= MARKDOWN_CACHE_MAX_CHARS) {
      setCachedMarkdown(cacheKey, sanitized);
    }
    return { html: sanitized, pendingMath: false };
  }
  let rendered: string;
  try {
    rendered = md.render(appendMarkdownTruncationNotice(truncated), renderOptions);
  } catch (err) {
    // Fall back to escaped plain text when md.render() throws (#36213).
    console.warn("[markdown] md.render failed, falling back to plain text:", err);
    // Super Pinkie patch apply-chat-linebreaks: show it as readable wrapped text.
    rendered = toEscapedPlainTextHtml(appendMarkdownTruncationNotice(truncated));
  }
  const { html: sanitized, pendingMath } = sanitizeRenderedMarkdown(rendered);
  // A `.pk-math` placeholder that KaTeX hasn't typeset yet (cold on-demand
  // import still in flight) must never be cached: the cache would then
  // permanently serve the raw, un-typeset placeholder HTML on every later
  // render of the same text (e.g. after a virtual-list recycle), even once
  // KaTeX has since finished loading (cle-core katex-cache-fix).
  if (input.length <= MARKDOWN_CACHE_MAX_CHARS && !pendingMath) {
    setCachedMarkdown(cacheKey, sanitized);
  }
  return { html: sanitized, pendingMath };
}

export function toSanitizedMarkdownHtml(
  markdownLocal: string,
  options: MarkdownRenderOptions = {},
): string {
  return renderSanitizedMarkdownResult(markdownLocal, options).html;
}

// Sanitize the rendered Markdown first; only afterward, if any `.pk-math` placeholder
// (see pkMathEscape above) survived DOMPurify, hand the fragment to the on-demand KaTeX
// renderer (render-markdown-math.ts), which lazily imports the library only when a formula
// is actually present. The HTML allowlist is never broadened for KaTeX's own markup.
//
// Returns `pendingMath: true` when at least one `.pk-math` node could not be
// typeset synchronously (KaTeX was cold): the caller must skip caching that
// result, see hasPendingMath() in render-markdown-math.ts.
function sanitizeRenderedMarkdown(rendered: string): { html: string; pendingMath: boolean } {
  if (!rendered.includes('class="pk-math')) {
    return { html: DOMPurify.sanitize(rendered, sanitizeOptions), pendingMath: false };
  }
  const fragment = DOMPurify.sanitize(rendered, { ...sanitizeOptions, RETURN_DOM_FRAGMENT: true });
  renderMarkdownMath(fragment);
  const pendingMath = hasPendingMath(fragment);
  const template = document.createElement("template");
  template.content.append(fragment);
  return { html: template.innerHTML, pendingMath };
}

function toEscapedPlainTextHtml(value: string): string {
  return `<div class="markdown-plain-text-fallback">${escapeHtml(value.replace(/\r\n?/g, "\n"))}</div>`;
}

export function toStreamingPlainTextHtml(markdownLocal: string): string {
  const input = normalizeMarkdownInput(markdownLocal);
  if (!input) {
    return "";
  }
  return toEscapedPlainTextHtml(input);
}

export function toStreamingMarkdownHtml(
  markdownLocal: string,
  options: MarkdownRenderOptions = {},
): string {
  const { stableHtml, tailHtml } = renderStreamingMarkdown(markdownLocal, options);
  return `${stableHtml}${tailHtml}`;
}

/** The same HTML as {@link toStreamingMarkdownHtml}, one string per finished block plus the tail. */
export function toStreamingMarkdownParts(
  markdownLocal: string,
  options: MarkdownRenderOptions = {},
): string[] {
  const { stableBlocks, tailHtml } = renderStreamingMarkdown(markdownLocal, options);
  return tailHtml ? [...stableBlocks, tailHtml] : stableBlocks;
}

/** Unfinished text stays a text binding. Only sanitized, completed markup may reach unsafeHTML. */
export function streamingMarkdownChunks(
  markdown: string,
  options: MarkdownRenderOptions = {},
): Array<{ html: string } | { text: string }> {
  const { stableBlocks, tailHtml, tailText } = renderStreamingMarkdown(markdown, options);
  const chunks: Array<{ html: string } | { text: string }> = stableBlocks.map((html) => ({ html }));
  if (tailText !== undefined) {
    chunks.push({ text: tailText });
  } else if (tailHtml) {
    chunks.push({ html: tailHtml });
  }
  return chunks;
}

function renderStreamingMarkdown(
  markdownLocal: string,
  options: MarkdownRenderOptions,
): { stableHtml: string; stableBlocks: string[]; tailHtml: string; tailText?: string } {
  const rawInput = stripUnsupportedCitationControlMarkers(markdownLocal).replace(/\r\n?/g, "\n");
  if (isMarkdownBlockArtText(rawInput)) {
    const truncated = truncateText(rawInput, MARKDOWN_CHAR_LIMIT);
    installHooks();
    const tailHtml = DOMPurify.sanitize(
      renderCodeBlock(
        appendMarkdownTruncationNotice(truncated),
        "",
        normalizeMarkdownRenderOptions(options),
        { blockArt: true },
      ),
      sanitizeOptions,
    );
    return { stableHtml: "", stableBlocks: [], tailHtml };
  }

  const input = normalizeMarkdownInput(markdownLocal);
  if (!input) {
    return { stableHtml: "", stableBlocks: [], tailHtml: "" };
  }

  const boundary = findStableStreamingMarkdownBoundary(input);
  if (boundary <= 0) {
    return {
      stableHtml: "",
      stableBlocks: [],
      tailHtml: toEscapedPlainTextHtml(input),
      tailText: input,
    };
  }

  const stableMarkdown = input.slice(0, boundary);
  const streamingTail = input.slice(boundary);
  const renderOptions = normalizeMarkdownRenderOptions(options);
  const { html: stableHtml, blocks: stableBlocks } = renderStableStreamingBlocks({
    optionsKey: markdownOptionsPrefix(renderOptions),
    stableMarkdown,
    parseLimit: MARKDOWN_PARSE_LIMIT,
    isBlockArt: isMarkdownBlockArtText,
    renderChunk: (chunk) => renderSanitizedMarkdownResult(chunk, options),
  });
  if (!streamingTail.trim()) {
    return { stableHtml, stableBlocks, tailHtml: "" };
  }
  return {
    stableHtml,
    stableBlocks,
    tailHtml: toEscapedPlainTextHtml(streamingTail),
    tailText: streamingTail,
  };
}
