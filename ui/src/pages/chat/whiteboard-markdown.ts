// Pure Markdown parser and SVG layout helper for Whiteboard notes/MD cards.
// Keeps everything native SVG (no foreignObject) so WebKit zoom, hit-testing,
// archives, and PNG export all stay deterministic and sharp.

export type MdSpanStyle = "plain" | "bold" | "code" | "mark" | "italic" | "link";

export interface MdSpan {
  text: string;
  style: MdSpanStyle;
  match?: boolean;
}

export type MdBlock =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; spans: MdSpan[] }
  | { kind: "paragraph"; spans: MdSpan[] }
  | { kind: "quote"; spans: MdSpan[] }
  | { kind: "list"; marker: string; spans: MdSpan[] }
  | { kind: "code"; lines: string[] }
  | { kind: "hr" }
  | { kind: "blank" };

export interface MdLayoutLine {
  kind: "text" | "hr" | "quote-bar" | "code-bg";
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize?: number;
  fontWeight?: number;
  italic?: boolean;
  muted?: boolean;
  mono?: boolean;
  prefix?: string;
  segments?: Array<{
    text: string;
    x: number;
    w: number;
    style: MdSpanStyle;
    match: boolean;
  }>;
}

export interface MdMatchPoint {
  x: number;
  y: number;
}

export interface MdLayoutResult {
  lines: MdLayoutLine[];
  totalHeight: number;
  truncated: boolean;
  matches: MdMatchPoint[];
}

