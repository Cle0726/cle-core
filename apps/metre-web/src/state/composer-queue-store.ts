// Pure projection + mutation helpers for the Metre composer's "pending send"
// queue (migrated from `laolao-metre-queue.js`). No DOM, no globals, no
// third-party brand names — the host component owns rendering and calls
// these functions against its own typed queue snapshot.

export type QueueSendState = "steered" | "unconfirmed" | "failed" | undefined;

export interface ComposerQueueItem {
  readonly id: string;
  readonly text?: string;
  readonly message?: string;
  readonly sessionKey?: string;
  readonly kind?: "steered" | string;
  readonly sendState?: QueueSendState;
  readonly attachments?: readonly unknown[];
}

const STATE_LABEL: Readonly<Record<string, string>> = {
  steered: "确认追加中",
  unconfirmed: "送达待确认",
  failed: "发送失败",
};

/** Items belonging to the active session, in queue order. */
export function visibleQueueItems(
  items: readonly ComposerQueueItem[],
  activeSessionKey: string | null,
): readonly ComposerQueueItem[] {
  return items.filter(
    (item) => !item.sessionKey || !activeSessionKey || item.sessionKey === activeSessionKey,
  );
}

/** Flattened, whitespace-collapsed display text for one queue item. */
export function queueItemText(item: ComposerQueueItem): string {
  // JavaScript \s omits Unicode NEXT LINE (U+0085).
  const raw = String(item.text ?? item.message ?? "").replace(/[\s\u0085]+/g, " ").trim();
  const hasText = /[^\s\p{Default_Ignorable_Code_Point}]/u.test(raw);
  const count = item.attachments?.length ?? 0;
  if (!count) {
    return hasText ? raw : "（空）";
  }
  // Keep the attachment cue visible even when the caption is clipped.
  if (!hasText && count === 1) {
    return "（附件）";
  }
  return `（${count} 个附件）${hasText ? raw : ""}`;
}

/** Status pill label for an item, or empty string when it carries no tag. */
export function queueItemTag(item: ComposerQueueItem): string {
  const key = item.kind === "steered" ? "steered" : item.sendState;
  return key ? STATE_LABEL[key] ?? "" : "";
}

/** Keep the code-point budget, retreating to a whole grapheme before the ellipsis. */
export function clipQueueText(text: string, limit: number): string {
  let offset = 0;
  let remaining = Math.trunc(limit);
  for (const point of text) {
    if (remaining <= 0) {
      // A single over-budget grapheme produces only the ellipsis.
      const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
      return text.slice(0, segments.containing(offset)?.index ?? 0) + "…";
    }
    offset += point.length;
    remaining--;
  }
  return text;
}

export function queueItemInFlight(item: ComposerQueueItem | undefined): boolean {
  return item?.kind === "steered" || item?.sendState === "unconfirmed";
}

/**
 * Swap `id` with its neighbor in the given direction. Returns the same array
 * reference (by value equality, a new array) or `null` when the move is a
 * no-op (item missing, or already at the boundary).
 */
export function reorderQueue(
  items: readonly ComposerQueueItem[],
  id: string,
  direction: "up" | "down",
): readonly ComposerQueueItem[] | null {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) {
    return null;
  }
  const step = direction === "up" ? -1 : 1;
  let target = index + step;
  while (
    target >= 0 &&
    target < items.length &&
    items[target]?.sessionKey !== items[index]?.sessionKey
  ) {
    target += step;
  }
  if (queueItemInFlight(items[index]) || queueItemInFlight(items[target])) {
    return null;
  }
  if (target < 0 || target >= items.length) {
    return null;
  }
  const next = items.slice();
  const tmp = next[index]!;
  next[index] = next[target]!;
  next[target] = tmp;
  return next;
}

/** Remove `id` from the queue. Returns the same array when `id` is absent. */
export function removeFromQueue(
  items: readonly ComposerQueueItem[],
  id: string,
): readonly ComposerQueueItem[] {
  const next = items.filter((item) => item.id !== id);
  return next.length === items.length ? items : next;
}

export interface EditQueueResult {
  readonly items: readonly ComposerQueueItem[];
  readonly draftText: string;
}

/**
 * Pop `id` out of the queue and hand its text back to the composer draft.
 * Returns `null` when `id` is not present (nothing to edit).
 */
export function editQueueItem(
  items: readonly ComposerQueueItem[],
  id: string,
): EditQueueResult | null {
  const item = items.find((entry) => entry.id === id);
  if (!item) {
    return null;
  }
  return {
    items: removeFromQueue(items, id),
    draftText: String(item.text ?? item.message ?? ""),
  };
}

/** Whether the "steer now" action is available for an item (not mid-steer already). */
export function canSteerQueueItem(item: ComposerQueueItem): boolean {
  return !queueItemInFlight(item);
}
