// Pure unit coverage for toast-queue-store.ts.

import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOAST_DURATION_MS,
  EMPTY_TOAST_QUEUE_STATE,
  MAX_CONCURRENT_TOASTS,
  dismissToast,
  enqueueToast,
  expireToasts,
  pauseToast,
  redactToastQueueForLock,
  remainingMs,
  resumeToast,
  type ToastQueueState,
} from "./toast-queue-store.ts";

describe("toast-queue-store", () => {
  describe("EMPTY_TOAST_QUEUE_STATE", () => {
    it("starts with no items", () => {
      expect(EMPTY_TOAST_QUEUE_STATE.items).toEqual([]);
    });
  });

  describe("enqueueToast", () => {
    it("adds a new item with computed expiresAt", () => {
      const state = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "已复制" }, 1000);

      expect(state.items).toHaveLength(1);
      expect(state.items[0]).toMatchObject({
        id: "t1",
        message: "已复制",
        kind: "info",
        createdAt: 1000,
        durationMs: DEFAULT_TOAST_DURATION_MS,
        expiresAt: 1000 + DEFAULT_TOAST_DURATION_MS,
        pausedAt: null,
      });
      expect(state.items[0]!.action).toBeUndefined();
    });

    it("honors an explicit kind, durationMs, and action", () => {
      const state = enqueueToast(
        EMPTY_TOAST_QUEUE_STATE,
        { id: "t1", message: "已归档", kind: "undo", durationMs: 6000, action: { label: "撤销", actionId: "undo-archive" } },
        1000,
      );

      expect(state.items[0]).toMatchObject({
        kind: "undo",
        durationMs: 6000,
        expiresAt: 7000,
        action: { label: "撤销", actionId: "undo-archive" },
      });
    });

    it("replaces an existing item with the same id instead of duplicating it", () => {
      const first = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "first" }, 1000);
      const second = enqueueToast(first, { id: "t1", message: "second" }, 2000);

      expect(second.items).toHaveLength(1);
      expect(second.items[0]).toMatchObject({ id: "t1", message: "second", createdAt: 2000 });
    });

    it("moves a refreshed item to the queue tail", () => {
      const s1 = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "a" }, 1000);
      const s2 = enqueueToast(s1, { id: "t2", message: "b" }, 1001);
      const s3 = enqueueToast(s2, { id: "t1", message: "a-refreshed" }, 1002);

      expect(s3.items.map((item) => item.id)).toEqual(["t2", "t1"]);
    });

    it("drops the first arrival once beyond MAX_CONCURRENT_TOASTS", () => {
      let state: ToastQueueState = EMPTY_TOAST_QUEUE_STATE;
      for (let i = 0; i < MAX_CONCURRENT_TOASTS; i += 1) {
        state = enqueueToast(state, { id: `t${i}`, message: `m${i}` }, 1000 + i);
      }
      state = enqueueToast(state, { id: "new", message: "newest" }, 1000 + MAX_CONCURRENT_TOASTS);

      expect(state.items).toHaveLength(MAX_CONCURRENT_TOASTS);
      expect(state.items.map((item) => item.id)).not.toContain("t0");
      expect(state.items.map((item) => item.id)).toContain("new");
    });

    it.each([
      { scenario: "the clock rolls back on arrival", times: [1000, 1001, 1002, 900] },
      { scenario: "an earlier arrival has a later timestamp", times: [1000, 500, 1002, 1003] },
      { scenario: "all timestamps tie", times: [1000, 1000, 1000, 1000] },
      { scenario: "several items arrive after rollback", times: [1000, 1001, 1002, 900, 901] },
    ])("preserves FIFO order when $scenario", ({ times }) => {
      let state: ToastQueueState = EMPTY_TOAST_QUEUE_STATE;
      const ids = times.map((_, index) => `t${index}`);
      for (const [index, now] of times.entries()) {
        state = enqueueToast(state, { id: ids[index]!, message: "new", durationMs: 2500 }, now);
      }

      expect(state.items.map((entry) => entry.id)).toEqual(ids.slice(-MAX_CONCURRENT_TOASTS));
      expect(state.items.at(-1)).toMatchObject({
        createdAt: times.at(-1),
        expiresAt: times.at(-1)! + 2500,
      });
    });

    it("counts a refreshed item as a new arrival after the clock rolls back", () => {
      const first = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "a", message: "old" }, 1000);
      const second = enqueueToast(first, { id: "b", message: "b" }, 1001);
      const full = enqueueToast(second, { id: "c", message: "c" }, 1002);
      const refreshed = enqueueToast(full, { id: "a", message: "updated" }, 900);
      const next = enqueueToast(refreshed, { id: "d", message: "d" }, 901);

      expect(next.items.map((entry) => entry.id)).toEqual(["c", "a", "d"]);
      expect(next.items[1]).toMatchObject({ message: "updated", createdAt: 900 });
    });
  });

  describe("dismissToast", () => {
    it("removes a matching item", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m" }, 1000);
      const state = dismissToast(enqueued, "t1");

      expect(state.items).toHaveLength(0);
    });

    it("returns the same reference when the id is not present", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m" }, 1000);
      const state = dismissToast(enqueued, "missing");

      expect(state).toBe(enqueued);
    });
  });

  describe("expireToasts", () => {
    it("removes items whose expiresAt has passed", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const state = expireToasts(enqueued, 1001);

      expect(state.items).toHaveLength(0);
    });

    it("keeps items not yet expired", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const state = expireToasts(enqueued, 999);

      expect(state.items).toHaveLength(1);
    });

    it("keeps a paused item even if its expiresAt has passed", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const paused = pauseToast(enqueued, "t1", 500);
      const state = expireToasts(paused, 5000);

      expect(state.items).toHaveLength(1);
    });

    it("returns the same reference when nothing expires", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const state = expireToasts(enqueued, 0);

      expect(state).toBe(enqueued);
    });
  });

  describe("pauseToast", () => {
    it("records pausedAt on the matching item", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const state = pauseToast(enqueued, "t1", 300);

      expect(state.items[0]!.pausedAt).toBe(300);
    });

    it("returns the same reference when the id is not present", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m" }, 0);
      const state = pauseToast(enqueued, "missing", 300);

      expect(state).toBe(enqueued);
    });

    it("returns the same reference when already paused", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m" }, 0);
      const paused = pauseToast(enqueued, "t1", 300);
      const state = pauseToast(paused, "t1", 400);

      expect(state).toBe(paused);
    });
  });

  describe("resumeToast", () => {
    it("re-derives expiresAt from the remaining time at pause", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const paused = pauseToast(enqueued, "t1", 300);
      const resumed = resumeToast(paused, "t1", 5000);

      // 700ms were remaining at pause time; resuming at 5000 should expire at 5700.
      expect(resumed.items[0]!.pausedAt).toBeNull();
      expect(resumed.items[0]!.expiresAt).toBe(5700);
    });

    it("returns the same reference when the id is not present", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m" }, 0);
      const state = resumeToast(enqueued, "missing", 300);

      expect(state).toBe(enqueued);
    });

    it("returns the same reference when not paused", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m" }, 0);
      const state = resumeToast(enqueued, "t1", 300);

      expect(state).toBe(enqueued);
    });
  });

  describe("remainingMs", () => {
    it("returns time left until expiresAt when not paused", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);

      expect(remainingMs(enqueued, "t1", 300)).toBe(700);
    });

    it("returns the frozen remaining time once paused, regardless of now", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);
      const paused = pauseToast(enqueued, "t1", 300);

      expect(remainingMs(paused, "t1", 9000)).toBe(700);
    });

    it("never returns a negative value", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "m", durationMs: 1000 }, 0);

      expect(remainingMs(enqueued, "t1", 9000)).toBe(0);
    });

    it("returns 0 when the id is not present", () => {
      expect(remainingMs(EMPTY_TOAST_QUEUE_STATE, "missing", 300)).toBe(0);
    });
  });

  describe("redactToastQueueForLock", () => {
    it("replaces message and action label while keeping other fields", () => {
      const enqueued = enqueueToast(
        EMPTY_TOAST_QUEUE_STATE,
        { id: "t1", message: "敏感会话内容", kind: "undo", action: { label: "撤销归档", actionId: "undo-archive" } },
        1000,
      );
      const redacted = redactToastQueueForLock(enqueued);

      expect(redacted.items[0]!.message).toBe("•••");
      expect(redacted.items[0]!.action).toEqual({ label: "•••", actionId: "undo-archive" });
      expect(redacted.items[0]!.id).toBe("t1");
      expect(redacted.items[0]!.kind).toBe("undo");
      expect(redacted.items[0]!.expiresAt).toBe(enqueued.items[0]!.expiresAt);
    });

    it("leaves items without an action untouched aside from the message", () => {
      const enqueued = enqueueToast(EMPTY_TOAST_QUEUE_STATE, { id: "t1", message: "敏感会话内容" }, 1000);
      const redacted = redactToastQueueForLock(enqueued);

      expect(redacted.items[0]!.action).toBeUndefined();
    });

    it("returns the same reference for an empty queue", () => {
      expect(redactToastQueueForLock(EMPTY_TOAST_QUEUE_STATE)).toBe(EMPTY_TOAST_QUEUE_STATE);
    });
  });
});
