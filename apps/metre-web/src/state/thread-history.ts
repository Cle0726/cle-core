// Pure history + live-stream + optimistic user-echo merger for K8-3 W1.
//
// Zero DOM access, zero gateway access, zero third-party brand names.
// Merges three chronological sources for one thread into a single deduplicated
// `ThreadTurnItem[]` timeline:
//   1. Persisted transcript messages loaded via `chat.history` (survives
//      gateway restarts and exceeds the 128-event replay memory window);
//   2. Sequenced live/replayed turn-items projected from `thread.events.replay`
//      and live `"thread.event"` broadcasts;
//   3. Local optimistic user messages echoed immediately on submit.
//
// Compatibility guarantee: works cleanly BOTH when the kernel emits a K1
// `user_message` thread event AND when it does not (legacy/pre-K1 kernel).
//  - With K1: the incoming `user_message` event immediately replaces the
//    optimistic echo (by idempotencyKey/commandId/messageId, or 1-to-1 text +
//    sequence guard) and deduplicates against `chat.history` on reconnect.
//  - Without K1: the optimistic echo stays anchored right after `afterSequence`
//    (so it never jumps below the streaming assistant reply), and once
//    `chat.history` refreshes on reconnect the persisted user message confirms
//    and replaces the optimistic echo with zero duplicates.

import type { ChatHistoryMessage } from "../transport/chat-history-client.js";
import type { EventTurnItem, ThreadTurnItem } from "./thread-store.js";

export interface OptimisticUserMessage {
  readonly localId: string;
  readonly threadId: string;
  readonly text: string;
  readonly createdAt: number;
  readonly idempotencyKey: string | null;
  /** The thread's `lastSequence` when this message was submitted; live events at or below it cannot match this echo. */
  readonly afterSequence: number;
  /** Length of the loaded history array at send time; earlier history rows cannot match this echo by text alone. */
  readonly historyIndexFloor: number;
}

export interface MergeThreadTimelineInput {
  readonly threadId: string;
  readonly history: readonly ChatHistoryMessage[];
  readonly liveItems: readonly ThreadTurnItem[];
  readonly optimistic: readonly OptimisticUserMessage[];
}

const HISTORY_LIVE_TIME_WINDOW_MS = 5 * 60 * 1000;
const OPTIMISTIC_CLOCK_SKEW_MS = 15_000;

