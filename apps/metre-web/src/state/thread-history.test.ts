import { describe, expect, it } from "vitest";
import { createThreadEventStore } from "../../../../src/gateway/thread-events.js";
import type { ChatHistoryMessage } from "../transport/chat-history-client.js";
import { projectTurnItems, type ThreadTurnItem } from "./thread-store.js";
import {
  mergeThreadTimeline,
  ThreadHistoryState,
  type OptimisticUserMessage,
} from "./thread-history.js";

const THREAD_ID = "agent:metre:s1";

function historyMsg(overrides: Partial<ChatHistoryMessage> & Pick<ChatHistoryMessage, "role" | "text">): ChatHistoryMessage {
  return {
    messageId: null,
    idempotencyKey: null,
    runId: null,
    timestamp: null,
    raw: {},
    ...overrides,
  };
}

function liveItemsFrom(envelopes: readonly Record<string, unknown>[]): readonly ThreadTurnItem[] {
  return projectTurnItems(
    envelopes.map((ev, index) => ({
      sequence: index + 1,
      threadId: THREAD_ID,
      ...ev,
    })),
  );
}

function itemSummary(item: ThreadTurnItem): string {
  if (item.type !== "event") {
    return item.type;
  }
  const payload = item.envelope.payload as Record<string, unknown> | undefined;
  const text = typeof payload?.text === "string" ? payload.text : "";
  const optimistic = payload?.optimistic === true ? ":opt" : "";
  return `${item.kind}:${text}${optimistic}`;
}

