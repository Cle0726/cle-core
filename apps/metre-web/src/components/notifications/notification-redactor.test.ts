import { describe, expect, it } from "vitest";
import type { MetreNotification } from "./notification-store.ts";
import { redactNotification, redactNotifications } from "./notification-redactor.ts";

function makeNotification(overrides: Partial<MetreNotification> = {}): MetreNotification {
  return {
    id: "n1",
    kind: "task_complete",
    threadId: "t1",
    title: "secret session title",
    summary: "secret session summary",
    createdAt: 1000,
    read: false,
    count: 1,
    ...overrides,
  };
}

describe("redactNotification", () => {
  it("passes content through unchanged, same reference, when unlocked", () => {
    const notification = makeNotification();
    const result = redactNotification(notification, { locked: false });
    expect(result).toBe(notification);
  });

  it("replaces title and summary with the fixed placeholder when locked", () => {
    const result = redactNotification(makeNotification(), { locked: true });
    expect(result.title).not.toContain("secret");
    expect(result.summary).not.toContain("secret");
  });

  it("never leaks the original title or summary as a substring when locked", () => {
    const notification = makeNotification({
      title: "UNIQUE_MARKER_TITLE_12345",
      summary: "UNIQUE_MARKER_SUMMARY_67890",
    });
    const result = redactNotification(notification, { locked: true });
    expect(result.title.includes("UNIQUE_MARKER_TITLE_12345")).toBe(false);
    expect(result.summary.includes("UNIQUE_MARKER_SUMMARY_67890")).toBe(false);
  });

  it("redacts every kind uniformly -- there is no non-sensitive escape hatch", () => {
    for (const kind of ["task_complete", "approval_prompt", "disconnect_anomaly"] as const) {
      const result = redactNotification(makeNotification({ kind, title: "leak-me" }), { locked: true });
      expect(result.title).not.toBe("leak-me");
    }
  });

  it("preserves id, kind, threadId, createdAt, read, and count through redaction", () => {
    const notification = makeNotification({
      id: "xyz",
      kind: "approval_prompt",
      threadId: "t9",
      createdAt: 42,
      read: true,
      count: 3,
    });
    const result = redactNotification(notification, { locked: true });
    expect(result.id).toBe("xyz");
    expect(result.kind).toBe("approval_prompt");
    expect(result.threadId).toBe("t9");
    expect(result.createdAt).toBe(42);
    expect(result.read).toBe(true);
    expect(result.count).toBe(3);
  });
});

describe("redactNotifications", () => {
  it("returns the same list reference when unlocked", () => {
    const list = [makeNotification({ id: "a" }), makeNotification({ id: "b" })];
    expect(redactNotifications(list, { locked: false })).toBe(list);
  });

  it("maps every item through redactNotification, preserving order, when locked", () => {
    const list = [
      makeNotification({ id: "a", title: "first-secret" }),
      makeNotification({ id: "b", title: "second-secret" }),
    ];
    const result = redactNotifications(list, { locked: true });
    expect(result.map((item) => item.id)).toEqual(["a", "b"]);
    for (const item of result) {
      expect(item.title.includes("secret")).toBe(false);
    }
  });

  it("returns an empty array for an empty list regardless of lock state", () => {
    expect(redactNotifications([], { locked: true })).toEqual([]);
    expect(redactNotifications([], { locked: false })).toEqual([]);
  });
});
