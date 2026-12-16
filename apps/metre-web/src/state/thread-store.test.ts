import { describe, expect, it } from "vitest";
import {
  formatSessionReplaced,
  projectTurnItems,
  shouldStickToBottom,
  type ThreadTurnItem,
} from "./thread-store.ts";

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    sequence: 1,
    threadId: "t1",
    kind: "message.updated",
    payload: {},
    ...overrides,
  };
}

describe("projectTurnItems: ordering and passthrough", () => {
  it("sorts out-of-order envelopes by sequence", () => {
    const items = projectTurnItems([
      envelope({ sequence: 3 }),
      envelope({ sequence: 1 }),
      envelope({ sequence: 2 }),
    ]);
    expect(items.map((item) => item.sequence)).toEqual([1, 2, 3]);
  });

  it("passes an unrecognized kind through opaque, never interpreting it", () => {
    const items = projectTurnItems([envelope({ sequence: 5, kind: "some.future.kind", payload: { x: 1 } })]);
    expect(items).toHaveLength(1);
    const item = items[0] as ThreadTurnItem & { type: "event" };
    expect(item.type).toBe("event");
    expect(item.kind).toBe("some.future.kind");
    expect(item.envelope.payload).toEqual({ x: 1 });
  });

  it("drops envelopes that fail the shared validity guard", () => {
    const items = projectTurnItems([
      envelope({ sequence: 1 }),
      { sequence: 2, threadId: "", kind: "message.updated" }, // empty threadId: invalid
      { sequence: 0, threadId: "t1", kind: "message.updated" }, // sequence < 1: invalid
      "not-an-envelope",
      null,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.sequence).toBe(1);
  });

  it("gives every item a stable, kind-prefixed id", () => {
    const items = projectTurnItems([
      envelope({ sequence: 1, kind: "session_replaced", reason: "new_session" }),
      envelope({ sequence: 2, kind: "continuation_wake", payload: { jobId: "j1" } }),
      envelope({ sequence: 3, kind: "message.updated" }),
    ]);
    expect(items.map((item) => item.id)).toEqual(["sr-1", "cw-2", "ev-3"]);
  });

  it("collapses a duplicated sequence to one item, keeping the later occurrence (reconnect overlap)", () => {
    // A 30s disconnect/reconnect can transiently hand the projection an
    // overlapping window: a buffered live envelope for a sequence the
    // replay snapshot also covers. The timeline must still render exactly
    // one item per sequence, not two.
    const items = projectTurnItems([
      envelope({ sequence: 1, kind: "message.updated", payload: { text: "first-pass" } }),
      envelope({ sequence: 2, kind: "message.updated" }),
      envelope({ sequence: 1, kind: "message.updated", payload: { text: "reconciled" } }),
    ]);
    expect(items.map((item) => item.sequence)).toEqual([1, 2]);
    const first = items[0] as ThreadTurnItem & { type: "event" };
    expect(first.envelope.payload).toEqual({ text: "reconciled" });
  });
});

describe("projectTurnItems: session_replaced banner", () => {
  it.each([
    ["compaction", "压缩换记录", "上下文已压缩，已切换到新记录"],
    ["midnight_rollover", "跨天换记录", "跨过午夜节点，已自动切换到新记录"],
    ["new_session", "新会话记录", "已开启新会话，切换到新记录"],
  ] as const)("formats the %s reason with its own label and text", (reason, label, text) => {
    expect(formatSessionReplaced(reason)).toEqual({ label, text });
    const items = projectTurnItems([
      envelope({
        sequence: 1,
        kind: "session_replaced",
        reason,
        payload: { reason, previousSessionKey: "a", newSessionKey: "b" },
      }),
    ]);
    const item = items[0] as ThreadTurnItem & { type: "session_replaced" };
    expect(item.type).toBe("session_replaced");
    expect(item.reason).toBe(reason);
    expect(item.label).toBe(label);
    expect(item.text).toBe(text);
    expect(item.previousSessionKey).toBe("a");
    expect(item.newSessionKey).toBe("b");
  });

  it("falls back to generic copy for an unrecognized reason", () => {
    const items = projectTurnItems([
      envelope({ sequence: 1, kind: "session_replaced", reason: "mystery" }),
    ]);
    const item = items[0] as ThreadTurnItem & { type: "session_replaced" };
    expect(item.label).toBe("记录已切换");
    expect(item.text).toBe("会话记录已切换，已自动同步最新内容");
  });

  it("reads the reason from the payload when the envelope has no top-level reason", () => {
    const items = projectTurnItems([
      envelope({ sequence: 1, kind: "session_replaced", payload: { reason: "compaction" } }),
    ]);
    const item = items[0] as ThreadTurnItem & { type: "session_replaced" };
    expect(item.reason).toBe("compaction");
    expect(item.label).toBe("压缩换记录");
  });

  it("defaults session keys to null when the payload omits them", () => {
    const items = projectTurnItems([envelope({ sequence: 1, kind: "session_replaced", reason: "new_session" })]);
    const item = items[0] as ThreadTurnItem & { type: "session_replaced" };
    expect(item.previousSessionKey).toBeNull();
    expect(item.newSessionKey).toBeNull();
  });
});

describe("projectTurnItems: continuation_wake hint", () => {
  it("extracts jobId and detail from the payload", () => {
    const items = projectTurnItems([
      envelope({
        sequence: 1,
        kind: "continuation_wake",
        payload: { jobId: "job-1", detail: { exitCode: 0 }, startedAt: 10, endedAt: 20 },
      }),
    ]);
    const item = items[0] as ThreadTurnItem & { type: "continuation_wake" };
    expect(item.type).toBe("continuation_wake");
    expect(item.jobId).toBe("job-1");
    expect(item.detail).toEqual({ exitCode: 0 });
  });

  it("tolerates a missing or malformed payload", () => {
    const items = projectTurnItems([envelope({ sequence: 1, kind: "continuation_wake", payload: undefined })]);
    const item = items[0] as ThreadTurnItem & { type: "continuation_wake" };
    expect(item.jobId).toBeNull();
    expect(item.detail).toBeUndefined();
  });
});

describe("shouldStickToBottom", () => {
  it("never sticks once the user has deliberately scrolled up", () => {
    expect(
      shouldStickToBottom({
        wasAtBottom: true,
        isUserScrolledUp: true,
        previousItemCount: 5,
        nextItemCount: 6,
      }),
    ).toBe(false);
  });

  it("sticks when new items arrive while already at the bottom", () => {
    expect(
      shouldStickToBottom({
        wasAtBottom: true,
        isUserScrolledUp: false,
        previousItemCount: 5,
        nextItemCount: 6,
      }),
    ).toBe(true);
  });

  it("does not stick when new items arrive while not at the bottom", () => {
    expect(
      shouldStickToBottom({
        wasAtBottom: false,
        isUserScrolledUp: false,
        previousItemCount: 5,
        nextItemCount: 6,
      }),
    ).toBe(false);
  });

  it("preserves the prior bottom-anchor state when the item count does not grow", () => {
    expect(
      shouldStickToBottom({
        wasAtBottom: true,
        isUserScrolledUp: false,
        previousItemCount: 5,
        nextItemCount: 5,
      }),
    ).toBe(true);
    expect(
      shouldStickToBottom({
        wasAtBottom: false,
        isUserScrolledUp: false,
        previousItemCount: 5,
        nextItemCount: 3,
      }),
    ).toBe(false);
  });
});

describe("projectTurnItems: subagent folding", () => {
  it("keeps a local task distinct from a child session with the same identifier", () => {
    const event = { threadId: "parent", kind: "subagent.updated" };
    const items = projectTurnItems([
      { ...event, sequence: 1, payload: { id: "worker", status: "running" } },
      { ...event, sequence: 2, payload: { childSessionKey: "worker", status: "completed" } },
    ]);
    expect(items.map((item) => item.sequence)).toEqual([1, 2]);
  });

  it.each(["session_replaced", "session_closed"])(
    "keeps local task ids scoped to their parent record across %s",
    (kind) => {
      const update = (sequence: number, threadId: string, status: string) => ({
        sequence, threadId, kind: "subagent.updated", payload: { id: "task-1", status },
      });
      const items = projectTurnItems([
        update(1, "a", "completed"),
        update(2, "b", "running"),
        { sequence: 3, threadId: "a", kind, payload: {} },
        update(4, "a", "running"),
        update(5, "b", "completed"),
      ]);
      expect(items.map((item) => item.sequence)).toEqual([1, 5, 3, 4]);
    },
  );

  const T = "agent:metre:main";
  it("folds subagent.* events of one child (grouped by id) into a single card", () => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "subagent.updated", payload: { childThreadId: "c1", title: "日志排查", status: "running" } },
      { sequence: 2, threadId: T, kind: "session_replaced", reason: "new_session", payload: {} },
      { sequence: 3, threadId: T, kind: "subagent.updated", payload: { id: "c1", childThreadId: "c1", status: "completed", summary: "完成" } },
      { sequence: 4, threadId: T, kind: "subagent.updated", payload: { childThreadId: "c2", status: "running" } },
    ]);
    expect(items.map((i) => i.id)).toEqual(["ev-3", "sr-2", "ev-4"]);
    const first = items[0];
    expect(first?.type).toBe("event");
    if (first?.type === "event") {
      expect(first.foldKey).toBe("c1");
      expect(first.envelope.payload).toMatchObject({ title: "日志排查", status: "completed", summary: "完成" });
    }
  });

  it("groups by payload id without exposing a toolu_ id as a navigable session", () => {
    const items = projectTurnItems([
      { sequence: 1, threadId: T, kind: "subagent.updated", payload: { id: "toolu_01", status: "running" } },
      { sequence: 2, threadId: T, kind: "subagent.updated", payload: { id: "toolu_01", status: "completed" } },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "event", foldKey: "toolu_01" });
  });
});