interface LiveMessageDescriptor {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly messageId: string | null;
  readonly idempotencyKey: string | null;
  readonly authoritativeUserSendKey: string | null;
  readonly canonicalUserSendKey: string | null;
  readonly runId: string | null;
  readonly at: number | null;
  readonly sequence: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeMessageText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

function describeLiveMessage(item: ThreadTurnItem): LiveMessageDescriptor | null {
  if (item.type !== "event") {
    return null;
  }
  const { kind, envelope } = item;
  const payload = envelope.payload;
  const isUserKind = kind === "user_message";
  const isAssistantKind = kind === "assistant_message";
  const isGenericMessageKind =
    kind === "agent_item" || kind === "message.created" || kind === "message.updated";
  if (!isUserKind && !isAssistantKind && !isGenericMessageKind) {
    return null;
  }

  let text: string | null = null;
  let rawRole: string | null = null;
  let messageId: string | null = null;
  let idempotencyKey: string | null = null;
  let runId: string | null = null;

  if (typeof payload === "string") {
    text = payload;
  } else if (isRecord(payload)) {
    const nested = isRecord(payload.data) ? payload.data : null;
    text =
      readString(payload, "text") ??
      readString(payload, "content") ??
      readString(payload, "message") ??
      readString(payload, "delta") ??
      (nested
        ? (readString(nested, "text") ??
          readString(nested, "content") ??
          readString(nested, "message") ??
          readString(nested, "delta"))
        : null);
    rawRole = readString(payload, "role") ?? (nested ? readString(nested, "role") : null);
    messageId =
      readString(payload, "messageId") ??
      readString(payload, "id") ??
      (nested ? (readString(nested, "messageId") ?? readString(nested, "id")) : null);
    idempotencyKey =
      readString(payload, "idempotencyKey") ??
      (nested ? readString(nested, "idempotencyKey") : null);
    runId = readString(payload, "runId") ?? (nested ? readString(nested, "runId") : null);
  }

  if (!text || normalizeMessageText(text).length === 0) {
    return null;
  }

  const normalizedRole = rawRole?.toLowerCase() ?? null;
  const role: "user" | "assistant" | null =
    normalizedRole === "user" || isUserKind
      ? "user"
      : normalizedRole === "assistant" || isAssistantKind
        ? "assistant"
        : null;
  if (!role) {
    return null;
  }

  const envelopeId =
    typeof envelope.id === "string" && envelope.id.trim().length > 0 ? envelope.id.trim() : null;
  const commandId =
    typeof envelope.commandId === "string" && envelope.commandId.trim().length > 0
      ? envelope.commandId.trim()
      : null;

  return {
    role,
    text: normalizeMessageText(text),
    messageId: messageId ?? envelopeId,
    idempotencyKey: idempotencyKey ?? commandId,
    authoritativeUserSendKey: idempotencyKey ?? (isUserKind ? commandId : null),
    canonicalUserSendKey:
      isUserKind && commandId !== null && messageId === `${commandId}:user` ? commandId : null,
    runId: runId ?? commandId,
    at: typeof envelope.at === "number" && Number.isFinite(envelope.at) ? envelope.at : null,
    sequence: item.sequence,
  };
}

/** Converts one normalized `chat.history` entry into a `ThreadTurnItem`. */
export function historyMessageToTurnItem(
  threadId: string,
  msg: ChatHistoryMessage,
  index: number,
): EventTurnItem {
  const kind = msg.role === "user" ? "user_message" : "assistant_message";
  const idPart = msg.messageId ?? `${msg.role}-${index}`;
  const payload: Record<string, unknown> = {
    role: msg.role === "user" ? "user" : "assistant",
    text: msg.text,
    source: "history",
    ...(msg.messageId ? { messageId: msg.messageId } : {}),
    ...(msg.idempotencyKey ? { idempotencyKey: msg.idempotencyKey } : {}),
    ...(msg.runId ? { runId: msg.runId } : {}),
  };
  return {
    type: "event",
    id: `hist-${idPart}-${index}`,
    sequence: 0,
    threadId,
    kind,
    envelope: {
      ...(msg.messageId ? { id: msg.messageId } : {}),
      sequence: 0,
      threadId,
      kind,
      ...(msg.timestamp !== null ? { at: msg.timestamp } : {}),
      payload,
    },
  };
}

/** Converts one pending local optimistic user message into a `ThreadTurnItem`. */
export function optimisticMessageToTurnItem(msg: OptimisticUserMessage): EventTurnItem {
  return {
    type: "event",
    id: `opt-${msg.localId}`,
    sequence: 0,
    threadId: msg.threadId,
    kind: "user_message",
    envelope: {
      id: msg.localId,
      sequence: 0,
      threadId: msg.threadId,
      kind: "user_message",
      at: msg.createdAt,
      ...(msg.idempotencyKey ? { commandId: msg.idempotencyKey } : {}),
      payload: {
        role: "user",
        text: msg.text,
        optimistic: true,
        ...(msg.idempotencyKey ? { idempotencyKey: msg.idempotencyKey } : {}),
      },
    },
  };
}

function isDisplayableHistoryMessage(msg: ChatHistoryMessage): boolean {
  return (msg.role === "user" || msg.role === "assistant") && normalizeMessageText(msg.text).length > 0;
}

// chat.send persists "<runId>:user" as the transcript idempotency key. Only
// compare it to a known local send key (or one corroborated by the live event).
// An opaque server message ID is not evidence of a different send.
function canonicalHistoryMatch(msg: ChatHistoryMessage, sendKey: string | null): boolean | null {
  const key = msg.idempotencyKey;
  if (!sendKey || msg.role !== "user" || !key?.endsWith(":user") || key.length <= ":user".length) {
    return null;
  }
  return key === `${sendKey}:user`;
}

function historyMatchesLiveById(msg: ChatHistoryMessage, live: LiveMessageDescriptor): boolean {
  if (msg.role !== live.role) {
    return false;
  }
  const canonical = canonicalHistoryMatch(msg, live.canonicalUserSendKey);
  if (canonical !== null) {
    return canonical;
  }
  if (msg.messageId && live.messageId && msg.messageId === live.messageId) {
    return true;
  }
  if (msg.idempotencyKey && live.idempotencyKey && msg.idempotencyKey === live.idempotencyKey) {
    return true;
  }
  if (msg.idempotencyKey && live.messageId && msg.idempotencyKey === live.messageId) {
    return true;
  }
  if (msg.messageId && live.idempotencyKey && msg.messageId === live.idempotencyKey) {
    return true;
  }
  if (
    msg.role === "assistant" &&
    msg.runId &&
    live.runId &&
    msg.runId === live.runId &&
    normalizeMessageText(msg.text) === live.text
  ) {
    return true;
  }
  return false;
}

function historyMatchesLiveByContent(msg: ChatHistoryMessage, live: LiveMessageDescriptor): boolean {
  if (msg.role !== live.role) {
    return false;
  }
  if (canonicalHistoryMatch(msg, live.canonicalUserSendKey) === false) {
    return false;
  }
  if (normalizeMessageText(msg.text) !== live.text) {
    return false;
  }
  if (msg.timestamp !== null && live.at !== null) {
    return Math.abs(msg.timestamp - live.at) <= HISTORY_LIVE_TIME_WINDOW_MS;
  }
  return true;
}

function matchHistoryToLive(
  history: readonly ChatHistoryMessage[],
  liveItems: readonly ThreadTurnItem[],
): Map<number, number> {
  const matchedHistoryToLive = new Map<number, number>();
  const claimedLive = new Set<number>();
  const liveDescriptors = liveItems.map(describeLiveMessage);

  // Pass 1: exact ID matches (messageId / idempotencyKey / runId).
  for (let hi = 0; hi < history.length; hi += 1) {
    const msg = history[hi]!;
    for (let li = 0; li < liveDescriptors.length; li += 1) {
      if (claimedLive.has(li)) {
        continue;
      }
      const desc = liveDescriptors[li];
      if (desc && historyMatchesLiveById(msg, desc)) {
        matchedHistoryToLive.set(hi, li);
        claimedLive.add(li);
        break;
      }
    }
  }

  // Pass 2: content + timestamp proximity match. Scan from newest live item
  // backwards and pick the closest-in-time (or newest) matching history row so
  // repeated short messages ("继续" / "好的") always bind to the recent tail
  // rather than stealing an older turn.
  for (let li = liveDescriptors.length - 1; li >= 0; li -= 1) {
    if (claimedLive.has(li)) {
      continue;
    }
    const desc = liveDescriptors[li];
    if (!desc) {
      continue;
    }
    let bestHi = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let hi = history.length - 1; hi >= 0; hi -= 1) {
      if (matchedHistoryToLive.has(hi)) {
        continue;
      }
      const msg = history[hi]!;
      if (!historyMatchesLiveByContent(msg, desc)) {
        continue;
      }
      if (msg.timestamp !== null && desc.at !== null) {
        const distance = Math.abs(msg.timestamp - desc.at);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestHi = hi;
        }
      } else if (bestHi === -1) {
        bestHi = hi;
        break;
      }
    }
    if (bestHi !== -1) {
      matchedHistoryToLive.set(bestHi, li);
      claimedLive.add(li);
    }
  }

  return matchedHistoryToLive;
}

