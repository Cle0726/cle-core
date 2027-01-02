// Control UI chat module: chronological per-turn timeline projection (碧琪 chat timeline).
// Every visible user turn becomes the user row, one process card holding the
// narration and tool rows in source order, then the final reply bubble.
import type { ToolCard } from "../../lib/chat/chat-types.ts";

export const MAX_TIMELINE_ROWS = 80;

export type TimelineToolParser = (message: unknown, key: string) => ToolCard[];

export type LooseRecord = { [key: string]: unknown };

export type TimelineEntry = {
  message: unknown;
  key: string;
  duplicateCount?: number;
  [key: string]: unknown;
};

export type TimelineItem = {
  kind: string;
  key: string;
  role?: string;
  messages?: TimelineEntry[];
  timestamp?: unknown;
  [key: string]: unknown;
};

export type TimelineThinkingSegment = { text: string; ms: number; anchor: number };

export type LearningInlineReference = {
  v: 1;
  id: string;
  kind: string;
  sessionKey: string;
  title: string;
  revision: number;
};

export type TimelineProcessCard = TimelineItem & {
  kind: "group";
  isProcessCard: true;
  processRunId: string;
  processPriorKey: string;
  processSuperseded: boolean;
  processUnfinished: boolean;
  /** Starts open: its job is still going, or it stopped without an answer. */
  processOpen?: boolean;
  /** Part of the job the user's latest message started or carried on. */
  processJob?: boolean;
  processLive: boolean;
  processCurrent: boolean;
  processThinking: string;
  processThinkingSegments: TimelineThinkingSegment[];
  processToolAnchors: Record<string, number>;
  processHistoryVersion: number;
  processLegacyKey: string;
  processLiveRows: TimelineItem[];
  processState: string;
  processRowCount: number;
  processRows: TimelineItem[];
  processSteps: number;
  processTitle: string;
  processMeta: string;
};

export type SplitRow = { role: "assistant" | "tool"; message: LooseRecord; key: string };

export function asLoose(value: unknown): LooseRecord {
  return value && typeof value === "object" ? (value as LooseRecord) : {};
}

export function lowerRole(value: unknown): string {
  return String(value || "").toLowerCase();
}

function openclawMeta(message: LooseRecord): LooseRecord {
  return asLoose(message["__openclaw"]);
}

const ZERO_WIDTH_RE = /[​-‍⁠⁣﻿]/gu;

export function userText(value: unknown): string {
  const message = asLoose(value);
  if (typeof message.content === "string") {
    return message.content;
  }
  if (typeof message.text === "string") {
    return message.text;
  }
  if (!Array.isArray(message.content)) {
    return "";
  }
  return message.content
    .map(asLoose)
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text as string)
    .join("");
}

function hasVisibleUserPayload(message: LooseRecord): boolean {
  if (typeof message.MediaPath === "string" && message.MediaPath.trim()) {
    return true;
  }
  if (
    Array.isArray(message.MediaPaths) &&
    message.MediaPaths.some((item) => typeof item === "string" && item.trim())
  ) {
    return true;
  }
  if (!Array.isArray(message.content)) {
    return false;
  }
  return message.content.some((part) => {
    if (!part || typeof part !== "object") {
      return false;
    }
    return !["text", "input_text", "output_text", "thinking", "reasoning"].includes(
      String((part as LooseRecord).type),
    );
  });
}

/** Runtime notices (a background job reporting back, a Metre child report) wake
 * a session after its answer is written. They are never the user's words, but
 * the reply they wake is a new short turn of its own. */
export function isRuntimeNoticeMessage(value: unknown): boolean {
  const message = asLoose(value);
  if (lowerRole(message.role) !== "user") {
    return false;
  }
  const visible = userText(message).replace(ZERO_WIDTH_RE, "").trim();
  if (
    /^(?:A background task completed\.|<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>|\[pinkie-watchdog\]\s*\[pinkie-session-wake\])/u.test(
      visible,
    )
  ) {
    return true;
  }
  const provenance = asLoose(message.provenance);
  return Boolean(
    provenance.kind === "inter_session" && provenance.isUser !== true && provenance.sourceTool,
  );
}

