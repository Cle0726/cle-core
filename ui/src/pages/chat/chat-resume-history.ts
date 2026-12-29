// Read-only gateway paging for the native resume bridge. Offsets count persisted
// rows (not the projected messages we can actually show).
import { isValidTuningValue } from "../../lib/tuning-config.ts";
import { isInternalUserRow, pinkieHistoryMessageKey, userText } from "./chat-timeline.ts";

export type ResumePagination = {
  hasMore: boolean;
  nextOffset?: number;
  totalMessages?: number;
  sessionId?: string;
};

export type ResumePane = HTMLElement & {
  active?: boolean;
  sessionKey?: string;
  paneId?: string;
  __pinkieHistoryBrowsing?: boolean;
  attachmentSessionGeneration?: number;
  connectionGeneration?: number;
  loadingOlder?: boolean;
  loadOlderMessages?: () => Promise<void>;
  requestUpdate?: () => void;
  state?: {
    sessionKey: string;
    currentSessionId?: string;
    connected: boolean;
    client?: {
      request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
    } | null;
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
    chatQueue?: {
      id?: string;
      text?: string;
      createdAt?: number | string;
      attachments?: unknown[];
      sessionKey?: string;
      sendRunId?: string;
      sendState?: string;
      pendingRunId?: string;
      localCommandName?: string;
      sendAttempts?: number;
      sendRequestStartedAtMs?: number;
      queueMode?: string;
      kind?: string;
    }[];
    removeQueuedMessage?: (id: string) => void | Promise<void>;
    retryQueuedChatMessage?: (id: string) => void | Promise<void>;
    sessionsResult?: { sessions: { key: string; hasActiveRun?: boolean; status?: string }[] };
    resetToolStream?: () => void;
    requestUpdate?: () => void;
    chatUserNearBottom?: boolean;
    chatFollowLocked?: boolean;
    scrollToBottom?: (options: { smooth: boolean }) => void;
  };
};

export type ResumeTarget = {
  pane: ResumePane;
  state: NonNullable<ResumePane["state"]>;
  // Preserve the actual pane-client identity, including a transient absence.
  // A read-only compatibility transport can be independent of that identity.
  client: NonNullable<ResumePane["state"]>["client"];
  historyOwner: unknown;
  historyMethod: unknown;
  requestHistory: (params: Record<string, unknown>) => Promise<unknown>;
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
    historyOwner: unknown;
    historyMethod: unknown;
    sessionId?: string;
  }
>();

// A bounded recovery can find a newer persisted span without reaching the
// old reading span. Its cursor then belongs to the newest span, not the head
// of the combined displayed transcript.
type HistoryGap = {
  key: string;
  sessionId: string;
  olderIds: string[];
  olderPagination: ResumePagination;
};
const historyGaps = new WeakMap<ResumeTarget["state"], HistoryGap>();

function persistedIdentity(value: unknown): string | undefined {
  const meta = record(record(value)["__openclaw"]);
  if ((typeof meta.id === "string" && meta.id) || Number.isSafeInteger(meta.seq)) {
    return pinkieHistoryMessageKey(value);
  }
  return undefined;
}

function currentGap(target: ResumeTarget): HistoryGap | undefined {
  const gap = historyGaps.get(target.state);
  if (!gap) {
    return;
  }
  const { state } = target;
  if (
    gap.key !== target.key ||
    gap.sessionId !== state.currentSessionId ||
    gap.olderIds.some((id, i) => persistedIdentity(state.chatMessages[i]) !== id)
  ) {
    historyGaps.delete(state);
    return;
  }
  return gap;
}