function optimisticMatchesLiveById(opt: OptimisticUserMessage, live: LiveMessageDescriptor): boolean {
  if (live.role !== "user" || !opt.idempotencyKey) {
    return false;
  }
  if (live.canonicalUserSendKey !== null) {
    return opt.idempotencyKey === live.canonicalUserSendKey;
  }
  return (
    opt.idempotencyKey === live.idempotencyKey ||
    opt.idempotencyKey === live.messageId ||
    opt.idempotencyKey === live.runId
  );
}

function optimisticMatchesHistoryById(opt: OptimisticUserMessage, msg: ChatHistoryMessage): boolean {
  if (msg.role !== "user" || !opt.idempotencyKey) {
    return false;
  }
  return canonicalHistoryMatch(msg, opt.idempotencyKey) ??
    (opt.idempotencyKey === msg.idempotencyKey || opt.idempotencyKey === msg.messageId);
}

/**
 * Returns the subset of `optimistic` messages that have NOT yet been confirmed
 * by either a K1 `user_message` live event or a persisted `chat.history` row.
 * Matching is strictly 1-to-1 so sending identical text twice in succession
 * never drops the second pending echo.
 */
export function filterUnconfirmedOptimistic(
  optimistic: readonly OptimisticUserMessage[],
  history: readonly ChatHistoryMessage[],
  liveItems: readonly ThreadTurnItem[],
  alreadyMatchedHistoryIndices: ReadonlySet<number> = new Set(),
): readonly OptimisticUserMessage[] {
  if (optimistic.length === 0) {
    return [];
  }
  const liveDescriptors = liveItems.map(describeLiveMessage);
  const claimedLive = new Set<number>();
  const claimedHistory = new Set<number>();
  const confirmed = new Set<number>();

  // Pass 1: exact idempotencyKey/messageId match against live events or history.
  for (let oi = 0; oi < optimistic.length; oi += 1) {
    const opt = optimistic[oi]!;
    let matched = false;
    for (let li = 0; li < liveDescriptors.length; li += 1) {
      if (claimedLive.has(li)) {
        continue;
      }
      const desc = liveDescriptors[li];
      if (desc && optimisticMatchesLiveById(opt, desc)) {
        claimedLive.add(li);
        confirmed.add(oi);
        matched = true;
        break;
      }
    }
    if (matched) {
      continue;
    }
    for (let hi = 0; hi < history.length; hi += 1) {
      if (claimedHistory.has(hi)) {
        continue;
      }
      const msg = history[hi]!;
      if (optimisticMatchesHistoryById(opt, msg)) {
        claimedHistory.add(hi);
        confirmed.add(oi);
        break;
      }
    }
  }

  // Pass 2: 1-to-1 normalized-text match guarded by `afterSequence` (for live
  // K1 events) and `historyIndexFloor` / timestamp (for pre-K1 history refresh).
  // History rows already paired with an earlier live event are skipped here so
  // an earlier identical message ("继续") never steals a newer pending echo.
  for (let oi = 0; oi < optimistic.length; oi += 1) {
    if (confirmed.has(oi)) {
      continue;
    }
    const opt = optimistic[oi]!;
    const optText = normalizeMessageText(opt.text);
    let matched = false;
    for (let li = 0; li < liveDescriptors.length; li += 1) {
      if (claimedLive.has(li)) {
        continue;
      }
      const desc = liveDescriptors[li];
      // A known distinct send belongs to a different echo, even if its text matches.
      if (
        desc &&
        desc.role === "user" &&
        desc.sequence > opt.afterSequence &&
        desc.text === optText &&
        (!opt.idempotencyKey ||
          !desc.authoritativeUserSendKey ||
          desc.authoritativeUserSendKey === opt.idempotencyKey)
      ) {
        claimedLive.add(li);
        confirmed.add(oi);
        matched = true;
        break;
      }
    }
    if (matched) {
      continue;
    }
    for (let hi = 0; hi < history.length; hi += 1) {
      if (claimedHistory.has(hi) || alreadyMatchedHistoryIndices.has(hi)) {
        continue;
      }
      const msg = history[hi]!;
      if (msg.role !== "user" || normalizeMessageText(msg.text) !== optText) {
        continue;
      }
      if (canonicalHistoryMatch(msg, opt.idempotencyKey) === false) {
        continue;
      }
      const afterFloor = hi >= opt.historyIndexFloor;
      const withinClock =
        msg.timestamp !== null && msg.timestamp >= opt.createdAt - OPTIMISTIC_CLOCK_SKEW_MS;
      if (afterFloor || withinClock) {
        claimedHistory.add(hi);
        confirmed.add(oi);
        break;
      }
    }
  }

  return optimistic.filter((_, index) => !confirmed.has(index));
}

