// Control UI message-actions helpers: pure rules shared by the chat action layer.
// Extracted from the Pinkie message-actions injection; no DOM, no CSS, no globals.

export type MessageActionRating = "up" | "down";

export type MessageActionHistoryItem = {
  id?: unknown;
  messageId?: unknown;
  role?: unknown;
  timestamp?: unknown;
  content?: unknown;
  text?: unknown;
  __openclaw?: {
    id?: unknown;
    idempotencyKey?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type ChatPaneBusyState = {
  chatRunId?: unknown;
  chatSending?: unknown;
  chatStream?: unknown;
};

export type SideBySideProbe =
  | {
      supported?: () => boolean | undefined;
    }
  | null
  | undefined;

/** Subagent transcripts and persona views are read-only. */
export function isReadonlySessionKey(key: unknown): boolean {
  return /:subagent:/i.test(String(key ?? "")) || /:persona[:-]/i.test(String(key ?? ""));
}

/** Agent id segment of a session key; falls back to the default agent. */
export function agentIdFromSessionKey(key: unknown): string {
  const match = String(key ?? "").match(/^agent:([^:]+):/);
  return match?.[1] || "main";
}

export function isChatPaneBusy(state: ChatPaneBusyState | null | undefined): boolean {
  return Boolean(state?.chatRunId || state?.chatSending || state?.chatStream);
}

// The renderer numbers a paged window, so the DOM id is matched to a history
// item by its own id, or by role+timestamp when that identifies one item.
export function matchHistoryItem(
  messageId: unknown,
  history: unknown,
): MessageActionHistoryItem | null {
  const domId = String(messageId || "");
  if (!domId.startsWith("msg:") || !Array.isArray(history)) {
    return null;
  }
  const candidates = (history as MessageActionHistoryItem[]).filter((item) => {
    const direct = [item?.id, item?.messageId].filter(
      (value): value is string => typeof value === "string" && Boolean(value),
    );
    if (direct.length) {
      return direct.some((value) => domId === "msg:" + value);
    }
    if (typeof item?.timestamp !== "number") {
      return false;
    }
    const prefix = `msg:${String(item.role || "unknown")}:${item.timestamp}:`;
    return domId.startsWith(prefix) && /^\d+$/.test(domId.slice(prefix.length));
  });
  if (candidates.length === 1) {
    return candidates[0] ?? null;
  }
  // 失败后自动重试的同一次发送：实时记录里会有两条同时间、同 idempotencyKey 的用户消息
  // （第一次尝试那条已被重试分支替掉）。取最后一条——它才在当前分支上。
  // oxlint-disable-next-line eslint/no-underscore-dangle -- host-injected __openclaw global
  const send = candidates[0]?.__openclaw?.idempotencyKey;
  if (
    candidates.length > 1 &&
    typeof send === "string" &&
    send &&
    // oxlint-disable-next-line eslint/no-underscore-dangle -- host-injected __openclaw global
    candidates.every((item) => item?.__openclaw?.idempotencyKey === send)
  ) {
    return candidates[candidates.length - 1] ?? null;
  }
  return null;
}

export function entryIdOf(item: unknown): string {
  // oxlint-disable-next-line eslint/no-underscore-dangle -- host-injected __openclaw global
  const openclaw = (item as MessageActionHistoryItem | null | undefined)?.__openclaw;
  return typeof openclaw?.id === "string" ? openclaw.id : "";
}

export function extractMessageText(item: unknown): string {
  const record = item as MessageActionHistoryItem | null | undefined;
  const content = record?.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof record?.text === "string" ? record.text : "";
  }
  return content
    .filter(
      (part): part is { type: string; text: string } =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

export function joinMessagesMarkdown(messages: readonly unknown[]): string {
  return messages
    .map((message) => extractMessageText(message))
    .filter(Boolean)
    .join("\n\n");
}

// Plain copy: drop Markdown marks, keep the words and line breaks.
export function markdownToPlainText(markdown: unknown): string {
  return String(markdown || "")
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Resolve a model ref to its display name, dropping the provider prefix if unknown. */
export function formatShortModelName(ref: unknown, names: ReadonlyMap<string, string>): string {
  return (
    names.get(ref as string) ||
    String(ref || "")
      .split("/")
      .slice(1)
      .join("/") ||
    "这个模型"
  );
}

/**
 * Optimistically merge local (not-yet-saved) ratings onto the server snapshot.
 * Truthy pending values overwrite; falsy pending values delete. Returns a new
 * object and never mutates either input.
 */
export function mergePendingRatings(
  serverRatings: Record<string, string> | null | undefined,
  pendingRatings: ReadonlyMap<string, string | null | undefined>,
): Record<string, string> {
  const merged: Record<string, string> = { ...serverRatings };
  for (const [id, value] of pendingRatings) {
    if (value) {
      merged[id] = value;
    } else {
      delete merged[id];
    }
  }
  return merged;
}

/** Side-by-side is supported unless the probe explicitly reports false. */
export function isSideBySideSupported(sideBySide: SideBySideProbe): boolean {
  return sideBySide?.supported?.() !== false && Boolean(sideBySide);
}
