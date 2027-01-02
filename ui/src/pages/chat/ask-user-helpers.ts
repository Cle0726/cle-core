// K6-15 native ask-user card pure helpers. Migrated from super-pinkie
// `ui/injections/laolao-ask-user.js`. No DOM, no window globals, no timers.

export const ASK_MARKER = "[[PINKIE_ASK_V1]]";
export const ASK_CLOSED_STORE = "laolao:ask-user:closed:v1";
export const ASK_CLOSED_LIMIT = 200;
export const ASK_ANSWER_PREFIX = "【回答碧琪的提问】";
export const ASK_ANSWER_PREFIX_METRE = "【回答提问】";
export const ASK_STICKER = "laolao-pinkie-status-asking.png";

export type AskUserOption = {
  label: string;
  description?: string;
};

export type AskUserRecord = {
  id?: string;
  question: string;
  options: AskUserOption[];
  header?: string;
  multiSelect?: boolean;
};

/** Parse a stored ask_user tool result back into a question card record. */
export function parseAskRecord(text: unknown): AskUserRecord | null {
  const value = String(text || "");
  const start = value.indexOf(ASK_MARKER);
  if (start < 0) {
    return null;
  }
  try {
    const record = JSON.parse(value.slice(start + ASK_MARKER.length).split("\n")[0]) as unknown;
    if (
      record &&
      typeof record === "object" &&
      typeof (record as { question?: unknown }).question === "string" &&
      Array.isArray((record as { options?: unknown }).options) &&
      (record as { options: unknown[] }).options.length >= 2
    ) {
      return record as AskUserRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export function resultTextOf(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  const content = (result as { content?: unknown } | null)?.content ?? result;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
  }
  if (
    content &&
    typeof content === "object" &&
    typeof (content as { text?: unknown }).text === "string"
  ) {
    return (content as { text: string }).text;
  }
  return "";
}

export function parseAskResult(result: unknown): AskUserRecord | null {
  return parseAskRecord(resultTextOf(result));
}

export function answerPrefix(metre: boolean): string {
  return metre ? ASK_ANSWER_PREFIX_METRE : ASK_ANSWER_PREFIX;
}

/** Extract a session key from a route `?session=` value (legacy contract). */
export function sessionFromLocation(href: string): string {
  try {
    return new URL(href).searchParams.get("session") || "";
  } catch {
    return "";
  }
}

export function readClosedIds(raw: string | null): string[] {
  try {
    const value = JSON.parse(raw || "[]") as unknown;
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Mark a card closed, deduplicated and bounded to the last ASK_CLOSED_LIMIT. */
export function withClosedId(raw: string | null, id: string): string {
  if (!id) {
    return raw ?? "[]";
  }
  return JSON.stringify(
    [...readClosedIds(raw).filter((value) => value !== id), id].slice(-ASK_CLOSED_LIMIT),
  );
}

export function isClosed(raw: string | null, id: string): boolean {
  return Boolean(id) && readClosedIds(raw).includes(id);
}

/** Format the answer message sent through the composer. No side effects. */
export function formatAskAnswer(
  record: AskUserRecord,
  labels: readonly string[],
  other: string,
  metre: boolean,
): string {
  const lines = [`${answerPrefix(metre)}${record.question}`];
  if (labels.length) {
    lines.push(`我的选择：${labels.join("、")}`);
  }
  const trimmed = other.trim();
  if (trimmed) {
    lines.push(`${labels.length ? "补充" : "我的想法"}：${trimmed}`);
  }
  return lines.join("\n");
}

export type ParsedAskAnswer = {
  metre: boolean;
  question: string;
  choices: string[];
  note: string;
};

const CHOICE_LINE_RE = /^我的选择[：:]\s*(.*)$/;
const NOTE_LINE_RE = /^(?:补充|我的想法)[：:]\s*(.*)$/;

/** Parse a stored ask_user reply message so the chat bubble can hide the verbose
 *  repeated question while keeping the full structured text in history for the model. */
export function parseAskAnswer(raw: unknown): ParsedAskAnswer | null {
  const text = String(raw ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text) {
    return null;
  }
  let metre = false;
  let rest = "";
  if (text.startsWith(ASK_ANSWER_PREFIX)) {
    rest = text.slice(ASK_ANSWER_PREFIX.length);
  } else if (text.startsWith(ASK_ANSWER_PREFIX_METRE)) {
    metre = true;
    rest = text.slice(ASK_ANSWER_PREFIX_METRE.length);
  } else {
    return null;
  }

  const lines = rest.split("\n");
  const questionLines: string[] = [];
  let choices: string[] = [];
  const noteLines: string[] = [];
  let inNote = false;
  let sawAnswerLine = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (inNote) {
      noteLines.push(line);
      continue;
    }
    const choiceMatch = i > 0 ? CHOICE_LINE_RE.exec(line.trim()) : null;
    if (choiceMatch && !sawAnswerLine) {
      sawAnswerLine = true;
      choices = choiceMatch[1]
        .split("、")
        .map((item) => item.trim())
        .filter(Boolean);
      continue;
    }
    const noteMatch = i > 0 ? NOTE_LINE_RE.exec(line.trim()) : null;
    if (noteMatch) {
      sawAnswerLine = true;
      inNote = true;
      if (noteMatch[1]) {
        noteLines.push(noteMatch[1]);
      }
      continue;
    }
    if (!sawAnswerLine) {
      questionLines.push(line);
    } else {
      noteLines.push(line);
    }
  }

  const note = noteLines.join("\n").trim();
  if (!choices.length && !note) {
    return null;
  }
  return {
    metre,
    question: questionLines.join("\n").trim(),
    choices,
    note,
  };
}

/** Clean user-facing reply text for clipboard copy (omits Pinkie's repeated prompt). */
export function askAnswerPlainCopyText(parsed: ParsedAskAnswer): string {
  const parts: string[] = [];
  if (parsed.choices.length) {
    parts.push(parsed.choices.join("、"));
  }
  if (parsed.note) {
    parts.push(parsed.note);
  }
  return parts.join("\n");
}

/**
 * Find the newest unanswered ask_user tool result in a chat.history listing.
 * Walks backwards: a real user message with visible text settles the question.
 */
export function findRestoreRecord(
  messages: readonly {
    role?: unknown;
    content?: unknown;
    text?: unknown;
    toolName?: unknown;
    toolCallId?: unknown;
  }[],
  isVisibleUserText: (text: string) => boolean,
): AskUserRecord | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] ?? {};
    if (message.role === "user") {
      const content = message.content;
      const text =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
            : "";
      if (isVisibleUserText(text)) {
        return null;
      }
      continue;
    }
    if (/^toolresult$/i.test(String(message.role || "")) && message.toolName === "ask_user") {
      const record = parseAskRecord(resultTextOf(message));
      if (record) {
        return { ...record, id: record.id || String(message.toolCallId || "") };
      }
      return null;
    }
  }
  return null;
}

