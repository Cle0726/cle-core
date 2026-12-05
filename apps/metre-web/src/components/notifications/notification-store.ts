// Pure projection: lock-screen-safe notification center queue.
//
// K8-3 notifications slice (apps/metre-web/src/components/notifications/
// only). No DOM access, no gateway access, no third-party brand names.
// Covers three notification-worthy triggers per K8-3-FRONTEND-DESIGN.md
// §3.2 L242 (锁定期间预览卡与通知不泄露会话正文): task completion, approval
// prompts, and disconnect anomalies. A burst of the same (kind, threadId)
// signal dedupes/merges into one entry with a bumped count instead of
// growing the queue unboundedly; MAX_NOTIFICATIONS caps total size so a
// spamming thread can't grow the queue forever.

export type NotificationKind = "task_complete" | "approval_prompt" | "disconnect_anomaly";

export interface MetreNotification {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly threadId: string;
  readonly title: string;
  readonly summary: string;
  readonly createdAt: number;
  readonly read: boolean;
  /** How many times this (kind, threadId) signal has merged into this entry. */
  readonly count: number;
}

export interface NotificationState {
  readonly items: readonly MetreNotification[];
}

export const MAX_NOTIFICATIONS = 50;

export const EMPTY_NOTIFICATION_STATE: NotificationState = Object.freeze({ items: [] });

export interface EnqueueNotificationInput {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly threadId: string;
  readonly title: string;
  readonly summary: string;
  readonly createdAt: number;
}

function dedupeKey(kind: NotificationKind, threadId: string): string {
  return `${kind}|${threadId}`;
}

/**
 * Enqueues a new notification signal, merging into an existing entry for
 * the same (kind, threadId) pair if one is already queued -- the merged
 * entry moves to the front (most-recent-first), refreshes its displayed
 * text/timestamp, is marked unread again, and has its count bumped. This
 * is the only place queue growth happens, so MAX_NOTIFICATIONS truncation
 * lives here too.
 */
export function enqueueNotification(
  state: NotificationState,
  input: EnqueueNotificationInput,
): NotificationState {
  const key = dedupeKey(input.kind, input.threadId);
  const existingIndex = state.items.findIndex(
    (item) => dedupeKey(item.kind, item.threadId) === key,
  );
  if (existingIndex >= 0) {
    const existing = state.items[existingIndex]!;
    const merged: MetreNotification = {
      ...existing,
      title: input.title,
      summary: input.summary,
      createdAt: input.createdAt,
      read: false,
      count: existing.count + 1,
    };
    const rest = state.items.filter((_, index) => index !== existingIndex);
    return { items: truncate([merged, ...rest]) };
  }
  const fresh: MetreNotification = {
    id: input.id,
    kind: input.kind,
    threadId: input.threadId,
    title: input.title,
    summary: input.summary,
    createdAt: input.createdAt,
    read: false,
    count: 1,
  };
  return { items: truncate([fresh, ...state.items]) };
}

function truncate(items: readonly MetreNotification[]): readonly MetreNotification[] {
  return items.length > MAX_NOTIFICATIONS ? items.slice(0, MAX_NOTIFICATIONS) : items;
}

export function markNotificationRead(state: NotificationState, id: string): NotificationState {
  return {
    items: state.items.map((item) => (item.id === id ? { ...item, read: true } : item)),
  };
}

export function markAllNotificationsRead(state: NotificationState): NotificationState {
  return { items: state.items.map((item) => (item.read ? item : { ...item, read: true })) };
}

export function clearNotification(state: NotificationState, id: string): NotificationState {
  return { items: state.items.filter((item) => item.id !== id) };
}

export function clearAllNotifications(_state: NotificationState): NotificationState {
  return EMPTY_NOTIFICATION_STATE;
}

export function unreadNotificationCount(state: NotificationState): number {
  return state.items.reduce((count, item) => count + (item.read ? 0 : 1), 0);
}