function itemTimestamp(item: ThreadTurnItem): number | null {
  if (item.type !== "event") {
    return null;
  }
  const at = item.envelope.at;
  return typeof at === "number" && Number.isFinite(at) ? at : null;
}

/**
 * Pure 3-way merge of persisted `chat.history`, sequenced live/replayed
 * turn-items, and pending local optimistic user echoes.
 */
export function mergeThreadTimeline(input: MergeThreadTimelineInput): readonly ThreadTurnItem[] {
  const displayHistory = input.history.filter(isDisplayableHistoryMessage);
  const { liveItems, threadId } = input;

  const matchedHistoryToLive = matchHistoryToLive(displayHistory, liveItems);
  const pendingOptimistic = filterUnconfirmedOptimistic(
    input.optimistic,
    displayHistory,
    liveItems,
    new Set(matchedHistoryToLive.keys()),
  );

  // Fast path: no history and no optimistic echoes -> return liveItems verbatim.
  if (displayHistory.length === 0 && pendingOptimistic.length === 0) {
    return liveItems;
  }

  // Group unmatched history items by the live-item index they belong before:
  //  - beforeLive.get(li): unmatched history items placed immediately before liveItems[li]
  //  - prefixHistory: unmatched history items before the entire live stream
  //  - tailHistory: unmatched history items after all live items
  const prefixHistory: EventTurnItem[] = [];
  const beforeLive = new Map<number, EventTurnItem[]>();
  const tailHistory: EventTurnItem[] = [];

  let lastMatchedLiveIndex = -1;
  for (let hi = 0; hi < displayHistory.length; hi += 1) {
    const matchedLive = matchedHistoryToLive.get(hi);
    if (matchedLive !== undefined) {
      lastMatchedLiveIndex = Math.max(lastMatchedLiveIndex, matchedLive);
      continue;
    }
    const turnItem = historyMessageToTurnItem(threadId, displayHistory[hi]!, hi);
    if (lastMatchedLiveIndex === -1) {
      prefixHistory.push(turnItem);
      continue;
    }
    // This unmatched history row comes chronologically after `liveItems[lastMatchedLiveIndex]`.
    // Find the first subsequent live item that follows it (either the next
    // matched live anchor, or a live item whose timestamp is >= this history row).
    let insertBeforeLive = lastMatchedLiveIndex + 1;
    const msgTs = displayHistory[hi]!.timestamp;
    if (msgTs !== null) {
      let nextMatchedLive = liveItems.length;
      for (let look = hi + 1; look < displayHistory.length; look += 1) {
        const candidate = matchedHistoryToLive.get(look);
        if (candidate !== undefined) {
          nextMatchedLive = candidate;
          break;
        }
      }
      while (insertBeforeLive < nextMatchedLive) {
        const liveTs = itemTimestamp(liveItems[insertBeforeLive]!);
        if (liveTs !== null && liveTs < msgTs) {
          insertBeforeLive += 1;
        } else {
          break;
        }
      }
    }
    if (insertBeforeLive >= liveItems.length) {
      tailHistory.push(turnItem);
    } else {
      const bucket = beforeLive.get(insertBeforeLive) ?? [];
      bucket.push(turnItem);
      beforeLive.set(insertBeforeLive, bucket);
    }
  }

  // Anchor each pending optimistic user echo right after the last live item
  // whose sequence <= opt.afterSequence, so it stays above the assistant reply
  // that streams in with sequence > opt.afterSequence even when K1 is absent.
  const optimisticBeforeLive = new Map<number, EventTurnItem[]>();
  const optimisticTail: EventTurnItem[] = [];

  for (const opt of pendingOptimistic) {
    const optItem = optimisticMessageToTurnItem(opt);
    const firstAfterIndex = liveItems.findIndex((item) => item.sequence > opt.afterSequence);
    if (firstAfterIndex === -1) {
      optimisticTail.push(optItem);
    } else {
      const bucket = optimisticBeforeLive.get(firstAfterIndex) ?? [];
      bucket.push(optItem);
      optimisticBeforeLive.set(firstAfterIndex, bucket);
    }
  }

  const merged: ThreadTurnItem[] = [...prefixHistory];
  for (let li = 0; li < liveItems.length; li += 1) {
    const histBucket = beforeLive.get(li);
    if (histBucket) {
      merged.push(...histBucket);
    }
    const optBucket = optimisticBeforeLive.get(li);
    if (optBucket) {
      merged.push(...optBucket);
    }
    merged.push(liveItems[li]!);
  }
  merged.push(...tailHistory, ...optimisticTail);
  return merged;
}