const MD_DETECT_RE =
  /(?:^|\n)(?:#{1,4}\s+\S|>\s*\S|\s*(?:[-*+]|\d+\.)\s+\S|\s*(?:---+|___+|\*\*\*+)\s*(?:\n|$)|```)|(?:\*\*[^*\n]+\*\*|==[^=\n]+==|`[^`\n]+`|\[[^\]\n]+\]\([^)\n]+\))/;

export function looksLikeMarkdown(text: string): boolean {
  return Boolean(text && MD_DETECT_RE.test(text));
}

const INLINE_TOKEN_RE =
  /(\*\*[^*\n]+\*\*|__[^_\n]+__|==[^=\n]+==|`[^`\n]+`|\[[^\]\n]+\]\([^)\n]+\)|(?<!\*)\*[^*\n]+\*(?!\*))/g;

export function parseInlineMarkdown(raw: string): MdSpan[] {
  if (!raw) {
    return [];
  }
  const spans: MdSpan[] = [];
  let cursor = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  for (const match of raw.matchAll(INLINE_TOKEN_RE)) {
    const idx = match.index;
    const token = match[0];
    if (idx > cursor) {
      spans.push({ text: raw.slice(cursor, idx), style: "plain" });
    }
    if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      spans.push({ text: token.slice(2, -2), style: "bold" });
    } else if (token.startsWith("==") && token.endsWith("==")) {
      spans.push({ text: token.slice(2, -2), style: "mark" });
    } else if (token.startsWith("`") && token.endsWith("`")) {
      spans.push({ text: token.slice(1, -1), style: "code" });
    } else if (token.startsWith("[")) {
      const closeBracket = token.indexOf("](");
      const label = closeBracket > 1 ? token.slice(1, closeBracket) : token;
      spans.push({ text: label, style: "link" });
    } else if (token.startsWith("*") && token.endsWith("*")) {
      spans.push({ text: token.slice(1, -1), style: "italic" });
    } else {
      spans.push({ text: token, style: "plain" });
    }
    cursor = idx + token.length;
  }
  if (cursor < raw.length) {
    spans.push({ text: raw.slice(cursor), style: "plain" });
  }
  return spans;
}

export function splitSpansByKeyword(spans: readonly MdSpan[], rawKeyword: string): MdSpan[] {
  const keyword = rawKeyword.trim();
  if (!keyword) {
    return spans.map((s) => ({ ...s, match: false }));
  }
  const needle = keyword.toLowerCase();
  const out: MdSpan[] = [];
  for (const span of spans) {
    const lower = span.text.toLowerCase();
    let pos = 0;
    let found = lower.indexOf(needle, pos);
    if (found === -1) {
      out.push({ ...span, match: false });
      continue;
    }
    while (found !== -1) {
      if (found > pos) {
        out.push({ ...span, text: span.text.slice(pos, found), match: false });
      }
      out.push({
        ...span,
        text: span.text.slice(found, found + keyword.length),
        match: true,
      });
      pos = found + keyword.length;
      found = lower.indexOf(needle, pos);
    }
    if (pos < span.text.length) {
      out.push({ ...span, text: span.text.slice(pos), match: false });
    }
  }
  return out;
}

export function parseWhiteboardMarkdown(raw: string): MdBlock[] {
  const lines = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push({ kind: "code", lines: codeLines.length ? codeLines : [""] });
      continue;
    }
    if (!line.trim()) {
      if (blocks.length > 0 && blocks[blocks.length - 1].kind !== "blank") {
        blocks.push({ kind: "blank" });
      }
      i += 1;
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line.trim());
    if (heading) {
      const level = Math.min(4, Math.max(1, heading[1].length)) as 1 | 2 | 3 | 4;
      blocks.push({ kind: "heading", level, spans: parseInlineMarkdown(heading[2].trim()) });
      i += 1;
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line.trimStart());
    if (quote) {
      blocks.push({ kind: "quote", spans: parseInlineMarkdown(quote[1]) });
      i += 1;
      continue;
    }
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (ul) {
      blocks.push({ kind: "list", marker: "•", spans: parseInlineMarkdown(ul[1]) });
      i += 1;
      continue;
    }
    const ol = /^\s*(\d+\.)\s+(.*)$/.exec(line);
    if (ol) {
      blocks.push({ kind: "list", marker: ol[1], spans: parseInlineMarkdown(ol[2]) });
      i += 1;
      continue;
    }
    blocks.push({ kind: "paragraph", spans: parseInlineMarkdown(line) });
    i += 1;
  }
  while (blocks.length > 0 && blocks[blocks.length - 1].kind === "blank") {
    blocks.pop();
  }
  return blocks;
}

const PAD_X = 14;
const PAD_Y = 12;

export function layoutWhiteboardMarkdown(
  text: string,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    measure: (s: string, fontSize: number, bold: boolean) => number;
    keyword?: string;
    unbounded?: boolean;
  },
): MdLayoutResult {
  const blocks = parseWhiteboardMarkdown(text);
  const keyword = opts.keyword ?? "";
  const maxY = opts.unbounded ? Infinity : opts.y + opts.h - PAD_Y;
  const contentWidth = Math.max(40, opts.w - PAD_X * 2);
  const out: MdLayoutLine[] = [];
  const matches: MdMatchPoint[] = [];
  let cursorY = opts.y + PAD_Y;
  let truncated = false;

  const pushWrappedSpans = (
    rawSpans: readonly MdSpan[],
    cfg: {
      indentX: number;
      fontSize: number;
      lineHeight: number;
      bold?: boolean;
      italic?: boolean;
      muted?: boolean;
      mono?: boolean;
      prefix?: string;
    },
  ): boolean => {
    const spans = splitSpansByKeyword(rawSpans, keyword);
    const avail = Math.max(30, contentWidth - cfg.indentX);
    const baseX = opts.x + PAD_X + cfg.indentX;

    // Flatten into atomic visual chunks (characters/words) while keeping span style & match flag.
    let lineSegs: Array<{
      text: string;
      x: number;
      w: number;
      style: MdSpanStyle;
      match: boolean;
    }> = [];
    let lineW = 0;
    let firstLine = true;

    const flushLine = (): boolean => {
      if (cursorY + cfg.lineHeight > maxY) {
        truncated = true;
        return false;
      }
      for (const seg of lineSegs) {
        if (seg.match) {
          matches.push({ x: seg.x + seg.w / 2, y: cursorY + cfg.lineHeight / 2 });
        }
      }
      out.push({
        kind: "text",
        x: baseX,
        y: cursorY + cfg.fontSize,
        w: lineW,
        h: cfg.lineHeight,
        fontSize: cfg.fontSize,
        fontWeight: cfg.bold ? 700 : 400,
        italic: cfg.italic,
        muted: cfg.muted,
        mono: cfg.mono,
        prefix: firstLine ? cfg.prefix : undefined,
        segments: lineSegs,
      });
      cursorY += cfg.lineHeight;
      lineSegs = [];
      lineW = 0;
      firstLine = false;
      return true;
    };

    const appendUnit = (ch: string, style: MdSpanStyle, match: boolean): boolean => {
      const isBold = Boolean(cfg.bold || style === "bold");
      const padExtra = style === "code" || style === "mark" || style === "bold" ? 1 : 0;
      const cw = opts.measure(ch, cfg.fontSize, isBold);
      if (lineW > 0 && lineW + cw + padExtra > avail) {
        if (!flushLine()) {
          return false;
        }
      }
      const prev = lineSegs[lineSegs.length - 1];
      if (prev && prev.style === style && prev.match === match) {
        prev.text += ch;
        prev.w += cw;
      } else {
        const pillGap =
          lineSegs.length > 0 &&
          (style === "code" ||
            style === "mark" ||
            style === "bold" ||
            prev?.style === "code" ||
            prev?.style === "mark" ||
            prev?.style === "bold")
            ? 2
            : 0;
        lineW += pillGap;
        lineSegs.push({ text: ch, x: baseX + lineW, w: cw, style, match });
      }
      lineW += cw;
      return true;
    };

    if (spans.length === 0) {
      return flushLine();
    }
    for (const span of spans) {
      for (const ch of span.text) {
        if (!appendUnit(ch, span.style, Boolean(span.match))) {
          return false;
        }
      }
    }
    if (lineSegs.length > 0 || firstLine) {
      return flushLine();
    }
    return true;
  };

  for (const block of blocks) {
    if (cursorY > maxY) {
      truncated = true;
      break;
    }
    if (block.kind === "blank") {
      cursorY += 8;
      continue;
    }
    if (block.kind === "hr") {
      if (cursorY + 14 > maxY) {
        truncated = true;
        break;
      }
      out.push({
        kind: "hr",
        x: opts.x + PAD_X,
        y: cursorY + 7,
        w: contentWidth,
        h: 1,
      });
      cursorY += 15;
      continue;
    }
    if (block.kind === "heading") {
      if (out.length > 0) {
        cursorY += 6;
      }
      const fontSize = block.level === 1 ? 18 : block.level === 2 ? 16 : 14.5;
      const lineHeight = block.level === 1 ? 26 : block.level === 2 ? 23 : 21;
      if (!pushWrappedSpans(block.spans, { indentX: 0, fontSize, lineHeight, bold: true })) {
        break;
      }
      cursorY += 5;
      continue;
    }
    if (block.kind === "quote") {
      if (out.length > 0) {
        cursorY += 5;
      }
      const startY = cursorY;
      const ok = pushWrappedSpans(block.spans, {
        indentX: 12,
        fontSize: 13,
        lineHeight: 20,
        muted: true,
      });
      if (cursorY > startY) {
        out.push({
          kind: "quote-bar",
          x: opts.x + PAD_X + 2,
          y: startY + 2,
          w: 3,
          h: Math.max(12, cursorY - startY - 4),
        });
      }
      if (!ok) {
        break;
      }
      cursorY += 3;
      continue;
    }
    if (block.kind === "list") {
      const indentX = Math.max(14, block.marker.length * 8 + 6);
      if (
        !pushWrappedSpans(block.spans, {
          indentX,
          fontSize: 13.5,
          lineHeight: 21,
          prefix: block.marker,
        })
      ) {
        break;
      }
      cursorY += 3;
      continue;
    }
    if (block.kind === "code") {
      const startY = cursorY;
      let ok = true;
      cursorY += 4;
      for (const codeLine of block.lines) {
        ok = pushWrappedSpans([{ text: codeLine || " ", style: "plain" }], {
          indentX: 10,
          fontSize: 12.5,
          lineHeight: 18,
          mono: true,
        });
        if (!ok) {
          break;
        }
      }
      cursorY += 4;
      if (cursorY > startY) {
        out.unshift({
          kind: "code-bg",
          x: opts.x + PAD_X,
          y: startY,
          w: contentWidth,
          h: Math.min(maxY, cursorY) - startY,
        });
      }
      if (!ok) {
        break;
      }
      continue;
    }
    if (!pushWrappedSpans(block.spans, { indentX: 0, fontSize: 13.5, lineHeight: 21 })) {
      break;
    }
  }

  return {
    lines: out,
    totalHeight: Math.ceil(cursorY - opts.y + PAD_Y),
    truncated,
    matches,
  };
}

/** Split an imported Markdown document into one or more note payloads that fit
 *  within the whiteboard text limit while preserving clean title headers. */
export function prepareMarkdownImportNotes(
  filename: string,
  rawContent: string,
  maxChars = 18000,
): string[] {
  const normalized = String(rawContent ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!normalized) {
    return [];
  }
  const stem = filename.replace(/\.(?:md|markdown|txt)$/i, "").trim();
  const hasTopHeading = /^#\s+\S/.test(normalized);
  const fullText = hasTopHeading || !stem ? normalized : `# ${stem}\n\n${normalized}`;
  if (fullText.length <= maxChars) {
    return [fullText];
  }
  const chunks: string[] = [];
  const sections = fullText.split(/\n(?=---\s*\n|#{1,3}\s+)/);
  let buf = "";
  for (const section of sections) {
    if (buf && buf.length + section.length + 1 > maxChars) {
      chunks.push(buf.trim());
      buf = "";
    }
    if (section.length > maxChars) {
      if (buf) {
        chunks.push(buf.trim());
        buf = "";
      }
      for (let offset = 0; offset < section.length; offset += maxChars) {
        chunks.push(section.slice(offset, offset + maxChars).trim());
      }
    } else {
      buf = buf ? `${buf}\n${section}` : section;
    }
  }
  if (buf.trim()) {
    chunks.push(buf.trim());
  }
  return chunks.filter(Boolean);
}

const STRUCTURED_MD_RE =
  /(?:^|\n)(?:#{1,4}\s+\S|>\s*\S|\s*(?:[-*+]|\d+\.)\s+\S|\s*---+\s*(?:\n|$)|```)/;
const TAKEAWAY_RE =
  /[，,；;。]\s*((?:也就是|即|换句话说|相当于|核心是|本质是|关键是|总结[:：]?|结论[:：]?).+)$/;
const METRIC_RE =
  /(?<![=*`A-Za-z0-9])([±~]?\d+(?:\.\d+)?(?:\s?(?:毫米|厘米|米|微米|纳米|mm|cm|um|μm|nm|kg|g|ms|s|秒|分钟|小时|天|元|万|亿|%|FPS|fps|Hz|kHz|MHz|GHz|V|mV|A|mA|W|Ω|°C|℃|px|pt|KB|MB|GB|TB|倍|项|个|步|处|张|条|层|针|孔)))(?![=*`A-Za-z0-9])/g;
const QUOTED_KEY_RE = /(?<!\*\*)([“"「『][^”"」』\n]{1,18}[”"」』])(?!\*\*)/g;

function trimSentenceEnd(s: string): string {
  return s
    .trim()
    .replace(/[。；;，,]+$/, "")
    .trim();
}

function emphasizeKeyPhrases(raw: string): string {
  if (!raw || /(?:\*\*|==|`)/.test(raw)) {
    return raw;
  }
  let out = raw.replace(METRIC_RE, "==$1==");
  out = out.replace(QUOTED_KEY_RE, (match) => {
    if (match.includes("==")) {
      return match;
    }
    return `**${match}**`;
  });
  return out;
}

function splitLongClauses(text: string): string[] {
  const major = text
    .split(/(?:[；;。！？!?]+|\s{2,})/)
    .map((part) => trimSentenceEnd(part))
    .filter(Boolean);
  const out: string[] = [];
  for (const part of major) {
    if (part.length <= 26 || !/[，,]/.test(part)) {
      out.push(part);
      continue;
    }
    const sub = part
      .split(/[，,]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (sub.length <= 1) {
      out.push(part);
      continue;
    }
    // Merge very short lead fragments (<= 5 chars) into the next clause to avoid tiny orphan bullets.
    const merged: string[] = [];
    for (const seg of sub) {
      if (merged.length > 0 && merged[merged.length - 1].length <= 5) {
        merged[merged.length - 1] = `${merged[merged.length - 1]}，${seg}`;
      } else {
        merged.push(seg);
      }
    }
    if (merged.length > 1 && merged[merged.length - 1].length <= 5) {
      const tail = merged.pop()!;
      merged[merged.length - 1] = `${merged[merged.length - 1]}，${tail}`;
    }
    out.push(...merged);
  }
  return out;
}

function formatEnumClause(clause: string): string {
  const enumParts = clause
    .split("、")
    .map((p) => p.trim())
    .filter(Boolean);
  if (enumParts.length >= 3 && enumParts.every((p) => p.length <= 14)) {
    return enumParts.map(emphasizeKeyPhrases).join(" · ");
  }
  return emphasizeKeyPhrases(clause);
}

function formatSectionBlock(line: string, headingPrefix: "##" | "###"): string {
  const trimmed = line.trim();
  if (!trimmed) {
    return "";
  }
  let heading = "";
  let body = trimmed;

  // Pattern 1: "Label：Subhead——Body" (e.g. "前站：上板前的动作——建档扫码…")
  const colonDash = /^([^：:—–\-\n]{1,16})[：:]\s*([^—–\n]{2,24}?)\s*(?:——|—|--)\s*(.+)$/.exec(
    trimmed,
  );
  if (colonDash) {
    heading = `${colonDash[1].trim()} · ${colonDash[2].trim()}`;
    body = colonDash[3].trim();
  } else {
    // Pattern 2: "Title——Body" (e.g. "绿「XY 01 · 端面相机」——固定镜头加环灯…")
    const dash = /^([^—–\n]{2,36}?)\s*(?:——|—|--)\s*(.+)$/.exec(trimmed);
    if (dash) {
      heading = dash[1].trim();
      body = dash[2].trim();
    } else {
      // Pattern 3: "Label：Body" (short label before colon)
      const colon = /^([^：:\n]{1,18})[：:]\s*(.{6,})$/.exec(trimmed);
      if (colon) {
        heading = colon[1].trim();
        body = colon[2].trim();
      }
    }
  }

  let takeaway = "";
  const takeawayMatch = TAKEAWAY_RE.exec(body);
  if (takeawayMatch && takeawayMatch.index >= 4) {
    takeaway = trimSentenceEnd(takeawayMatch[1]);
    body = body.slice(0, takeawayMatch.index).trim();
  }

  const clauses = splitLongClauses(body);
  const lines: string[] = [];
  if (heading) {
    lines.push(`${headingPrefix} ${heading}`);
  }
  if (clauses.length >= 2 || (heading && clauses.length === 1)) {
    for (const clause of clauses) {
      lines.push(`- ${formatEnumClause(clause)}`);
    }
  } else if (clauses.length === 1) {
    lines.push(formatEnumClause(clauses[0]));
  }
  if (takeaway) {
    lines.push(`> ${emphasizeKeyPhrases(takeaway)}`);
  }
  return lines.join("\n");
}

/** Locally reorganize flat prose inside a whiteboard sticky note into structured
 *  Markdown (headings, bullets, dividers, metric/concept highlights, callout quotes).
 *  Zero network/LLM overhead; idempotent on already-structured Markdown. */
export function formatWhiteboardNoteText(raw: string): string {
  const normalized = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!normalized) {
    return "";
  }
  if (STRUCTURED_MD_RE.test(normalized)) {
    // Preserve user's existing Markdown structure; only tidy spacing and bullet markers.
    const cleaned = normalized
      .split("\n")
      .map((line) => line.replace(/^\s*[•·]\s+/, "- ").trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/([^\n])\n(#{1,4}\s+)/g, "$1\n\n$2")
      .replace(/([^\n])\n(---+)\n([^\n])/g, "$1\n\n$2\n\n$3");
    return cleaned.trim();
  }

  const nonEmptyLines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (nonEmptyLines.length === 1) {
    return formatSectionBlock(nonEmptyLines[0], "##");
  }

  const structuredLines = nonEmptyLines.filter((l) => /^[^：:—–\n]{1,36}(?:[：:]|——|—|--)/.test(l));
  if (structuredLines.length >= 2 && structuredLines.length === nonEmptyLines.length) {
    return nonEmptyLines.map((l) => formatSectionBlock(l, "###")).join("\n\n---\n\n");
  }

  // First line acts as title when short & distinct, followed by structured bullet body.
  const first = nonEmptyLines[0];
  const rest = nonEmptyLines.slice(1);
  if (first.length <= 28 && !/[。！？!?；;，,]/.test(first)) {
    const out: string[] = [`## ${first}`];
    for (const line of rest) {
      const clauses = splitLongClauses(line);
      for (const clause of clauses) {
        out.push(`- ${formatEnumClause(clause)}`);
      }
    }
    return out.join("\n");
  }

  return nonEmptyLines.map((l) => formatSectionBlock(l, "###")).join("\n\n");
}
