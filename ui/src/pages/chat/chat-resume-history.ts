// Read-only gateway paging for the native resume bridge. Offsets count persisted
// rows (not the projected messages we can actually show).
import { isInternalUserRow, pinkieHistoryMessageKey, userText } from "./chat-timeline.ts";

export type ResumePagination = {
  hasMore: boolean;
  nextOffset?: number;
  totalMessages?: number;
  sessionId?: string;
};

export type ResumePane = HTMLElement & {
  active?: boolean;
  attachmentSessionGeneration?: number;
  connectionGeneration?: number;
  loadingOlder?: boolean;
  loadOlderMessages?: () => Promise<void>;
  requestUpdate?: () => void;
  state?: {
    sessionKey: string;
    currentSessionId?: string;
    connected: boolean;
    client?: { request: (method: string, params: Record<string, unknown>) => Promise<unknown> };
    chatMessages: unknown[];
    chatHistoryPagination?: ResumePagination;
    chatLoading?: boolean;
    chatSending?: boolean;
    chatRunId?: string | null;
    chatRunStatus?: { occurredAt?: number } | null;
    chatStream?: string | null;
    chatStreamStartedAt?: number | null;
    chatStreamSegments?: unknown[];
    chatToolMessages?: unknown[];
    chatQueue?: { localCommandName?: string }[];
    sessionsResult?: { sessions: { key: string; hasActiveRun?: boolean; status?: string }[] };
    resetToolStream?: () => void;
    requestUpdate?: () => void;
  };
};

export type ResumeTarget = {
  pane: ResumePane;
  state: NonNullable<ResumePane["state"]>;
  client: NonNullable<NonNullable<ResumePane["state"]>["client"]>;
  key: string;
  current: () => boolean;
};

// Paging metadata belongs to the exact loaded transcript, not to the pane's
// lifetime. A native refresh can replace that transcript without going through
// this bridge. Do not carry its former oldest cursor into a different window.
const ownedCursors = new WeakMap<
  ResumeTarget["state"],
  {
    pagination: ResumePagination;
    key: string;
    first: string;
    client: ResumeTarget["client"];
    sessionId?: string;
  }
>();

export function forgetStaleResumeCursor(t: ResumeTarget): void {
  const old = ownedCursors.get(t.state);
  if (
    old &&
    old.pagination === t.state.chatHistoryPagination &&
    (old.key !== t.key ||
      old.sessionId !== t.state.currentSessionId ||
      old.client !== t.client ||
      old.first !== pinkieHistoryMessageKey(t.state.chatMessages[0]))
  ) {
    delete t.state.chatHistoryPagination;
    ownedCursors.delete(t.state);
  }
}

