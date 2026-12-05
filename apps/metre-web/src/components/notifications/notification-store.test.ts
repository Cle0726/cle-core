import { describe, expect, it } from "vitest";
import {
  clearNotifications,
  dismissNotification,
  EMPTY_NOTIFICATION_QUEUE,
  enqueueNotification,
  markAllNotificationsRead,
  markNotificationRead,
  MAX_NOTIFICATIONS,
  type NotificationItem,
  type NotificationQueueState,
} from "./notification-store.ts";

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: "n1",
    title: "title",
    body: "body",
    createdAt: 1000,
    read: false,
    sensitive: true,
    ...overrides,
  };
}

describe("EMPTY_NOTIFICATION_QUEUE", () => {
  it("starts empty with zero unread", () => {
    expect(EMPTY_NOTIFICATION_QUEUE).toEqual({ items: [], unreadCount: 0 });
  });
});

describe("enqueueNotification", () => {
  it("appends a new item and increments unread count", () => {
    const next = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem());
    expect(next.items).toEqual([makeItem()]);
    expect(next.unreadCount).toBe(1);
  });

  it("does not increment unread count for an already-read item", () => {
    const next = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ read: true }));
    expect(next.unreadCount).toBe(0);
  });

  it("replaces a repeated id in place rather than appending a duplicate", () => {
    const first = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a", title: "old" }));
    const withSecond = enqueueNotification(first, makeItem({ id: "b", title: "middle" }));
    const updated = enqueueNotification(withSecond, makeItem({ id: "a", title: "new" }));
    expect(updated.items.map((item) => item.id)).toEqual(["a", "b"]);
    expect(updated.items[0]?.title).toBe("new");
  });

  it("replacing a repeated id recomputes unread count instead of double counting", () => {
    const first = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a", read: false }));
    const updated = enqueueNotification(first, makeItem({ id: "a", read: true }));
    expect(updated.unreadCount).toBe(0);
    expect(updated.items).toHaveLength(1);
  });

  it("trims from the front once MAX_NOTIFICATIONS is exceeded, keeping the newest", () => {
    let state: NotificationQueueState = EMPTY_NOTIFICATION_QUEUE;
    for (let i = 0; i < MAX_NOTIFICATIONS + 5; i += 1) {
      state = enqueueNotification(state, makeItem({ id: `n${i}`, createdAt: i }));
    }
    expect(state.items).toHaveLength(MAX_NOTIFICATIONS);
    expect(state.items[0]?.id).toBe("n5");
    expect(state.items.at(-1)?.id).toBe(`n${MAX_NOTIFICATIONS + 4}`);
  });
});

describe("markNotificationRead", () => {
  it("marks the matching item read and decrements unread count", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a" }));
    const next = markNotificationRead(state, "a");
    expect(next.items[0]?.read).toBe(true);
    expect(next.unreadCount).toBe(0);
  });

  it("returns the same state reference when the id is already read", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a", read: true }));
    const next = markNotificationRead(state, "a");
    expect(next).toBe(state);
  });

  it("returns the same state reference when the id is not present", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a" }));
    const next = markNotificationRead(state, "missing");
    expect(next).toBe(state);
  });

  it("leaves other items untouched", () => {
    const state = enqueueNotification(
      enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a" })),
      makeItem({ id: "b" }),
    );
    const next = markNotificationRead(state, "a");
    expect(next.items.find((item) => item.id === "b")?.read).toBe(false);
    expect(next.unreadCount).toBe(1);
  });
});

describe("markAllNotificationsRead", () => {
  it("marks every item read and zeroes unread count", () => {
    const state = enqueueNotification(
      enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a" })),
      makeItem({ id: "b" }),
    );
    const next = markAllNotificationsRead(state);
    expect(next.items.every((item) => item.read)).toBe(true);
    expect(next.unreadCount).toBe(0);
  });

  it("returns the same state reference when already fully read", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ read: true }));
    const next = markAllNotificationsRead(state);
    expect(next).toBe(state);
  });
});

describe("dismissNotification", () => {
  it("removes the matching item and recomputes unread count", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a" }));
    const next = dismissNotification(state, "a");
    expect(next.items).toHaveLength(0);
    expect(next.unreadCount).toBe(0);
  });

  it("returns the same state reference when the id is not present", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_QUEUE, makeItem({ id: "a" }));
    const next = dismissNotification(state, "missing");
    expect(next).toBe(state);
  });
});

describe("clearNotifications", () => {
  it("returns the empty queue", () => {
    expect(clearNotifications()).toEqual(EMPTY_NOTIFICATION_QUEUE);
  });
});