function offlineGap(
  target: ResumeTarget,
  page: NonNullable<Awaited<ReturnType<typeof readResumeRecoveryHistory>>>,
): HistoryGap | undefined {
  const { state } = target;
  const old = state.chatHistoryPagination;
  const next = page.pagination;
  const sessionId = state.currentSessionId;
  const oldTotal = old?.totalMessages;
  const nextTotal = next.totalMessages;
  const offset = next.nextOffset;
  if (
    currentGap(target) ||
    !sessionId ||
    old?.sessionId !== sessionId ||
    next.sessionId !== sessionId ||
    !next.hasMore ||
    !page.stableSnapshot ||
    oldTotal == null ||
    nextTotal == null ||
    offset == null ||
    !Number.isSafeInteger(oldTotal) ||
    !Number.isSafeInteger(nextTotal) ||
    oldTotal < state.chatMessages.length ||
    // Exact raw totals establish that the bounded newer span is entirely
    // after the previously loaded transcript, not just an unrelated tail.
    nextTotal - offset <= oldTotal
  ) {
    return;
  }
  const olderIds = state.chatMessages.map(persistedIdentity);
  const newerIds = page.messages.map(persistedIdentity);
  if (
    !olderIds.length ||
    !newerIds.length ||
    olderIds.some((id) => !id) ||
    newerIds.some((id) => !id) ||
    new Set(olderIds).size !== olderIds.length ||
    new Set(newerIds).size !== newerIds.length
  ) {
    return;
  }
  const known = new Set(olderIds);
  if (newerIds.some((id) => known.has(id))) {
    return;
  }
  return {
    key: target.key,
    sessionId,
    olderIds: olderIds as string[],
    olderPagination: { ...old },
  };
}

