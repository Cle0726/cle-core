// Pure Pinkie session-card helpers (K6-26, laolao-session-cards.js): the
// chat-side view of gateway-owned proposal / manage / metre-role-draft
// cards and their lineage. Ported 1:1 from the injection. No DOM, no
// gateway calls, no window globals -- the caller supplies the card /
// message data and renders the result with its own real component.

export type SessionCardKind = "proposal" | "manage" | "metre-role-draft" | "report";
export type SessionCardState = "pending" | "expired" | "dismissed" | "here" | "started";

export interface SessionCard {
  kind: SessionCardKind;
  state: SessionCardState;
  expiresAt?: number;
  action?: string;
  actionName?: string;
  targetTitle?: string;
  title?: string;
  initiation?: "offer" | string;
  anchor?: { entryId?: string };
  createdAt?: number;
}

/** A card's effective state: a pending card past its expiry reads as "expired". */
export function proposalState(card: SessionCard, now: number = Date.now()): SessionCardState {
  if (card.state !== "pending") {
    return card.state;
  }
  return (card.expiresAt ?? Infinity) <= now ? "expired" : "pending";
}

/** One-line summary for a "manage" card, e.g. 归档「周报」, or 重命名「旧名」 → 「新名」. */
export function manageSummary(card: SessionCard): string {
  const what = (card.actionName || card.action) + "「" + (card.targetTitle || "会话") + "」";
  return card.action === "rename" && card.title ? what + " → 「" + card.title + "」" : what;
}

export type CardAction = [action: string, label: string];

/** The action buttons to show for a card, keyed by kind and effective state. */
export function cardActions(card: SessionCard, now: number): CardAction[] {
  if (card.kind === "manage") {
    return proposalState(card, now) === "pending"
      ? [
          ["run", "确认" + (card.actionName || "")],
          ["dismiss", "不用了"],
        ]
      : [];
  }
  if (card.kind === "metre-role-draft") {
    return card.state === "pending"
      ? [
          ["adopt", "采用"],
          ["reject", "不要"],
        ]
      : [];
  }
  if (card.kind !== "proposal" || proposalState(card, now) !== "pending") {
    return [];
  }
  return card.initiation === "offer"
    ? [
        ["start", "开新会话"],
        ["here", "就在这里做"],
      ]
    : [
        ["start", "开始"],
        ["dismiss", "不用了"],
      ];
}

const INLINE_MD = (text: string): string =>
  String(text)
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1");

/** Strips a Markdown report down to clean display text: no `##`, `**`, `` ` ``. */
export function plainMarkdown(text: string): string {
  return String(text || "")
    .split("\n")
    .map((line) =>
      INLINE_MD(
        line
          .replace(/^\s{0,3}#{1,6}\s+/, "")
          .replace(/^\s{0,3}>\s?/, "")
          .replace(/^\s*[-*+]\s+/, "· ")
          .replace(/^\s*(?:```|~~~).*$/, "")
          .replace(/^\s*\|?\s*:?-{3,}.*$/, ""),
      ),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface AnchorableMessage {
  ids?: readonly string[];
  at?: number;
}

/** Finds the thread message a card should scroll to: its anchor id, or the nearest by timestamp. */
export function chooseAnchor(card: SessionCard, messages: readonly AnchorableMessage[]): number {
  const id = card.anchor?.entryId;
  if (id) {
    const index = messages.findIndex((message) =>
      message.ids?.some(
        (value) => value === id || value === "msg:" + id || value === "message:" + id,
      ),
    );
    if (index >= 0) {
      return index;
    }
  }
  if (!Number.isFinite(Number(card.createdAt))) {
    return -1;
  }
  let nearest = -1;
  let distance = Infinity;
  messages.forEach((message, index) => {
    if (!Number.isFinite(message.at)) {
      return;
    }
    const delta = Math.abs((message.at as number) - Number(card.createdAt));
    if (delta < distance) {
      nearest = index;
      distance = delta;
    }
  });
  return nearest;
}

export interface HorizontalBounds {
  left: number;
  right: number;
  width: number;
}

export interface CardMeasure {
  left: number;
  width: number;
}

/**
 * Aligns a card to the assistant text column, without extending beyond the
 * composer. Falls back to the composer alone when there is no message yet
 * or the intersection with it is empty.
 */
export function cardMeasure(
  composer: HorizontalBounds | null,
  message: HorizontalBounds | null,
): CardMeasure | null {
  if (!composer || composer.width <= 0) {
    return null;
  }
  const left = message && message.width > 0 ? Math.max(composer.left, message.left) : composer.left;
  const right =
    message && message.width > 0 ? Math.min(composer.right, message.right) : composer.right;
  return right > left
    ? { left, width: right - left }
    : { left: composer.left, width: composer.width };
}

export interface ForkHistoryEntry {
  id?: string;
  messageId?: string;
  role?: string;
  timestamp?: number;
  __openclaw?: { id?: string };
}

/**
 * Resolves a rendered message DOM id ("msg:...") back to the real history
 * entry id, for forking a reply from that point. Only trusts a timestamp
 * match when it identifies exactly one history entry (the renderer pages
 * messages, so DOM index and history-array index can diverge).
 */
export function forkEntryId(messageId: string, history: readonly ForkHistoryEntry[] = []): string {
  const domId = String(messageId || "");
  if (!domId.startsWith("msg:") || !Array.isArray(history)) {
    return "";
  }
  const candidates = history.filter((item) => {
    const direct = [item?.id, item?.messageId].filter(
      (value): value is string => typeof value === "string" && Boolean(value),
    );
    if (direct.length) {
      return direct.some((value) => domId === "msg:" + value);
    }
    if (typeof item?.timestamp !== "number") {
      return false;
    }
    const prefix = `msg:${item.role || "unknown"}:${item.timestamp}:`;
    return domId.startsWith(prefix) && /^\d+$/.test(domId.slice(prefix.length));
  });
  const openclawId = candidates.length === 1 ? candidates[0]?.["__openclaw"]?.id : undefined;
  return typeof openclawId === "string" ? openclawId : "";
}