const LEADING_ENVELOPE_TIMESTAMP_RE =
  /^(?:\[(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+)?\d{4}-\d{2}-\d{2}[^\]\n]*\]\s*)+/u;

const INTERNAL_USER_MESSAGE_RE =
  /^(?:\[pinkie-(?:watchdog|tier-control|tier|integrity|marathon|session-wake|session-message)\]|(?:\[System\]\s*)?Your previous turn was interrupted by a gateway restart|Continue the OpenClaw runtime event\.?$|【接着做】刚才电脑或碧琪重启了|【自动续接保护】|【压缩续工恢复】|【全局交付真实性门禁】|【档位控制器】|【计划续跑】|Pre-compaction memory flush\b|Before accepting the previous final answer, apply this revision request|Read HEARTBEAT\.md if it exists)/iu;

/** Control rows (pending sends, watchdog / tier control, auto-resume / compaction
 * recovery prompts, empty payloads) never render as a user bubble. */
export function isInternalUserMessage(value: unknown): boolean {
  const message = asLoose(value);
  const visible = userText(message).replace(ZERO_WIDTH_RE, "").trim();
  if (openclawMeta(message).kind === "pending-send") {
    return true;
  }
  const normalized = visible.replace(LEADING_ENVELOPE_TIMESTAMP_RE, "").trimStart();
  if (INTERNAL_USER_MESSAGE_RE.test(normalized)) {
    return true;
  }
  return !visible && !hasVisibleUserPayload(message);
}

export function isInternalUserRow(value: unknown): boolean {
  return lowerRole(asLoose(value).role) === "user" && isInternalUserMessage(value);
}

export function pinkieHistoryMessageKey(value: unknown): string {
  if (!value) {
    return "";
  }
  const message = asLoose(value);
  const meta = openclawMeta(message);
  if (meta.id) {
    return `id:${String(meta.id)}`;
  }
  if (Number.isSafeInteger(meta.seq)) {
    return `seq:${String(meta.seq)}`;
  }
  if (message.messageId) {
    return `message:${String(message.messageId)}`;
  }
  return `${String(message.role || "")}:${String(message.timestamp ?? message.ts ?? "")}:${userText(message)}`;
}

export function pinkieHistoryMessageWeight(value: unknown): number {
  const message = asLoose(value);
  if (typeof message.content === "string") {
    return message.content.length;
  }
  if (Array.isArray(message.content)) {
    return message.content.reduce((total: number, raw: unknown) => {
      const part = asLoose(raw);
      return (
        total +
        (typeof part.text === "string" ? part.text.length : 0) +
        (typeof part.thinking === "string" ? part.thinking.length : 0) +
        (typeof part.reasoning === "string" ? part.reasoning.length : 0)
      );
    }, 0);
  }
  return typeof message.text === "string" ? message.text.length : 0;
}

export function partType(part: LooseRecord): string {
  return String(part.type || "")
    .toLowerCase()
    .replace(/[\s_-]/gu, "");
}

export function partCallId(part: LooseRecord, message: LooseRecord = {}): string {
  return String(
    part.callId ||
      part.toolCallId ||
      part.tool_call_id ||
      part.id ||
      message.toolCallId ||
      message.tool_call_id ||
      message.toolUseId ||
      message.tool_use_id ||
      "",
  );
}

export function isToolCallPart(part: LooseRecord): boolean {
  const type = partType(part);
  return (
    type === "toolcall" ||
    type === "tooluse" ||
    (typeof part.name === "string" &&
      (part.arguments != null || part.args != null || part.input != null))
  );
}

export function isToolResultPart(part: LooseRecord): boolean {
  return partType(part) === "toolresult";
}

export function textParts(value: unknown): LooseRecord[] {
  const message = asLoose(value);
  if (typeof message.content === "string") {
    return [{ type: "text", text: message.content }];
  }
  if (typeof message.text === "string" && !Array.isArray(message.content)) {
    return [{ type: "text", text: message.text }];
  }
  return Array.isArray(message.content) ? message.content.map(asLoose) : [];
}

function isTextType(type: string): boolean {
  return type === "text" || type === "inputtext" || type === "outputtext";
}