export interface ThreadHistoryStateOptions {
  readonly now?: () => number;
}

/**
 * Pure in-memory per-thread store holding loaded `chat.history` transcripts
 * and pending local optimistic user messages. Composed by `MetreThreadBridge`
 * alongside `ThreadStreamClient` without coupling to DOM or transport.
 */
export class ThreadHistoryState {
  private readonly historyByThread = new Map<string, readonly ChatHistoryMessage[]>();
  private readonly optimisticByThread = new Map<string, OptimisticUserMessage[]>();
  private readonly now: () => number;
  private nextLocalSeq = 1;

  constructor(options: ThreadHistoryStateOptions = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  getHistory(threadId: string): readonly ChatHistoryMessage[] {
    return this.historyByThread.get(threadId) ?? [];
  }

  setHistory(threadId: string, messages: readonly ChatHistoryMessage[]): void {
    this.historyByThread.set(threadId, [...messages]);
  }

  addOptimisticUserMessage(
    threadId: string,
    text: string,
    options: { readonly idempotencyKey?: string | null; readonly afterSequence?: number } = {},
  ): OptimisticUserMessage | null {
    const key = threadId.trim();
    const trimmed = text.trim();
    if (!key || !trimmed) {
      return null;
    }
    const existingHistory = this.getHistory(key).filter(isDisplayableHistoryMessage);
    const idempotencyKey =
      typeof options.idempotencyKey === "string" && options.idempotencyKey.trim().length > 0
        ? options.idempotencyKey.trim()
        : null;
    const entry: OptimisticUserMessage = {
      localId: `${key}-${this.nextLocalSeq++}`,
      threadId: key,
      text: trimmed,
      createdAt: this.now(),
      idempotencyKey,
      afterSequence: options.afterSequence ?? 0,
      historyIndexFloor: existingHistory.length,
    };
    const list = this.optimisticByThread.get(key) ?? [];
    list.push(entry);
    this.optimisticByThread.set(key, list);
    return entry;
  }

  /** Prunes optimistic messages already confirmed by either history or live items. */
  pruneConfirmed(threadId: string, liveItems: readonly ThreadTurnItem[]): void {
    const list = this.optimisticByThread.get(threadId);
    if (!list || list.length === 0) {
      return;
    }
    const history = this.getHistory(threadId).filter(isDisplayableHistoryMessage);
    const matchedHistoryToLive = matchHistoryToLive(history, liveItems);
    const remaining = filterUnconfirmedOptimistic(
      list,
      history,
      liveItems,
      new Set(matchedHistoryToLive.keys()),
    );
    if (remaining.length === 0) {
      this.optimisticByThread.delete(threadId);
    } else if (remaining.length !== list.length) {
      this.optimisticByThread.set(threadId, [...remaining]);
    }
  }

  project(threadId: string, liveItems: readonly ThreadTurnItem[]): readonly ThreadTurnItem[] {
    const history = this.getHistory(threadId);
    const optimistic = this.optimisticByThread.get(threadId) ?? [];
    return mergeThreadTimeline({
      threadId,
      history,
      liveItems,
      optimistic,
    });
  }
}