describe("mergeThreadTimeline: old session history + live event stream", () => {
  it("matches CR-only history to live line breaks without rewriting the displayed text", () => {
    const history = [historyMsg({ role: "assistant", text: "甲\r乙\r\n丙", timestamp: 1000 })];
    const liveItems = liveItemsFrom([
      { kind: "assistant_message", at: 1000, payload: { text: "甲\n乙\r\n丙" } },
    ]);
    const items = mergeThreadTimeline({ threadId: THREAD_ID, history, liveItems, optimistic: [] });
    expect(items.map(itemSummary)).toEqual(["assistant_message:甲\n乙\r\n丙"]);
  });

  it("renders persisted history turns in order when replay is empty", () => {
    const items = mergeThreadTimeline({
      threadId: THREAD_ID,
      history: [
        historyMsg({ messageId: "m1", role: "user", text: "之前的问题", timestamp: 1000 }),
        historyMsg({ messageId: "m2", role: "assistant", text: "之前的回答", timestamp: 2000 }),
      ],
      liveItems: [],
      optimistic: [],
    });

    expect(items.map(itemSummary)).toEqual([
      "user_message:之前的问题",
      "assistant_message:之前的回答",
    ]);
  });

  it("deduplicates overlapping history and live items by messageId and preserves tool calls in order", () => {
    const history = [
      historyMsg({ messageId: "m1", role: "user", text: "第一问", timestamp: 1000 }),
      historyMsg({ messageId: "m2", role: "assistant", text: "第一答", timestamp: 2000 }),
      historyMsg({ messageId: "m3", role: "user", text: "第二问", timestamp: 3000 }),
      historyMsg({ messageId: "m4", role: "assistant", text: "第二答", timestamp: 4000 }),
    ];
    const liveItems = liveItemsFrom([
      { sequence: 1, kind: "user_message", at: 3000, payload: { role: "user", text: "第二问", messageId: "m3" } },
      { sequence: 2, kind: "tool_call", at: 3500, payload: { name: "read_file" } },
      { sequence: 3, kind: "assistant_message", at: 4000, payload: { role: "assistant", text: "第二答", messageId: "m4" } },
    ]);

    const items = mergeThreadTimeline({ threadId: THREAD_ID, history, liveItems, optimistic: [] });
    expect(items.map(itemSummary)).toEqual([
      "user_message:第一问",
      "assistant_message:第一答",
      "user_message:第二问",
      "tool_call:",
      "assistant_message:第二答",
    ]);
  });

  it("retains both accepted same-text sends when replay no longer contains the first one", () => {
    const store = createThreadEventStore();
    const text = "继续";
    const accept = (runId: string, at: number) =>
      store.append(
        THREAD_ID, "user_message", { role: "user", text, messageId: `${runId}:user` },
        { commandId: runId, at },
      );
    accept("first", 1000);
    for (let i = 0; i < 128; i++) {
      store.append(THREAD_ID, "fixture.tick", null, { at: 2000 + i });
    }
    const last = accept("second", 3000);
    const replay = store.replayAfter(THREAD_ID).events;
    expect(replay).toHaveLength(128);
    expect(replay[0]?.sequence).toBe(3);
    const liveItems = projectTurnItems(replay);
    const history = [historyMsg({ role: "user", text, timestamp: 1000, idempotencyKey: "first:user" })];
    const timeline = mergeThreadTimeline({ threadId: THREAD_ID, history, liveItems, optimistic: [] });
    const userRows = timeline.filter((item) => item.type === "event" && item.kind === "user_message");
    expect(userRows.map((item) => [item.sequence, itemSummary(item)])).toEqual([
      [0, "user_message:继续"],
      [last.sequence, "user_message:继续"],
    ]);
    expect(timeline.slice(1)).toEqual(liveItems);
  });

  it.each([
    ["same canonical send", { idempotencyKey: "current:user" }, "current", "current:user"],
    ["only an unrelated history message ID", { messageId: "server:user" }, "current", "current:user"],
    ["no historical identity", {}, "current", "current:user"],
    ["no identifiers", {}, undefined, undefined],
    ["an uncorroborated live message ID", { idempotencyKey: "older:user" }, undefined, "current:user"],
    ["an ordinary live message ID", { idempotencyKey: "older:user" }, "current", "server-generated"],
    ["an ordinary history idempotency key", { idempotencyKey: "legacy" }, "current", "current:user"],
  ] as const)("preserves deduplication with %s", (_name, historyIds, commandId, messageId) => {
    const history = [historyMsg({ role: "user", text: "继续", timestamp: 1000, ...historyIds })];
    const liveItems = liveItemsFrom([
      { kind: "user_message", at: 1100, commandId, payload: { role: "user", text: "继续", messageId } },
    ]);
    expect(mergeThreadTimeline({ threadId: THREAD_ID, history, liveItems, optimistic: [] })).toEqual(liveItems);
  });

  it("interleaves history user messages between live assistant replies when K1 user_message is absent", () => {
    const history = [
      historyMsg({ role: "user", text: "问1", timestamp: 1000 }),
      historyMsg({ role: "assistant", text: "答1", timestamp: 2000 }),
      historyMsg({ role: "user", text: "问2", timestamp: 3000 }),
      historyMsg({ role: "assistant", text: "答2", timestamp: 4000 }),
    ];
    // Pre-K1 kernel: only assistant replies and tool calls appear in thread.event replay.
    const liveItems = liveItemsFrom([
      { sequence: 1, kind: "assistant_message", at: 2000, payload: { role: "assistant", text: "答1" } },
      { sequence: 2, kind: "tool_call", at: 3500, payload: { name: "grep" } },
      { sequence: 3, kind: "assistant_message", at: 4000, payload: { role: "assistant", text: "答2" } },
    ]);

    const items = mergeThreadTimeline({ threadId: THREAD_ID, history, liveItems, optimistic: [] });
    expect(items.map(itemSummary)).toEqual([
      "user_message:问1",
      "assistant_message:答1",
      "user_message:问2",
      "tool_call:",
      "assistant_message:答2",
    ]);
  });

  it("matches repeated identical short messages to the closest/latest turn rather than deduplicating an earlier turn", () => {
    const history = [
      historyMsg({ role: "user", text: "继续", timestamp: 1000 }),
      historyMsg({ role: "assistant", text: "第一段", timestamp: 2000 }),
      historyMsg({ role: "user", text: "继续", timestamp: 5000 }),
      historyMsg({ role: "assistant", text: "第二段", timestamp: 6000 }),
    ];
    // Replay window only contains the latest turn.
    const liveItems = liveItemsFrom([
      { sequence: 10, kind: "user_message", at: 5000, payload: { role: "user", text: "继续" } },
      { sequence: 11, kind: "assistant_message", at: 6000, payload: { role: "assistant", text: "第二段" } },
    ]);

    const items = mergeThreadTimeline({ threadId: THREAD_ID, history, liveItems, optimistic: [] });
    expect(items.map(itemSummary)).toEqual([
      "user_message:继续",
      "assistant_message:第一段",
      "user_message:继续",
      "assistant_message:第二段",
    ]);
  });
});