export function forgetStaleResumeCursor(t: ResumeTarget): void {
  const old = ownedCursors.get(t.state);
  if (
    old &&
    old.pagination === t.state.chatHistoryPagination &&
    (old.key !== t.key ||
      old.sessionId !== t.state.currentSessionId ||
      old.client !== t.client ||
      old.historyOwner !== t.historyOwner ||
      old.historyMethod !== t.historyMethod ||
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
    historyOwner: t.historyOwner,
    historyMethod: t.historyMethod,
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

type HistoryTuningKey =
  | "history.pageSize"
  | "history.maxChars"
  | "history.liveWindow"
  | "history.scanPages";

function historyTuning(target: ResumeTarget, key: HistoryTuningKey, fallback: number): number {
  // Follow the shared native/legacy tuning owner, including late hydration.
  // A malformed compatibility bridge must not bypass the configured bounds.
  const win = target.pane.ownerDocument.defaultView as
    | (Window & { PinkieTuning?: { num?: (key: string, fallback: number) => unknown } })
    | null;
  try {
    const value = win?.PinkieTuning?.num?.(key, fallback);
    return typeof value === "number" && isValidTuningValue(key, value) ? value : fallback;
  } catch {
    return fallback;
  }
}

async function readPage(target: ResumeTarget, offset: number, includeDeliveryEvidence = false) {
  const { key } = target;
  const agentId = /^agent:([^:]+):/u.exec(key)?.[1];
  const page = record(
    await target.requestHistory({
      sessionKey: key,
      ...(agentId ? { agentId } : {}),
      offset,
      limit: historyTuning(target, "history.pageSize", 128),
      maxChars: historyTuning(target, "history.maxChars", 240000),
    }),
  );
  if (!target.current() || !Array.isArray(page.messages)) {
    return null;
  }
  const sessionId = record(page.sessionInfo).sessionId ?? page.sessionId;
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
  return {
    messages: visibleUniqueRows(page.messages),
    // The projected transcript hides pending-send stubs and some old
    // attachment fields. Preserve raw user evidence privately for queue
    // confirmation/ambiguity checks, never merge it into painted history.
    deliveryEvidence: includeDeliveryEvidence
      ? page.messages.filter(
          (row) =>
            String(record(row).role).toLowerCase() === "user" &&
            (!isInternalUserRow(row) ||
              !userText(row).trim() ||
              record(record(row)["__openclaw"]).kind === "pending-send"),
        )
      : [],
    pagination,
    windowReset: page.windowReset === true,
  };
}

export async function readResumePage(target: ResumeTarget, offset: number) {
  const page = await readPage(target, offset);
  const sessionId = page?.pagination.sessionId;
  if (
    !page ||
    page.windowReset ||
    (target.state.currentSessionId && sessionId && target.state.currentSessionId !== sessionId)
  ) {
    return null;
  }
  return page;
}

/** Recover a bounded persisted tail, following the server's cursor rather than
 * visible row counts. A reset between pages requires retrying the entire snapshot
 * once: never compose rows from two incarnations. */
export async function readResumeRecoveryHistory(target: ResumeTarget) {
  const scanPages = historyTuning(target, "history.scanPages", 12);
  const liveWindow = historyTuning(target, "history.liveWindow", 512);
  for (let attempt = 0; attempt < 2; attempt++) {
    let messages: unknown[] = [];
    const deliveryEvidence: unknown[] = [];
    let offset = 0;
    let sessionId: string | undefined;
    let totalMessages: number | undefined;
    let windowReset = false;
    let stableSnapshot = true;
    let invalidated = false;
    for (let pageIndex = 0; pageIndex < scanPages; pageIndex++) {
      const page = await readPage(target, offset, true);
      if (!page) {
        return null;
      }
      const { pagination } = page;
      if (
        (sessionId && pagination.sessionId && sessionId !== pagination.sessionId) ||
        (pageIndex > 0 && page.windowReset)
      ) {
        invalidated = true;
        break;
      }
      stableSnapshot &&=
        Boolean(pagination.sessionId) &&
        Number.isSafeInteger(pagination.totalMessages) &&
        (totalMessages == null || totalMessages === pagination.totalMessages);
      sessionId ??= pagination.sessionId;
      totalMessages ??= pagination.totalMessages;
      windowReset ||= page.windowReset;
      messages = visibleUniqueRows([...page.messages, ...messages]);
      deliveryEvidence.unshift(...page.deliveryEvidence);
      const hasUser = messages.some((row) => String(record(row).role).toLowerCase() === "user");
      if (
        !pagination.hasMore ||
        (messages.length >= liveWindow && hasUser) ||
        pageIndex === scanPages - 1
      ) {
        return {
          messages,
          deliveryEvidence,
          pagination: {
            ...pagination,
            ...(sessionId ? { sessionId } : {}),
            ...(totalMessages !== undefined ? { totalMessages } : {}),
          },
          windowReset,
          stableSnapshot,
        };
      }
      offset = pagination.nextOffset!;
    }
    if (!invalidated) {
      return null;
    }
  }
  return null;
}

export function requestPaint({ pane, state }: ResumeTarget): void {
  state.requestUpdate?.();
  pane.requestUpdate?.();
}

function canApplyRecentPage(previous: unknown[], incoming: unknown[], replaceDisjoint: boolean) {
  if (replaceDisjoint || !previous.length) {
    return true;
  }
  if (!incoming.length) {
    return false;
  }
  const tailKey = pinkieHistoryMessageKey(previous.at(-1));
  return incoming.some((row) => pinkieHistoryMessageKey(row) === tailKey);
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
  const keys = new Set(incoming.map(pinkieHistoryMessageKey));
  const first = previous.findIndex((row) => keys.has(pinkieHistoryMessageKey(row)));
  if (!canApplyRecentPage(previous, incoming, replaceDisjoint)) {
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

/** Manual recovery reuses the native tail merger, but can acknowledge an
 * unchanged snapshot, and can replace expired pages on a verified incarnation
 * reset. All writes are wrapped in the owning pane's viewport contract. */
export function applyRecoveryPage(
  target: ResumeTarget,
  page: NonNullable<Awaited<ReturnType<typeof readResumeRecoveryHistory>>>,
  preserve?: (pane: ResumePane, write: () => boolean) => boolean,
): boolean {
  const { state } = target;
  const sessionId = page.pagination.sessionId;
  const reset =
    page.windowReset ||
    Boolean(sessionId && state.currentSessionId && sessionId !== state.currentSessionId);
  const gap =
    !reset && !canApplyRecentPage(state.chatMessages, page.messages, false)
      ? offlineGap(target, page)
      : undefined;
  if (!canApplyRecentPage(state.chatMessages, page.messages, reset) && !gap) {
    return false;
  }
  const write = () => {
    if (!target.current()) {
      return false;
    }
    if (sessionId) {
      state.currentSessionId = sessionId;
    }
    if (reset) {
      // Even an overlapping durable ID must not join distinct incarnations.
      historyGaps.delete(state);
      state.chatMessages = page.messages;
      writeCursor(target, page.pagination);
      requestPaint(target);
    } else if (gap) {
      historyGaps.set(state, gap);
      state.chatMessages = [...state.chatMessages, ...page.messages];
      writeCursor(target, page.pagination);
      requestPaint(target);
    } else {
      applyRecentPage(target, page);
    }
    return true;
  };
  return preserve ? preserve(target.pane, write) : write();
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
  const gap = currentGap(target);
  if (pane.loadOlderMessages && !gap) {
    const old = JSON.stringify(paging);
    await pane.loadOlderMessages();
    return (
      target.current() &&
      (before !== state.chatMessages || JSON.stringify(state.chatHistoryPagination) !== old)
    );
  }
  let offset = paging.nextOffset;
  const scanPages = historyTuning(target, "history.scanPages", 12);
  for (let i = 0; i < scanPages; i++) {
    const page = await readResumePage(target, offset);
    if (!page || before !== state.chatMessages || state.chatHistoryPagination !== paging) {
      return false;
    }
    if (gap) {
      // Fill the gap between the known spans, never before the reading page.
      // A changed incarnation or unverified identity must not join them.
      if (
        page.pagination.sessionId !== gap.sessionId ||
        page.pagination.totalMessages !== paging.totalMessages
      ) {
        return false;
      }
      const ids = page.messages.map(persistedIdentity);
      if (ids.some((id) => !id)) {
        return false;
      }
      const older = before.slice(0, gap.olderIds.length);
      const newer = before.slice(gap.olderIds.length);
      const oldIndexes = new Map(gap.olderIds.map((id, index) => [id, index]));
      const shared = ids.filter((id): id is string => Boolean(id) && oldIndexes.has(id!));
      const newerIds = new Set(newer.map(pinkieHistoryMessageKey));
      const added = page.messages.filter((row) => !newerIds.has(pinkieHistoryMessageKey(row)));
      let next = page.pagination;
      if (shared.length) {
        const first = oldIndexes.get(shared[0])!;
        const last = oldIndexes.get(shared.at(-1)!)!;
        if (shared.some((id, index) => oldIndexes.get(id)! !== first + index)) {
          return false;
        }
        // Keep old objects when crossing the known span. The server page can
        // reach past either end of that span.
        const passed = added.map((row) => {
          const index = oldIndexes.get(pinkieHistoryMessageKey(row));
          return index == null ? row : older[index];
        });
        state.chatMessages = [
          ...older.slice(0, first),
          ...passed,
          ...older.slice(last + 1),
          ...newer,
        ];
        const old = gap.olderPagination;
        if (
          old.totalMessages != null &&
          next.totalMessages != null &&
          next.totalMessages >= old.totalMessages &&
          (!old.hasMore ||
            (old.nextOffset != null &&
              Number.isSafeInteger(old.nextOffset) &&
              old.nextOffset > 0 &&
              old.nextOffset <= old.totalMessages))
        ) {
          next = old.hasMore
            ? {
                ...next,
                hasMore: true,
                nextOffset: old.nextOffset! + next.totalMessages - old.totalMessages,
              }
            : { ...next, hasMore: false, nextOffset: undefined };
          historyGaps.delete(state);
        } else if (first === 0) {
          historyGaps.delete(state);
        } else {
          // The spans touch but totals are opaque. Retain the still-uncovered
          // old prefix until subsequent paging reaches its beginning.
          gap.olderIds = gap.olderIds.slice(0, first);
        }
      } else {
        if (!next.hasMore) {
          // A complete server walk that never intersects the old span cannot
          // validate this incarnation's reading page.
          return false;
        }
        state.chatMessages = [...older, ...added, ...newer];
      }
      writeCursor(target, next);
      requestPaint(target);
      return true;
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
    if (!earlier.length && page.pagination.hasMore && i < scanPages - 1) {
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
