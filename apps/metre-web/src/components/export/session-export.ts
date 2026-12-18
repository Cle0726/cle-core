// Pure session export: turns a thread's projected turn-items into either
// clean Markdown or structured JSON, with redaction applied to every
// free-text leaf except token-usage accounting fields. No DOM, no I/O, no
// third-party dependencies -- callers (UI wiring, future PR) own saving
// the returned string to disk.
//
// Consumes `ThreadTurnItem` from `../../state/thread-store.js` (K8-3 PR-2),
// so this module only ever sees the same shapes already validated by the
// transport layer: `session_replaced` banners, `continuation_wake` hints,
// and opaque `event` items wrapping a `ThreadEventEnvelope`.

import type {
  ContinuationWakeHintItem,
  EventTurnItem,
  SessionReplacedBannerItem,
  ThreadTurnItem,
} from "../../state/thread-store.js";
import { deepRedactValue } from "./deep-redact.js";
import { redactSensitiveText } from "./redact.js";

export type ExportFormat = "markdown" | "json";

export interface SessionExportInput {
  readonly sessionTitle: string;
  readonly threadId: string;
  readonly items: readonly ThreadTurnItem[];
}

export interface SessionExportResult {
  readonly format: ExportFormat;
  readonly content: string;
}

function readPayloadString(payload: unknown, key: string): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

function readPayloadText(payload: unknown): string | null {
  return (
    readPayloadString(payload, "text") ??
    readPayloadString(payload, "content") ??
    readPayloadString(payload, "message")
  );
}

function markdownEscapeHeading(text: string): string {
  // Headings are rendered inside a fenced `## ` line -- strip newlines only,
  // never other characters, so the exported title stays legible.
  return text.replace(/\r\n?|\n/g, " ").trim();
}

function formatSessionReplacedMarkdown(item: SessionReplacedBannerItem): string {
  return `> **${markdownEscapeHeading(item.label)}** -- ${redactSensitiveText(item.text)}`;
}

function formatContinuationWakeMarkdown(item: ContinuationWakeHintItem): string {
  const jobSuffix = item.jobId ? `（job ${redactSensitiveText(item.jobId)}）` : "";
  return `> 已从后台继续执行${jobSuffix}`;
}

function formatEventMarkdown(item: EventTurnItem): string {
  const { payload } = item.envelope;
  const conversational = item.kind === "user_message" || item.kind === "assistant_message" || item.kind === "agent_item";
  const data = conversational && payload && typeof payload === "object"
    ? (payload as Record<string, unknown>).data
    : null;
  const defaultRole = item.kind === "user_message" ? "user" : item.kind === "assistant_message" ? "assistant" : "event";
  const nestedRole = readPayloadString(data, "role");
  const role = redactSensitiveText(
    readPayloadString(payload, "role") ?? readPayloadString(payload, "speaker") ??
    (nestedRole === "user" || nestedRole === "assistant" ? nestedRole : defaultRole),
  );
  // Only conversation events expose plain strings, deltas and nested data in the timeline.
  const text = conversational && typeof payload === "string"
    ? payload
    : readPayloadText(payload) ??
      (conversational ? readPayloadString(payload, "delta") : null) ??
      readPayloadText(data) ?? readPayloadString(data, "delta");
  if (text === null) {
    // Opaque/unknown event kind: no displayable text field. Keep the kind
    // visible so the export stays forward-compatible rather than silently
    // dropping unrecognized turns.
    return `**${role}** _(${redactSensitiveText(item.kind)})_`;
  }
  return `**${role}**：${redactSensitiveText(text)}`;
}

function turnItemToMarkdown(item: ThreadTurnItem): string {
  switch (item.type) {
    case "session_replaced":
      return formatSessionReplacedMarkdown(item);
    case "continuation_wake":
      return formatContinuationWakeMarkdown(item);
    default:
      return formatEventMarkdown(item);
  }
}

/** Renders a session as clean, brand-free Markdown. Pure: same input -> same output. */
export function exportSessionAsMarkdown(input: SessionExportInput): string {
  const title = markdownEscapeHeading(redactSensitiveText(input.sessionTitle));
  const lines = [`# ${title.length > 0 ? title : "会话记录"}`, ""];
  for (const item of input.items) {
    // Normalize the separator between turns, never line breaks inside their text.
    const turn = turnItemToMarkdown(item);
    let end = turn.length;
    while (end > 0 && (turn[end - 1] === "\r" || turn[end - 1] === "\n")) {
      end--;
    }
    lines.push(turn.slice(0, end));
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

/** Renders a session as structured, redacted JSON. Pure: same input -> same output. */
export function exportSessionAsJson(input: SessionExportInput): string {
  const redactedItems = input.items.map((item) => deepRedactValue(item));
  const payload = {
    sessionTitle: redactSensitiveText(input.sessionTitle),
    threadId: redactSensitiveText(input.threadId),
    items: redactedItems,
  };
  return JSON.stringify(payload, null, 2);
}

/** Dispatches to the Markdown or JSON renderer for the requested format. */
export function exportSession(input: SessionExportInput, format: ExportFormat): SessionExportResult {
  const content = format === "markdown" ? exportSessionAsMarkdown(input) : exportSessionAsJson(input);
  return { format, content };
}