export function isToolPreamble(value: unknown): boolean {
  return /^tool[_-]?(?:use|calls?)$/iu.test(String(asLoose(value).stopReason || ""));
}

function cleanAssistantMessage(message: LooseRecord, content: LooseRecord[]): LooseRecord {
  // The native renderer treats any top-level toolName/toolCallId alias as a
  // standalone tool-result message (generic "Tool output" summary), so tool
  // identity stays only in the synthetic content parts.
  const copy: LooseRecord = { ...message, role: "assistant", content };
  for (const alias of [
    "toolName",
    "tool_name",
    "toolCallId",
    "tool_call_id",
    "toolUseId",
    "tool_use_id",
  ]) {
    delete copy[alias];
  }
  return copy;
}

function isErrorFlag(value: unknown): LooseRecord {
  return typeof value === "boolean" ? { isError: value } : {};
}

/** Split a mixed assistant/tool message into visible prose rows and one
 * independently expandable row per tool call. getToolCalls is the native tool
 * card parser, so labels and details keep the native normalization. */
export function pinkieSplitTimelineMessage(
  entry: { message?: unknown; key?: unknown },
  getToolCalls: TimelineToolParser = () => [],
): SplitRow[] {
  const message = asLoose(entry.message);
  const key = String(entry.key || "timeline-message");
  const role = lowerRole(message.role);
  let calls: ToolCard[] = [];
  try {
    calls = getToolCalls(message, key) || [];
  } catch {}
  const content = textParts(message);
  const isMixedToolMessage =
    role === "assistant" &&
    (calls.length > 0 || content.some((part) => isToolCallPart(part) || isToolResultPart(part)));
  if (!isMixedToolMessage) {
    const hasVisibleContent = content.some((part) => {
      const type = partType(part);
      if (isTextType(type)) {
        return typeof part.text === "string" && Boolean(part.text.trim());
      }
      return Boolean(part.type && type !== "thinking" && type !== "reasoning");
    });
    // Thinking-only and empty assistant records have no bubble; keeping them
    // leaves a blank bubble (and its action row) after a history refresh.
    if (role === "assistant" && !hasVisibleContent && !calls.length) {
      return [];
    }
    // Standalone history tool results render like every other tool row.
    const name = message.toolName || message.tool_name;
    if (role !== "assistant" && role !== "user" && name) {
      const callId = partCallId({}, message);
      const output = content
        .filter((part) => typeof part.text === "string")
        .map((part) => part.text as string)
        .join("\n");
      return [
        {
          role: "tool",
          message: cleanAssistantMessage(message, [
            { type: "tool_call", name: String(name), ...(callId ? { callId } : {}) },
            {
              type: "tool_result",
              name: String(name),
              text: output,
              ...(callId ? { callId } : {}),
              ...isErrorFlag(message.isError),
            },
          ]),
          key,
        },
      ];
    }
    return [{ role: role === "assistant" ? "assistant" : "tool", message, key }];
  }

  const rows: SplitRow[] = [];
  const consumedResults = new Set<number>();
  const usedCalls = new Set<number>();
  let callCursor = 0;
  const nextCall = (id: string, part: LooseRecord): ToolCard | null => {
    const wanted = id || partCallId(part, message);
    if (wanted) {
      const found = calls.findIndex(
        (call, index) => !usedCalls.has(index) && String(call.callId || "") === wanted,
      );
      if (found >= 0) {
        usedCalls.add(found);
        return calls[found];
      }
    }
    while (callCursor < calls.length && usedCalls.has(callCursor)) {
      callCursor += 1;
    }
    if (callCursor < calls.length) {
      const index = callCursor++;
      usedCalls.add(index);
      return calls[index];
    }
    return null;
  };

  for (let index = 0; index < content.length; index += 1) {
    const part = content[index];
    const type = partType(part);
    if (isTextType(type) && typeof part.text === "string" && part.text.trim()) {
      rows.push({
        role: "assistant",
        message: cleanAssistantMessage(message, [part]),
        key: `${key}:timeline:text:${index}`,
      });
      continue;
    }
    if (isToolCallPart(part)) {
      const id = partCallId(part, message);
      const call: Partial<ToolCard> = nextCall(id, part) || {};
      const callId = String(call.callId || id || "");
      const name = String(
        call.name || part.name || message.toolName || message.tool_name || "tool",
      );
      const relatedResults: LooseRecord[] = [];
      for (let resultIndex = index + 1; resultIndex < content.length; resultIndex += 1) {
        const candidate = content[resultIndex];
        if (!isToolResultPart(candidate)) {
          continue;
        }
        const resultId = partCallId(candidate, message);
        if (callId && resultId && callId !== resultId) {
          continue;
        }
        if (callId) {
          relatedResults.splice(0, relatedResults.length, candidate);
        } else {
          relatedResults.push(candidate);
        }
        consumedResults.add(resultIndex);
      }
      const details: LooseRecord[] = [
        {
          type: "tool_call",
          name,
          arguments: call.args ?? part.arguments ?? part.args ?? part.input,
          ...(callId ? { callId } : {}),
        },
        ...relatedResults,
      ];
      if (!relatedResults.length && call.outputText !== undefined) {
        details.push({
          type: "tool_result",
          name,
          text: call.outputText,
          ...(callId ? { callId } : {}),
          ...isErrorFlag(call.isError),
        });
      }
      rows.push({
        role: "tool",
        message: cleanAssistantMessage(message, details),
        key: `${key}:timeline:tool:${index}`,
      });
      continue;
    }
    if (isToolResultPart(part)) {
      if (consumedResults.has(index)) {
        continue;
      }
      const resultCall = calls.find(
        (call) => call.callId && String(call.callId) === partCallId(part, message),
      );
      if (resultCall) {
        usedCalls.add(calls.indexOf(resultCall));
      }
      rows.push({
        role: "tool",
        message: cleanAssistantMessage(message, [part]),
        key: `${key}:timeline:result:${index}`,
      });
      continue;
    }
    if (part.type && part.type !== "thinking" && part.type !== "reasoning") {
      rows.push({
        role: "assistant",
        message: cleanAssistantMessage(message, [part]),
        key: `${key}:timeline:content:${index}`,
      });
    }
  }

  // Some adapters expose parsed calls only at the message level.
  calls.forEach((call, index) => {
    if (usedCalls.has(index)) {
      return;
    }
    const callId = String(call.callId || "");
    const details: LooseRecord[] = [
      {
        type: "tool_call",
        name: String(call.name || message.toolName || message.tool_name || "tool"),
        arguments: call.args,
        ...(callId ? { callId } : {}),
      },
    ];
    if (call.outputText !== undefined) {
      details.push({
        type: "tool_result",
        name: call.name,
        text: call.outputText,
        ...(callId ? { callId } : {}),
        ...isErrorFlag(call.isError),
      });
    }
    rows.push({
      role: "tool",
      message: cleanAssistantMessage(message, details),
      key: `${key}:timeline:tool:fallback:${index}`,
    });
  });

  return rows;
}

const dense = (value: string) => value.replace(/\s+/gu, "");

/** What is left of live text once the narration this turn has already saved is
 * taken out. The live copy can hold one sentence, every sentence so far, or the
 * part of the newest one that has arrived, so any run of saved sentences may be
 * the match. Line breaks are ignored: the two copies join sentences differently. */
export function withoutSavedNarration(text: string, saved: readonly string[]): string {
  const live = dense(text);
  const lines = saved.map(dense).filter(Boolean);
  if (!live || !lines.length) {
    return text;
  }
  for (let first = 0; first < lines.length; first += 1) {
    let run = "";
    for (let last = first; last < lines.length; last += 1) {
      run += lines[last];
      const newest = last === lines.length - 1;
      if (run === live || run.startsWith(live)) {
        return "";
      }
      if (!live.startsWith(run)) {
        break;
      }
      if (newest) {
        // New words follow: skip exactly the saved characters, spaces aside.
        let left = run.length;
        let cut = 0;
        while (left > 0) {
          left -= /\s/u.test(text[cut] ?? "") ? 0 : 1;
          cut += 1;
        }
        return text.slice(cut).trimStart();
      }
    }
  }
  return text;
}
