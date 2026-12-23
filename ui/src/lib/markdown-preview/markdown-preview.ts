/**
 * K6 port of super-pinkie's ui/injections/laolao-markdown-preview.js: the Markdown renderer
 * behind the standalone material-preview document (a `.md` file opened in the preview
 * window), not the chat thread renderer in components/markdown.ts.
 *
 * The injection was an IIFE bundle rebuilt from this app's own markdown-runtime chunk and
 * configured through window globals (`__pinkieMarkdownEnhanced`, `__pinkieMarkdownAssetToken`,
 * `katex`), publishing `window.__pinkieMarkdownPreview`. Here the same behaviour is a typed
 * module on the libraries cle-core already ships (markdown-it, markdown-it-task-lists,
 * DOMPurify): the host passes the options and the math renderer explicitly, nothing runs at
 * import time and nothing is read from or written to `window`.
 */
import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import markdownItTaskLists from "markdown-it-task-lists";

export interface MarkdownPreviewOptions {
  /** Math and local (relative) images. The native preview turns this on only when it can
   * serve both (KaTeX loaded, `clekk-material://relative/` handler registered). */
  enhanced?: boolean;
  /** Per-document capability token (a UUID) the native handler checks for relative images. */
  assetToken?: string;
  /** Window whose document DOMPurify sanitizes against. Defaults to the global window. */
  window?: Window & typeof globalThis;
}

export interface MarkdownPreview {
  /** Markdown text → sanitized HTML string. */
  render(text: string): string;
}

/** The subset of KaTeX the preview document uses. */
export interface PreviewMathRenderer {
  render(
    tex: string,
    element: HTMLElement,
    options: {
      displayMode: boolean;
      throwOnError: boolean;
      strict: "ignore";
      trust: boolean;
      output: "htmlAndMathml";
    },
  ): void;
}

