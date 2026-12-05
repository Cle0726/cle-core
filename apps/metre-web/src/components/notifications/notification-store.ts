// Pure projection: incoming notification events -> deduped, trimmed,
// ordered queue with unread tracking.
//
// K8-3 lock-screen notification center (apps/metre-web/src/components/
// notifications/ only). No DOM access, no gateway access, no third-party
// brand names. The queue is capped at MAX_NOTIFICATIONS, retaining the
// newest entries; a repeated id replaces the earlier entry in place (same
// position) rather than appending a duplicate or re-ordering it, so a
// fast-updating notification (e.g. a progress counter) never thrashes list
// order or unread count. Unread count always tracks items whose `read`
// flag is false -- it is derived, never stored independently, so it can
// never drift out of sync with the item list.

export interface NotificationItem {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly createdAt: number;
  readonly read: boolean;
  /** Whether `title`/`body` contain session content that must be redacted while locked. */
  readonly sensitive: boolean;
}

export interface NotificationQueueState {
  readonly items: readonly NotificationItem[];
  readonly unreadCount: number;
}

export const MAX_NOTIFICATIONS = 50;

export const EMPTY_NOTIFICATION_QUEUE: NotificationQueueState = Object.freeze({
  items: Object.freeze([]),
  unreadCount: 0,
});

function computeUnreadCount(items: readonly NotificationItem[]): number {
  return items.reduce((count, item) => (item.read ? count : count + 1), 0);
}

/**
 * Enqueues a notification. A repeated id replaces the earlier entry in
 * place (same index) instead of appending a duplicate or moving it to the
 * front. A brand-new id is appended at the end (newest-last); once the
 * queue exceeds MAX_NOTIFICATIONS it is trimmed from the front (oldest
 * dropped first).
 */
export function enqueueNotification(
  state: NotificationQueueState,
  item: NotificationItem,
): NotificationQueueState {
  const existingIndex = state.items.findIndex((existing) => existing.id === item.id);
  let nextItems: readonly NotificationItem[];
  if (existingIndex >= 0) {
    nextItems = state.items.map((existing, index) => (index === existingIndex ? item : existing));
  } else {
    const appended = [...state.items, item];
    nextItems =
      appended.length > MAX_NOTIFICATIONS
        ? appended.slice(appended.length - MAX_NOTIFICATIONS)
        : appended;
  }
  return { items: nextItems, unreadCount: computeUnreadCount(nextItems) };
}

/** Marks a single item read. Returns the same state reference when there is nothing to change. */
export function markNotificationRead(
  state: NotificationQueueState,
  id: string,
): NotificationQueueState {
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id === id && !item.read) {
      changed = true;
      return { ...item, read: true };
    }
    return item;
  });
  if (!changed) {
    return state;
  }
  return { items: nextItems, unreadCount: computeUnreadCount(nextItems) };
}

/** Marks every item read. Returns the same state reference when already fully read. */
export function markAllNotificationsRead(state: NotificationQueueState): NotificationQueueState {
  if (state.unreadCount === 0) {
    return state;
  }
  const nextItems = state.items.map((item) => (item.read ? item : { ...item, read: true }));
  return { items: nextItems, unreadCount: 0 };
}

/** Removes an item by id. Returns the same state reference when the id is not present. */
export function dismissNotification(
  state: NotificationQueueState,
  id: string,
): NotificationQueueState {
  const nextItems = state.items.filter((item) => item.id !== id);
  if (nextItems.length === state.items.length) {
    return state;
  }
  return { items: nextItems, unreadCount: computeUnreadCount(nextItems) };
}

export function clearNotifications(): NotificationQueueState {
  return EMPTY_NOTIFICATION_QUEUE;
}
