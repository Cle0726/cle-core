// Helpers for formatting composer reply previews and parsing user-bubble
// quoted replies so long quoted Pinkie responses stay compact and collapsible
// while preserving the full underlying markdown in history for the model.

export type ParsedUserQuotedReply = {
  sender: string;
  quoteMarkdown: string;
  previewText: string;
  expandable: boolean;
  body: string;
};

const BOLD_SENDER_COLON_INSIDE_RE = /^\*\*([^*]+?)[：:]\*\*(?:\s+(.*))?$/;
const BOLD_SENDER_COLON_OUTSIDE_RE = /^\*\*([^*]+?)\*\*[：:](?:\s+(.*))?$/;

function unescapeMarkdownInline(value: string): string {
  return value.replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, "$1").trim();
}

/** Collapse markdown formatting and newlines into a clean single-line preview. */
export function formatReplyPreviewText(raw: unknown, maxChars = 120): string {
  const text = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) {
    return "";
  }
  if (maxChars > 0 && text.length > maxChars) {
    return `${text.slice(0, maxChars).trimEnd()}…`;
  }
  return text;
}

/** Parse a leading quoted reply (`> **Sender:**\n> ...` or a long leading
 *  blockquote followed by the user's own text) so the user bubble can render a
 *  compact collapsible quote card above the user's reply. */
export function parseUserQuotedReply(raw: unknown): ParsedUserQuotedReply | null {
  const text = String(raw ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text.startsWith(">")) {
    return null;
  }

  const lines = text.split("\n");
  let quoteEnd = 0;
  while (quoteEnd < lines.length && /^[ \t]*>/.test(lines[quoteEnd])) {
    quoteEnd += 1;
  }
  if (quoteEnd === 0 || quoteEnd >= lines.length) {
    return null;
  }

  // Require at least one non-empty body line after the leading blockquote.
  const body = lines.slice(quoteEnd).join("\n").trim();
  if (!body) {
    return null;
  }

  const rawQuoteLines = lines.slice(0, quoteEnd).map((line) => line.replace(/^[ \t]*>[ \t]?/, ""));

  let sender = "";
  let quoteLines = rawQuoteLines;
  const firstLine = (rawQuoteLines[0] ?? "").trim();
  const senderMatch =
    BOLD_SENDER_COLON_INSIDE_RE.exec(firstLine) ?? BOLD_SENDER_COLON_OUTSIDE_RE.exec(firstLine);
  if (senderMatch) {
    sender = unescapeMarkdownInline(senderMatch[1] ?? "");
    const inlineRest = (senderMatch[2] ?? "").trim();
    const tail = rawQuoteLines.slice(1);
    quoteLines = inlineRest ? [inlineRest, ...tail] : tail;
  }

  const quoteMarkdown = quoteLines.join("\n").trim();
  if (!quoteMarkdown) {
    return null;
  }

  // Keep short intentional markdown blockquotes untouched when there is no
  // reply sender header, but always collapse explicit reply quotes or long
  // multi-line leading quotes.
  if (!sender && quoteLines.length < 2 && quoteMarkdown.length < 80) {
    return null;
  }

  const previewText = formatReplyPreviewText(quoteMarkdown, 180) || quoteMarkdown;
  const expandable = quoteMarkdown.includes("\n") || previewText.length > 72;

  return {
    sender,
    quoteMarkdown,
    previewText,
    expandable,
    body,
  };
}