const ALLOWED_TAGS = [
  "a",
  "p",
  "br",
  "strong",
  "em",
  "s",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ul",
  "ol",
  "li",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "pre",
  "code",
  "img",
  "input",
];
const ALLOWED_ATTR = [
  "href",
  "title",
  "src",
  "alt",
  "start",
  "type",
  "checked",
  "disabled",
  "class",
];
const PREVIEW_URI_REGEXP =
  /^(?:(?:https?|mailto|tel):|clekk-material:\/\/(?:relative|preview)\/|data:image\/(?:png|jpe?g|gif|webp);base64,|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i;
const SAFE_IMAGE_SOURCE =
  /^(?:clekk-material:\/\/(?:relative|preview)\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i;
const ASSET_TOKEN = /^[0-9a-f-]{36}$/i;
const MAX_TEX_LENGTH = 16000;
const TABLE_ALIGN = ["left", "center", "right"] as const;
const TABLE_ALIGN_CLASS = "pinkie-preview-align-";

/**
 * Keeps local images behind the native preview capability: `clekk-material:` and inline
 * raster data URLs pass as-is; in enhanced mode a relative path becomes
 * `clekk-material://relative/<token>/<path>`, which the native handler resolves against the
 * Markdown file and checks again. Anything else (absolute paths, other schemes, `#`, `~`,
 * NUL, a missing/malformed token) yields '' and the image renders as its alt text.
 *
 * Trust boundary: `..` segments (e.g. `../../x.png`) are NOT rejected here, same as the
 * original injection. Containment to the Markdown file's folder is the native
 * `clekk-material://relative/` handler's job (MaterialPreview.swift), which validates the
 * token and the resolved path again; this function only keeps non-local sources out.
 */
export function previewImageSource(value: unknown, options: MarkdownPreviewOptions = {}): string {
  const src = String(value || "");
  if (SAFE_IMAGE_SOURCE.test(src)) {
    return src;
  }
  if (!options.enhanced) {
    return "";
  }
  const token = String(options.assetToken || "");
  if (!ASSET_TOKEN.test(token)) {
    return "";
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(src);
  } catch {
    return "";
  }
  if (!decoded || /^(?:[a-z][a-z0-9+.-]*:|[/\\]|#|~)/i.test(decoded) || decoded.includes("\0")) {
    return "";
  }
  return `clekk-material://relative/${token}/${encodeURIComponent(decoded)}`;
}

// CommonMark treats punctuation right inside `**` next to a Han character as literal, so
// `按照**【四步法】**复盘` kept its asterisks. Same narrow rule as the chat renderer's
// apply-chat-linebreaks patch (components/markdown.ts).
function useCjkStrong(md: MarkdownIt): void {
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
}

// Math is parsed inside Markdown rather than scanned out of the rendered HTML, so literal
// dollars in code stay literal; `$…$` inline and `$$…$$` display. Prices like `$5 到 $10`
// stay text (inline TeX may not start or end with whitespace or be followed by a digit).
function useMath(md: MarkdownIt): void {
  md.inline.ruler.before("escape", "pinkie_preview_math", (state, silent) => {
    const src = state.src;
    const start = state.pos;
    if (src[start] !== "$") {
      return false;
    }
    const display = src[start + 1] === "$";
    const delimiter = display ? "$$" : "$";
    const begin = start + delimiter.length;
    if (begin >= state.posMax || (!display && /\s/.test(src[begin]))) {
      return false;
    }
    let end = begin;
    while ((end = src.indexOf(delimiter, end)) >= 0 && end < state.posMax) {
      let slashes = 0;
      for (let i = end - 1; i >= begin && src[i] === "\\"; i -= 1) {
        slashes += 1;
      }
      if (!(slashes % 2)) {
        break;
      }
      end += delimiter.length;
    }
    if (end < 0 || end >= state.posMax) {
      return false;
    }
    const tex = src.slice(begin, end);
    if (
      !tex.trim() ||
      tex.length > MAX_TEX_LENGTH ||
      (!display && (/[\r\n]/.test(tex) || /\s$/.test(tex) || /\d/.test(src[end + 1] || "")))
    ) {
      return false;
    }
    if (!silent) {
      const token = state.push("pinkie_preview_math", "", 0);
      token.content = tex;
      token.meta = { display };
    }
    state.pos = end + delimiter.length;
    return true;
  });
  md.renderer.rules.pinkie_preview_math = (tokens, index) => {
    const token = tokens[index];
    const display = Boolean((token.meta as { display?: boolean } | null)?.display);
    return `<span class="pinkie-preview-math${display ? " pinkie-preview-math--display" : ""}" data-tex="${md.utils.escapeHtml(token.content)}" data-display="${display ? "1" : "0"}"></span>`;
  };
}

/** Builds the preview renderer: raw HTML off, soft breaks as `<br>`, linkify, read-only task
 * lists, CJK strong; math and relative images only in enhanced mode. */
export function createMarkdownPreview(options: MarkdownPreviewOptions = {}): MarkdownPreview {
  const enhanced = options.enhanced === true;
  // A private DOMPurify instance: the chat renderer installs global hooks on the default one.
  const purify = DOMPurify(options.window ?? window);
  const md = new MarkdownIt({ html: false, breaks: true, linkify: true });
  useCjkStrong(md);
  md.use(markdownItTaskLists, { enabled: false });
  // Match the native document's table alignment without permitting arbitrary
  // style attributes through DOMPurify. The class is generated by the parser.
  for (const kind of ["th_open", "td_open"]) {
    md.renderer.rules[kind] = (tokens, index, renderOptions, _env, self) => {
      const token = tokens[index];
      const align = TABLE_ALIGN.find(
        (direction) => token.attrGet("style") === `text-align:${direction}`,
      );
      if (align) {
        token.attrJoin("class", TABLE_ALIGN_CLASS + align);
      }
      return self.renderToken(tokens, index, renderOptions);
    };
  }
  md.renderer.rules.image = (tokens, index) => {
    const token = tokens[index];
    const src = previewImageSource(token.attrGet("src") || "", options);
    const alt = md.utils.escapeHtml(token.content || "图片");
    return src ? `<img src="${md.utils.escapeHtml(src)}" alt="${alt}">` : alt;
  };
  if (enhanced) {
    useMath(md);
  }
  return {
    render(text: string): string {
      const config: {
        ALLOWED_TAGS: string[];
        ALLOWED_ATTR: string[];
        ALLOWED_URI_REGEXP?: RegExp;
      } = {
        ALLOWED_TAGS: [...ALLOWED_TAGS],
        ALLOWED_ATTR: [...ALLOWED_ATTR],
        // Explicit local preview and raster data schemes are safe in either mode;
        // relative paths themselves still require the enhanced asset capability.
        ALLOWED_URI_REGEXP: PREVIEW_URI_REGEXP,
      };
      if (enhanced) {
        config.ALLOWED_TAGS.push("span");
        config.ALLOWED_ATTR.push("data-tex", "data-display");
      }
      return purify.sanitize(md.render(String(text)), config);
    },
  };
}

/**
 * Renders the preview document: `source`'s text → `target`. Tables get a
 * `.markdown-table` wrapper, links `rel="noopener noreferrer"`, math placeholders go to
 * `math` (KaTeX) and fall back to their `$…$` / `$$…$$` source when it is missing or throws.
 * Marks `target` `data-rendered="markdown"`; if rendering fails, shows the plain text with
 * `.markdown-plain`.
 */
export function renderMarkdownPreviewDocument(
  source: Element,
  target: HTMLElement,
  preview: MarkdownPreview,
  math?: PreviewMathRenderer | null,
): void {
  const doc = target.ownerDocument;
  try {
    target.innerHTML = preview.render(source.textContent ?? "");
    for (const table of target.querySelectorAll("table")) {
      const wrap = doc.createElement("div");
      wrap.className = "markdown-table";
      table.before(wrap);
      wrap.append(table);
      for (const cell of table.querySelectorAll<HTMLElement>("th,td")) {
        const align = TABLE_ALIGN.find((direction) =>
          cell.classList.contains(TABLE_ALIGN_CLASS + direction),
        );
        if (align) {
          cell.style.textAlign = align;
        }
      }
    }
    for (const link of target.querySelectorAll("a")) {
      link.rel = "noopener noreferrer";
    }
    for (const node of target.querySelectorAll<HTMLElement>(".pinkie-preview-math")) {
      const tex = node.dataset.tex || "";
      const display = node.dataset.display === "1";
      try {
        if (!math) {
          throw new Error("math renderer unavailable");
        }
        math.render(tex, node, {
          displayMode: display,
          throwOnError: false,
          strict: "ignore",
          trust: false,
          output: "htmlAndMathml",
        });
      } catch {
        node.textContent = display ? `$$${tex}$$` : `$${tex}$`;
      }
    }
    target.dataset.rendered = "markdown";
  } catch (error) {
    console.warn("Markdown preview unavailable", error);
    target.textContent = source.textContent;
    target.classList.add("markdown-plain");
  }
}
