// Strongly typed client & defensive parser for the gateway `chat.history` RPC.
//
// K8-3 W1: loads persisted session transcripts from disk so opening an old
// session (or returning after a gateway restart, when the in-memory 128-event
// `thread.events.replay` window is empty) displays prior user and assistant
// conversation turns. Zero `any`, zero DOM access, zero third-party brand names.

import type { ThreadRpc } from "./thread-stream-client.js";

export type ChatHistoryRole = "user" | "assistant" | "tool" | "system";

export interface ChatHistoryMessage {
  readonly messageId: string | null;
  readonly idempotencyKey: string | null;
  readonly runId: string | null;
  readonly role: ChatHistoryRole;
  readonly text: string;
  readonly timestamp: number | null;
  readonly raw: Readonly<Record<string, unknown>>;
}

export interface ChatHistoryOptions {
  readonly limit?: number;
  readonly offset?: number;
  readonly maxChars?: number;
}

export interface ChatHistoryResult {
  readonly sessionKey: string;
  readonly sessionId: string | null;
  readonly messages: readonly ChatHistoryMessage[];
  readonly offset: number | null;
  readonly nextOffset: number | null;
  readonly hasMore: boolean;
  readonly totalMessages: number | null;
}

const DEFAULT_CHAT_HISTORY_LIMIT = 200;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readFiniteIntegerOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Parses a transcript timestamp in milliseconds, Unix seconds, or ISO-8601
 * string form into epoch milliseconds. Returns `null` when absent or invalid.
 */
export function parseHistoryTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const numeric = Number(trimmed);
    if (!Number.isNaN(numeric)) {
      // Date.parse can interpret "0" and "-1" as calendar dates.
      return parseHistoryTimestamp(numeric);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeRole(value: unknown): ChatHistoryRole | null {
  if (typeof value !== "string") {
    return null;
  }
  switch (value.trim().toLowerCase()) {
    case "user":
      return "user";
    case "assistant":
      return "assistant";
    case "tool":
    case "toolresult":
    case "tool_result":
      return "tool";
    case "system":
      return "system";
    default:
      return null;
  }
}

/**
 * Extracts displayable plain text from a `chat.history` transcript message.
 * Supports string `content`, content-block arrays (`{ type: "text", text }`),
 * and fallback top-level `text`/`message` strings. Never throws.
 */
export function extractChatHistoryMessageText(entry: Record<string, unknown>): string {
  let content = typeof entry.content === "string" ? entry.content : "";
  if (Array.isArray(entry.content)) {
    const parts: string[] = [];
    for (const block of entry.content) {
      if (!isPlainRecord(block)) {
        continue;
      }
      const blockType = typeof block.type === "string" ? block.type.trim().toLowerCase() : "";
      if (blockType === "" || blockType === "text" || blockType === "output_text" || blockType === "input_text") {
        if (typeof block.text === "string" && block.text.length > 0) {
          parts.push(block.text);
        }
      }
    }
    content = parts.join("\n");
  }
  // Keep original spacing, including whitespace-only chunks used by compare.
  const text = typeof entry.text === "string" ? entry.text : "";
  const message = typeof entry.message === "string" ? entry.message : "";
  return [content, text, message].find((value) => value.trim().length > 0) ?? (content || text || message);
}

function parseChatHistoryMessage(raw: unknown): ChatHistoryMessage | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const role = normalizeRole(raw.role);
  if (!role) {
    return null;
  }
  const text = extractChatHistoryMessageText(raw);
  if (text.trim().length === 0) {
    return null;
  }
  const messageId = readNonEmptyString(raw, "messageId") ?? readNonEmptyString(raw, "id");
  const idempotencyKey = readNonEmptyString(raw, "idempotencyKey");
  const runId = readNonEmptyString(raw, "runId");
  const timestamp =
    parseHistoryTimestamp(raw.timestamp) ??
    parseHistoryTimestamp(raw.at) ??
    parseHistoryTimestamp(raw.createdAt) ??
    parseHistoryTimestamp(raw.ts);

  return {
    messageId,
    idempotencyKey,
    runId,
    role,
    text,
    timestamp,
    raw,
  };
}

/**
 * Parses a gateway `chat.history` response payload defensively. Returns `null`
 * only when the payload is not an object or lacks a `messages` array.
 */
export function parseChatHistoryResult(
  raw: unknown,
  fallbackSessionKey = "",
): ChatHistoryResult | null {
  if (!isPlainRecord(raw) || !Array.isArray(raw.messages)) {
    return null;
  }
  const sessionKey = readNonEmptyString(raw, "sessionKey") ?? fallbackSessionKey;
  if (!sessionKey) {
    return null;
  }
  const messages: ChatHistoryMessage[] = [];
  for (const item of raw.messages) {
    const parsed = parseChatHistoryMessage(item);
    if (parsed) {
      messages.push(parsed);
    }
  }
  return {
    sessionKey,
    sessionId: readNonEmptyString(raw, "sessionId"),
    messages,
    offset: readFiniteIntegerOrNull(raw.offset),
    nextOffset: readFiniteIntegerOrNull(raw.nextOffset),
    hasMore: raw.hasMore === true,
    totalMessages: readFiniteIntegerOrNull(raw.totalMessages),
  };
}

/**
 * Calls the gateway `chat.history` RPC for `sessionKey` and returns the
 * normalized transcript messages. Throws if the RPC fails or returns an
 * unparsable payload.
 */
export async function fetchChatHistory(
  rpc: ThreadRpc,
  sessionKey: string,
  options: ChatHistoryOptions = {},
): Promise<ChatHistoryResult> {
  const key = sessionKey.trim();
  if (!key) {
    throw new Error("chat.history 需要非空 sessionKey");
  }
  const params: Record<string, unknown> = {
    sessionKey: key,
    limit: options.limit ?? DEFAULT_CHAT_HISTORY_LIMIT,
    ...(options.offset !== undefined ? { offset: options.offset } : {}),
    ...(options.maxChars !== undefined ? { maxChars: options.maxChars } : {}),
  };
  const raw = await rpc.request("chat.history", params);
  const parsed = parseChatHistoryResult(raw, key);
  if (!parsed) {
    throw new Error("chat.history 返回了无法解析的历史消息结果");
  }
  if (parsed.sessionKey !== key) {
    throw new Error("chat.history 返回的会话与请求不一致");
  }
  return parsed;
}

/**
 * Per-thread `chat.history` loader with race-free sequence guarding.
 * Safe fallback: swallows transport errors when a gateway or test double
 * does not expose `chat.history`, keeping the last loaded history intact.
 */
export class ChatHistoryLoader {
  private readonly seqByThread = new Map<string, number>();

  constructor(private readonly rpc: ThreadRpc) {}

  async load(
    threadId: string,
    onLoaded: (messages: readonly ChatHistoryMessage[]) => void,
    options?: ChatHistoryOptions,
  ): Promise<void> {
    const key = threadId.trim();
    if (!key) {
      return;
    }
    const seq = (this.seqByThread.get(key) ?? 0) + 1;
    this.seqByThread.set(key, seq);
    try {
      const result = await fetchChatHistory(this.rpc, key, options);
      if (this.seqByThread.get(key) === seq) {
        onLoaded(result.messages);
      }
    } catch {
      // Safe fallback when a gateway or test double does not expose chat.history.
    }
  }
}
