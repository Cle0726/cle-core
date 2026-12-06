import { describe, expect, it } from "vitest";
import {
  clearAllNotifications,
  clearNotification,
  EMPTY_NOTIFICATION_STATE,
  enqueueNotification,
  markAllNotificationsRead,
  markNotificationRead,
  MAX_NOTIFICATIONS,
  unreadNotificationCount,
  type EnqueueNotificationInput,
  type NotificationState,
} from "./notification-store.ts";

function makeInput(overrides: Partial<EnqueueNotificationInput> = {}): EnqueueNotificationInput {
  return {
    id: "n1",
    kind: "task_complete",
    threadId: "t1",
    title: "title",
    summary: "summary",
    createdAt: 1000,
    ...overrides,
  };
}

describe("EMPTY_NOTIFICATION_STATE", () => {
  it("starts with no items", () => {
    expect(EMPTY_NOTIFICATION_STATE).toEqual({ items: [] });
  });
});

describe("enqueueNotification", () => {
  it("enqueues a fresh item at the front, unread with count 1", () => {
    const next = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput());
    expect(next.items).toHaveLength(1);
    expect(next.items[0]).toMatchObject({ id: "n1", read: false, count: 1 });
  });

  it("merges a repeated (kind, threadId) pair into one entry at the front with an incremented count", () => {
    const first = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ id: "n1", title: "first" }));
    const withSecondThread = enqueueNotification(
      first,
      makeInput({ id: "n2", threadId: "t2", title: "other" }),
    );
    const merged = enqueueNotification(
      withSecondThread,
      makeInput({ id: "n3", threadId: "t1", title: "second" }),
    );
    expect(merged.items).toHaveLength(2);
    expect(merged.items[0]?.threadId).toBe("t1");
    expect(merged.items[0]?.title).toBe("second");
    expect(merged.items[0]?.count).toBe(2);
  });

  it("treats the same kind on a different threadId as a separate entry", () => {
    const first = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ threadId: "t1" }));
    const next = enqueueNotification(first, makeInput({ id: "n2", threadId: "t2" }));
    expect(next.items).toHaveLength(2);
  });

  it("treats a different kind on the same threadId as a separate entry", () => {
    const first = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ kind: "task_complete" }));
    const next = enqueueNotification(first, makeInput({ id: "n2", kind: "approval_prompt" }));
    expect(next.items).toHaveLength(2);
  });

  it("merging refreshes title, summary, createdAt, and marks the entry unread again", () => {
    const first = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ createdAt: 1 }));
    const read = markNotificationRead(first, "n1");
    const merged = enqueueNotification(
      read,
      makeInput({ id: "n1-again", title: "new title", summary: "new summary", createdAt: 2 }),
    );
    expect(merged.items[0]).toMatchObject({
      title: "new title",
      summary: "new summary",
      createdAt: 2,
      read: false,
      count: 2,
    });
  });

  it("truncates at MAX_NOTIFICATIONS, keeping the newest entries at the front", () => {
    let state: NotificationState = EMPTY_NOTIFICATION_STATE;
    for (let i = 0; i < MAX_NOTIFICATIONS + 5; i += 1) {
      state = enqueueNotification(state, makeInput({ id: `n${i}`, threadId: `t${i}`, createdAt: i }));
    }
    expect(state.items).toHaveLength(MAX_NOTIFICATIONS);
    expect(state.items[0]?.id).toBe(`n${MAX_NOTIFICATIONS + 4}`);
    expect(state.items.at(-1)?.id).toBe("n5");
  });
});

describe("markNotificationRead", () => {
  it("marks the matching item read and leaves others untouched", () => {
    const state = enqueueNotification(
      enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ id: "n1", threadId: "t1" })),
      makeInput({ id: "n2", threadId: "t2" }),
    );
    const next = markNotificationRead(state, "n1");
    expect(next.items.find((item) => item.id === "n1")?.read).toBe(true);
    expect(next.items.find((item) => item.id === "n2")?.read).toBe(false);
  });

  it("is a no-op when the id is not present", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput());
    const next = markNotificationRead(state, "missing");
    expect(next.items).toEqual(state.items);
  });
});

describe("markAllNotificationsRead", () => {
  it("marks every item read", () => {
    const state = enqueueNotification(
      enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ id: "n1", threadId: "t1" })),
      makeInput({ id: "n2", threadId: "t2" }),
    );
    const next = markAllNotificationsRead(state);
    expect(next.items.every((item) => item.read)).toBe(true);
  });
});

describe("clearNotification", () => {
  it("removes the matching item and leaves the rest", () => {
    const state = enqueueNotification(
      enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ id: "n1", threadId: "t1" })),
      makeInput({ id: "n2", threadId: "t2" }),
    );
    const next = clearNotification(state, "n1");
    expect(next.items.map((item) => item.id)).toEqual(["n2"]);
  });

  it("is a no-op when the id is not present", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput());
    const next = clearNotification(state, "missing");
    expect(next.items).toEqual(state.items);
  });
});

describe("clearAllNotifications", () => {
  it("returns the empty state regardless of input", () => {
    const state = enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput());
    expect(clearAllNotifications(state)).toEqual(EMPTY_NOTIFICATION_STATE);
  });
});

describe("unreadNotificationCount", () => {
  it("is zero for the empty state", () => {
    expect(unreadNotificationCount(EMPTY_NOTIFICATION_STATE)).toBe(0);
  });

  it("counts only unread items", () => {
    const state = enqueueNotification(
      enqueueNotification(EMPTY_NOTIFICATION_STATE, makeInput({ id: "n1", threadId: "t1" })),
      makeInput({ id: "n2", threadId: "t2" }),
    );
    expect(unreadNotificationCount(state)).toBe(2);
    const afterRead = markNotificationRead(state, "n1");
    expect(unreadNotificationCount(afterRead)).toBe(1);
  });
});