function writeCursor(t: ResumeTarget, pagination: ResumePagination): void {
  t.state.chatHistoryPagination = pagination;
  ownedCursors.set(t.state, {
    pagination,
    key: t.key,
    first: pinkieHistoryMessageKey(t.state.chatMessages[0]),
    client: t.client,
    sessionId: t.state.currentSessionId,
  });
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function visible(row: unknown): boolean {
  const msg = record(row);
  if (!msg.role || isInternalUserRow(row)) {
    return false;
  }
  const body = userText(row)
    .replace(/[\u200B-\u200D\u2060\u2063\uFEFF]/gu, "")
    .trim();
  if (String(msg.role).toLowerCase() === "assistant") {
    const nonText =
      Array.isArray(msg.content) &&
      msg.content.some(
        (part) =>
          !part ||
          typeof part !== "object" ||
          !["text", "input_text", "output_text", "thinking", "reasoning"].includes(
            String(record(part).type),
          ),
      );
    if (!nonText && (!body || /^(?:NO_REPLY[。.!！\s]*|HEARTBEAT_OK\W{0,4})$/iu.test(body))) {
      return false;
    }
  }
  return !(
    String(msg.role).toLowerCase() === "toolresult" &&
    body ===
      "[openclaw] missing tool result in session history; inserted synthetic error result for transcript repair."
  );
}

// Only collapse duplicate persisted identities within a page; matching text by
// itself is not evidence that two user instructions are the same message.
function visibleUniqueRows(messages: unknown[]): unknown[] {
  const seen = new Set<string>();
  return messages.filter((row) => {
    if (!visible(row)) {
      return false;
    }
    const msg = record(row);
    const meta = record(msg["__openclaw"]);
    const key =
      typeof meta.id === "string" && meta.id
        ? `id:${meta.id}`
        : Number.isSafeInteger(meta.seq)
          ? `seq:${meta.seq}:${String(msg.role).toLowerCase()}`
          : typeof msg.messageId === "string" && msg.messageId
            ? `message:${msg.messageId}`
            : "";
    if (!key) {
      return true;
    }
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export async function readResumePage(target: ResumeTarget, offset: number) {
  const { state, key, client } = target;
  const agentId = /^agent:([^:]+):/u.exec(key)?.[1];
  const page = record(
    await client.request("chat.history", {
      sessionKey: key,
      ...(agentId ? { agentId } : {}),
      offset,
      limit: 128,
      maxChars: 240000,
    }),
  );
  if (!target.current() || !Array.isArray(page.messages) || page.windowReset === true) {
    return null;
  }
  const sessionId = record(page.sessionInfo).sessionId ?? page.sessionId;
  if (state.currentSessionId && sessionId && state.currentSessionId !== sessionId) {
    return null;
  }
  const hasMore = page.hasMore === true;
  if (
    hasMore &&
    (typeof page.nextOffset !== "number" ||
      !Number.isSafeInteger(page.nextOffset) ||
      page.nextOffset <= offset)
  ) {
    return null;
  }
  const pagination: ResumePagination = {
    hasMore,
    ...(hasMore ? { nextOffset: page.nextOffset as number } : {}),
    ...(typeof page.totalMessages === "number" ? { totalMessages: page.totalMessages } : {}),
    ...(typeof sessionId === "string" ? { sessionId } : {}),
  };
  return { messages: visibleUniqueRows(page.messages), pagination };
}

export function requestPaint({ pane, state }: ResumeTarget): void {
  state.requestUpdate?.();
  pane.requestUpdate?.();
}

// Replace the overlapping persisted tail, never an unrelated optimistic send
// or a loaded older prefix. Match durable identity rather than object identity.
export function applyRecentPage(
  target: ResumeTarget,
  page: NonNullable<Awaited<ReturnType<typeof readResumePage>>>,
  replaceDisjoint = false,
): boolean {
  const state = target.state;
  const previous = state.chatMessages;
  const incoming = page.messages;
  const tailKey = pinkieHistoryMessageKey(previous.at(-1));
  const keys = new Set(incoming.map(pinkieHistoryMessageKey));
  const first = previous.findIndex((row) => keys.has(pinkieHistoryMessageKey(row)));
  if (!replaceDisjoint && previous.length && incoming.length && (first < 0 || !keys.has(tailKey))) {
    return false;
  }
  if (!replaceDisjoint && !incoming.length && previous.length) {
    return false;
  }
  const merged = [...previous.slice(0, Math.max(0, first)), ...incoming];
  const changed = JSON.stringify(previous) !== JSON.stringify(merged);
  if (changed) {
    state.chatMessages = merged;
  }
  const old = state.chatHistoryPagination;
  // A retained prefix needs its oldest cursor rebased by the *server* total,
  // not the number of visible rows in the delta.
  let next = page.pagination;
  if (first > 0 && old && (old.sessionId ?? "") === (next.sessionId ?? "")) {
    if (!old.hasMore) {
      next = { ...next, hasMore: false, nextOffset: undefined };
    } else if (
      old.nextOffset &&
      old.totalMessages != null &&
      next.totalMessages != null &&
      next.totalMessages >= old.totalMessages
    ) {
      next = {
        ...next,
        hasMore: true,
        nextOffset: old.nextOffset + next.totalMessages - old.totalMessages,
      };
    }
  }
  const pagingChanged = JSON.stringify(old) !== JSON.stringify(next);
  if (pagingChanged) {
    writeCursor(target, next);
  }
  if (changed || pagingChanged) {
    requestPaint(target);
  }
  return changed;
}

export async function prependEarlier(target: ResumeTarget): Promise<boolean> {
  const { state, pane } = target;
  const paging = state.chatHistoryPagination;
  if (
    !paging?.hasMore ||
    !paging.nextOffset ||
    !Number.isSafeInteger(paging.nextOffset) ||
    paging.nextOffset < 1 ||
    (paging.sessionId && state.currentSessionId && paging.sessionId !== state.currentSessionId)
  ) {
    return false;
  }
  const before = state.chatMessages;
  if (pane.loadOlderMessages) {
    const old = JSON.stringify(paging);
    await pane.loadOlderMessages();
    return (
      target.current() &&
      (before !== state.chatMessages || JSON.stringify(state.chatHistoryPagination) !== old)
    );
  }
  let offset = paging.nextOffset;
  for (let i = 0; i < 12; i++) {
    const page = await readResumePage(target, offset);
    if (!page || before !== state.chatMessages || state.chatHistoryPagination !== paging) {
      return false;
    }
    const known = new Set(before.map(pinkieHistoryMessageKey));
    const earlier = page.messages.filter((row) => {
      const key = pinkieHistoryMessageKey(row);
      if (known.has(key)) {
        return false;
      }
      known.add(key);
      return true;
    });
    if (!earlier.length && page.pagination.hasMore && i < 11) {
      offset = page.pagination.nextOffset!;
      continue;
    }
    if (earlier.length) {
      state.chatMessages = [...earlier, ...before];
    }
    writeCursor(target, page.pagination);
    requestPaint(target);
    return true;
  }
  return false;
}