/** Position math for the card above/below the composer anchor. Pure. */
export type AskViewport = {
  offsetLeft: number;
  offsetTop: number;
  width: number;
  height: number;
};

export type AskAnchorRect = {
  left: number;
  top: number;
  width: number;
  bottom: number;
};

export type AskPosition = {
  x: number;
  y: number;
  width: number;
  maxHeight: number;
  side: "up" | "down";
  visible: boolean;
};

export function positionAskCard(
  anchor: AskAnchorRect,
  view: AskViewport,
  desiredHeight: number,
): AskPosition {
  const margin = 12;
  const gap = 10;
  const width = Math.max(0, Math.min(anchor.width || 560, 720, view.width - margin * 2));
  const x = Math.max(
    view.offsetLeft + margin,
    Math.min(anchor.left, view.offsetLeft + view.width - width - margin),
  );
  const above = Math.max(0, anchor.top - view.offsetTop - gap - margin);
  const below = Math.max(0, view.offsetTop + view.height - anchor.bottom - gap - margin);
  const desired = Math.min(desiredHeight, view.height - margin * 2);
  const down = desired > above && below > above;
  const available = Math.max(0, down ? below : above);
  const height = Math.min(desiredHeight, available);
  const rawY = down ? anchor.bottom + gap : anchor.top - gap - height;
  const y = Math.max(
    view.offsetTop + margin,
    Math.min(rawY, view.offsetTop + view.height - height - margin),
  );
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    maxHeight: Math.floor(available),
    side: down ? "down" : "up",
    visible: width > 0 && available > 0,
  };
}