describe("mergeThreadTimeline: optimistic user echo (with and without K1 user_message)", () => {
  it("shows optimistic echo immediately and replaces it once K1 user_message arrives (by idempotencyKey)", () => {
    const opt: OptimisticUserMessage = {
      localId: "opt-1",
      threadId: THREAD_ID,
      text: "你好",
      createdAt: 10_000,
      idempotencyKey: "idem-abc",
      afterSequence: 0,
      historyIndexFloor: 0,
    };

    const beforeEcho = mergeThreadTimeline({
      threadId: THREAD_ID,
      history: [],
      liveItems: [],
      optimistic: [opt],
    });
    expect(beforeEcho.map(itemSummary)).toEqual(["user_message:你好:opt"]);

    const liveWithK1 = liveItemsFrom([
      {
        sequence: 1,
        kind: "user_message",
        commandId: "idem-abc",
        at: 10_050,
        payload: { role: "user", text: "你好", messageId: "srv-msg-1" },
      },
    ]);
    const afterK1 = mergeThreadTimeline({
      threadId: THREAD_ID,
      history: [],
      liveItems: liveWithK1,
      optimistic: [opt],
    });
    expect(afterK1.map(itemSummary)).toEqual(["user_message:你好"]);
    expect(afterK1[0]?.sequence).toBe(1);
  });

  it("replaces optimistic echo when K1 user_message uses a server-generated messageId without echoing idempotencyKey", () => {
    const opt: OptimisticUserMessage = {
      localId: "opt-2",
      threadId: THREAD_ID,
      text: "检查构建状态",
      createdAt: 20_000,
      idempotencyKey: "client-idem-99",
      afterSequence: 2,
      historyIndexFloor: 0,
    };
    const liveWithK1 = liveItemsFrom([
      { sequence: 1, kind: "user_message", payload: { role: "user", text: "检查构建状态", messageId: "old-1" } },
      { sequence: 2, kind: "assistant_message", payload: { role: "assistant", text: "旧结果" } },
      { sequence: 3, kind: "user_message", payload: { role: "user", text: "检查构建状态", messageId: "new-3" } },
    ]);

    const merged = mergeThreadTimeline({
      threadId: THREAD_ID,
      history: [],
      liveItems: liveWithK1,
      optimistic: [opt],
    });
    expect(merged.map(itemSummary)).toEqual([
      "user_message:检查构建状态",
      "assistant_message:旧结果",
      "user_message:检查构建状态",
    ]);
  });

  it("keeps optimistic echo ABOVE the assistant reply without K1, then deduplicates once chat.history refreshes", () => {
    let nowMs = 50_000;
    const state = new ThreadHistoryState({ now: () => nowMs });
    state.setHistory(THREAD_ID, [
      historyMsg({ messageId: "h1", role: "user", text: "旧问题", timestamp: 10_000 }),
      historyMsg({ messageId: "h2", role: "assistant", text: "旧回答", timestamp: 11_000 }),
    ]);

    // User sends a new message when stream has no live events yet (afterSequence = 0).
    state.addOptimisticUserMessage(THREAD_ID, "新问题", { idempotencyKey: "idem-new", afterSequence: 0 });
    expect(state.project(THREAD_ID, []).map(itemSummary)).toEqual([
      "user_message:旧问题",
      "assistant_message:旧回答",
      "user_message:新问题:opt",
    ]);

    // Pre-K1 kernel streams assistant reply without emitting user_message.
    const liveReply = liveItemsFrom([
      { sequence: 1, kind: "assistant_message", at: 50_500, payload: { role: "assistant", text: "新回答" } },
    ]);
    state.pruneConfirmed(THREAD_ID, liveReply);
    expect(state.project(THREAD_ID, liveReply).map(itemSummary)).toEqual([
      "user_message:旧问题",
      "assistant_message:旧回答",
      "user_message:新问题:opt",
      "assistant_message:新回答",
    ]);

    // Reconnect refreshes chat.history with persisted user + assistant turns.
    nowMs = 80_000;
    state.setHistory(THREAD_ID, [
      historyMsg({ messageId: "h1", role: "user", text: "旧问题", timestamp: 10_000 }),
      historyMsg({ messageId: "h2", role: "assistant", text: "旧回答", timestamp: 11_000 }),
      historyMsg({ messageId: "h3", role: "user", text: "新问题", timestamp: 50_050 }),
      historyMsg({ messageId: "h4", role: "assistant", text: "新回答", timestamp: 50_500 }),
    ]);
    state.pruneConfirmed(THREAD_ID, liveReply);
    expect(state.project(THREAD_ID, liveReply).map(itemSummary)).toEqual([
      "user_message:旧问题",
      "assistant_message:旧回答",
      "user_message:新问题",
      "assistant_message:新回答",
    ]);
  });

  it("does not drop a second identical optimistic message because of an earlier turn already paired with live events", () => {
    let nowMs = 100_000;
    const state = new ThreadHistoryState({ now: () => nowMs });

    // Turn 1: user sends "继续", confirmed by K1 live event (history not yet reloaded).
    state.addOptimisticUserMessage(THREAD_ID, "继续", { idempotencyKey: "idem-1", afterSequence: 0 });
    const liveTurn1 = liveItemsFrom([
      { sequence: 1, kind: "user_message", at: 100_010, payload: { role: "user", text: "继续", messageId: "m1" } },
      { sequence: 2, kind: "assistant_message", at: 100_500, payload: { role: "assistant", text: "段1" } },
    ]);
    state.pruneConfirmed(THREAD_ID, liveTurn1);

    // Turn 2: user sends "继续" again before chat.history has persisted turn 2.
    nowMs = 110_000;
    state.addOptimisticUserMessage(THREAD_ID, "继续", { idempotencyKey: "idem-2", afterSequence: 2 });
    // History snapshot still only has Turn 1.
    state.setHistory(THREAD_ID, [
      historyMsg({ messageId: "m1", role: "user", text: "继续", timestamp: 100_010 }),
      historyMsg({ messageId: "m2", role: "assistant", text: "段1", timestamp: 100_500 }),
    ]);

    const projected = state.project(THREAD_ID, liveTurn1);
    expect(projected.map(itemSummary)).toEqual([
      "user_message:继续",
      "assistant_message:段1",
      "user_message:继续:opt",
    ]);
  });

  it("keeps a keyed pending echo after replay until the same send is actually accepted", () => {
    const text = "继续";
    const state = new ThreadHistoryState({ now: () => 10_000 });
    const history = historyMsg({ role: "user", text, timestamp: 3000, idempotencyKey: "A:user" });
    const live = (run: string, sequence: number) => ({
      sequence, at: 5000 + sequence, kind: "user_message", commandId: run,
      payload: { role: "user", text, messageId: `${run}:user` },
    });
    const b = live("B", 130);
    const c = live("C", 131);
    state.setHistory(THREAD_ID, [history]);
    state.addOptimisticUserMessage(THREAD_ID, text, { idempotencyKey: "C", afterSequence: 130 });
    const before = liveItemsFrom([b]);
    state.pruneConfirmed(THREAD_ID, before);
    expect(state.project(THREAD_ID, before).map((row) => [row.id, itemSummary(row)])).toEqual([
      ["hist-user-0-0", "user_message:继续"],
      ["ev-130", "user_message:继续"],
      [expect.stringMatching(/^opt-/), "user_message:继续:opt"],
    ]);
    const accepted = liveItemsFrom([b, c]);
    state.pruneConfirmed(THREAD_ID, accepted);
    expect(state.project(THREAD_ID, accepted).map((row) => row.id)).toEqual([
      "hist-user-0-0", "ev-130", "ev-131",
    ]);
  });

  it("does not confuse an older canonical message ID with another pending send's raw key", () => {
    const state = new ThreadHistoryState({ now: () => 3000 });
    const accepted = liveItemsFrom([{
      sequence: 1, kind: "user_message", commandId: "A", payload: { role: "user", text: "继续", messageId: "A:user" },
    }]);
    state.addOptimisticUserMessage(THREAD_ID, "继续", { idempotencyKey: "A:user", afterSequence: 1 });
    state.pruneConfirmed(THREAD_ID, accepted);
    expect(state.project(THREAD_ID, accepted).map(itemSummary)).toEqual(["user_message:继续", "user_message:继续:opt"]);
  });

  it("uses the canonical transcript send key for confirmation, not its text or an incidental server ID", () => {
    const state = new ThreadHistoryState({ now: () => 30_000 });
    state.addOptimisticUserMessage(THREAD_ID, "继续", { idempotencyKey: "C", afterSequence: 0 });
    state.setHistory(THREAD_ID, [historyMsg({
      role: "user", text: "继续", messageId: "C", idempotencyKey: "A:user", timestamp: 29_000,
    })]);
    state.pruneConfirmed(THREAD_ID, []);
    expect(state.project(THREAD_ID, []).map(itemSummary)).toEqual(["user_message:继续", "user_message:继续:opt"]);
    state.setHistory(THREAD_ID, [historyMsg({
      role: "user", text: "confirmed alternate transcript content", idempotencyKey: "C:user",
    })]);
    state.pruneConfirmed(THREAD_ID, []);
    expect(state.project(THREAD_ID, []).map(itemSummary)).toEqual(["user_message:confirmed alternate transcript content"]);
  });

  it.each([{}, { messageId: "server:user" }, { idempotencyKey: "legacy" }])(
    "keeps the history-only fallback for receipts without a canonical send identity (%j)",
    (ids) => {
      const state = new ThreadHistoryState({ now: () => 10_000 });
      state.setHistory(THREAD_ID, [historyMsg({ role: "user", text: "继续", timestamp: 3000, ...ids })]);
      state.addOptimisticUserMessage(THREAD_ID, "继续", { idempotencyKey: "C", afterSequence: 0 });
      state.pruneConfirmed(THREAD_ID, []);
      expect(state.project(THREAD_ID, []).map(itemSummary)).toEqual(["user_message:继续"]);
    },
  );

  it("keeps an own pending echo when another view's keyed same-text send is confirmed", () => {
    const active = new ThreadHistoryState({ now: () => 100_000 });
    const passive = new ThreadHistoryState();
    const text = "继续";
    active.addOptimisticUserMessage(THREAD_ID, text, {
      idempotencyKey: "active-run",
      afterSequence: 0,
    });
    const acceptedElsewhere = {
      sequence: 1,
      kind: "user_message",
      commandId: "other-run",
      payload: { role: "user", text, messageId: "other-run:user" },
    };
    const otherRows = liveItemsFrom([acceptedElsewhere]);
    active.pruneConfirmed(THREAD_ID, otherRows);
    expect(active.project(THREAD_ID, otherRows).map(itemSummary)).toEqual([
      "user_message:继续:opt",
      "user_message:继续",
    ]);
    expect(passive.project(THREAD_ID, otherRows).map(itemSummary)).toEqual(["user_message:继续"]);

    const acceptedLocally = {
      ...acceptedElsewhere,
      sequence: 2,
      commandId: "active-run",
      payload: { role: "user", text, messageId: "active-run:user" },
    };
    const fullHistory = [
      historyMsg({ role: "user", text, messageId: "other-run:user" }),
      historyMsg({ role: "user", text, messageId: "active-run:user" }),
    ];
    const settled = liveItemsFrom([acceptedElsewhere, acceptedLocally]);
    active.pruneConfirmed(THREAD_ID, settled);
    // The own live row confirms before either transcript refreshes.
    expect(active.project(THREAD_ID, settled)).toEqual(settled);
    active.setHistory(THREAD_ID, fullHistory);
    passive.setHistory(THREAD_ID, fullHistory);
    const activeRows = active.project(THREAD_ID, settled);
    expect(activeRows).toEqual(
      passive.project(THREAD_ID, liveItemsFrom([acceptedLocally, acceptedElsewhere, acceptedLocally])),
    );
    expect(activeRows.map((row) => [row.id, itemSummary(row)])).toEqual([
      ["ev-1", "user_message:继续"],
      ["ev-2", "user_message:继续"],
    ]);

    // A server message ID or a generic event's command ID alone is not
    // evidence that legacy input came from an explicitly different sender.
    for (const legacyRow of [
      { ...acceptedElsewhere, commandId: undefined },
      { ...acceptedElsewhere, kind: "message.created" },
    ]) {
      const legacy = new ThreadHistoryState();
      legacy.addOptimisticUserMessage(THREAD_ID, text, {
        idempotencyKey: "legacy-local",
        afterSequence: 0,
      });
      const rows = liveItemsFrom([legacyRow]);
      legacy.pruneConfirmed(THREAD_ID, rows);
      expect(legacy.project(THREAD_ID, rows)).toEqual(rows);
    }
  });
});
