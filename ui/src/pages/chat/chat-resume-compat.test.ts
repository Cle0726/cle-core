import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResumePane, ResumePagination } from "./chat-resume-history.ts";
import {
  defaultLegacyResumeActive,
  startChatResume,
  type ChatResumeHandle,
} from "./chat-resume.ts";

type Legacy = {
  __laolaoQueueRecovery: {
    recover(pane: ResumePane, reason?: string): Promise<boolean>;
    pruneDelivered(pane: ResumePane): Promise<string[]>;
    isDelivered(item: unknown, messages: unknown[]): boolean;
  };
  __laolaoRecoverCurrentChat(
    reason?: string,
    options?: { force?: boolean; manual?: boolean },
  ): Promise<boolean>;
  __laolaoLoadEarlierHistory(pane?: ResumePane): Promise<boolean>;
  __laolaoHistoryStatus(): {
    sessionKey: string;
    loadedCount: number;
    pagination?: ResumePagination;
  } | null;
  __laolaoTerminalSync: { reconcile(): Promise<boolean>; status(): { restored: boolean } | null };
  __laolaoStaleBusy: {
    reconcile(): Promise<boolean>;
    reconcileQueued(): Promise<boolean>;
    backendHasActiveRun(key?: string): Promise<boolean | null>;
    isBusy(pane?: ResumePane): boolean;
    candidates(): unknown[];
    forceIdle(): boolean;
    state(): { enabled: boolean };
  };
  __laolaoSyncSelectedSession(key: string): Promise<boolean>;
};
const api = globalThis as unknown as Legacy;
const handles: ChatResumeHandle[] = [];
const key = "agent:main:A";
const msg = (id: string, role = "assistant", content = id) => ({ messageId: id, role, content });
const history = (messages: unknown[], more = false, nextOffset?: number) => ({
  messages,
  sessionId: "id-A",
  hasMore: more,
  nextOffset,
});
const rows = (active: boolean) => ({ sessions: [{ key, hasActiveRun: active }] });
function mount(
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  session = key,
  active = true,
) {
  const pane = document.createElement("openclaw-chat-pane") as ResumePane;
  const state: NonNullable<ResumePane["state"]> = {
    sessionKey: session,
    currentSessionId: "id-A",
    chatRunId: null,
    chatStream: null,
    chatSending: false,
    chatMessages: [],
    connected: true,
    client: { request },
    requestUpdate: vi.fn(),
  };
  Object.assign(pane, { state, active, attachmentSessionGeneration: 0, connectionGeneration: 0 });
  document.body.append(pane);
  const handle = startChatResume({
    isActive: () => pane.active === true,
    getSessionKey: () => state.sessionKey,
    isConnected: () => state.connected,
    reloadCurrentSession: vi.fn(),
  });
  handles.push(handle);
  return { pane, state, handle };
}
beforeEach(() => {
  window.history.replaceState({}, "", "/chat");
});
afterEach(() => {
  for (const h of handles.splice(0)) {
    h.dispose();
  }
  document.body.replaceChildren();
  vi.useRealTimers();
});
describe("native resume compatibility, mounted panes and a synthetic gateway", () => {
  it("coalesces queue recovery and removes only the exact durable receipt while a run remains active", async () => {
    const req = vi.fn(async () =>
      history([
        { ...msg("u1", "user", "same text"), idempotencyKey: "send-one:user" },
        msg("u2", "user", "same text"),
      ]),
    );
    const { pane, state } = mount(req);
    state.chatRunId = "running";
    const first = { id: "q1", sendRunId: "send-one", sessionKey: key };
    const second = { id: "q2", sendRunId: "send-two", sessionKey: key };
    state.chatQueue = [first, second];
    state.removeQueuedMessage = vi.fn((id) => {
      state.chatQueue = state.chatQueue?.filter((item) => item.id !== id);
    });
    state.retryQueuedChatMessage = vi.fn();
    const recovery = api["__laolaoQueueRecovery"];
    expect(recovery.isDelivered(first, [{ role: "user", idempotencyKey: "send-one:user" }])).toBe(
      true,
    );
    expect(recovery.isDelivered(second, [{ role: "user", idempotencyKey: "send-one:user" }])).toBe(
      false,
    );
    const [result, pruned] = await Promise.all([
      recovery.recover(pane, "steer-receipt"),
      recovery.pruneDelivered(pane),
    ]);
    expect(result).toBe(true);
    expect(pruned).toEqual(["q1"]);
    expect(req).toHaveBeenCalledTimes(1);
    expect(state.removeQueuedMessage).toHaveBeenCalledExactlyOnceWith("q1");
    expect(state.chatQueue).toEqual([second]);
    expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
    expect(state.chatRunId).toBe("running");
  });
  it("never prunes a replaced session record or ambiguous ID after the receipt request", async () => {
    let release = (_result: unknown) => {};
    const req = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { pane, state } = mount(req);
    state.chatQueue = [{ id: "q1", sendRunId: "send-one", sessionKey: key }];
    state.removeQueuedMessage = vi.fn();
    const pending = api["__laolaoQueueRecovery"].recover(pane, "receipt");
    state.currentSessionId = "id-B";
    release(history([{ role: "user", idempotencyKey: "send-one:user" }]));
    expect(await pending).toBe(false);
    expect(state.removeQueuedMessage).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "only advances the original never-sent card when backend stays idle (new active run: %s)",
    async (newRun) => {
      let probes = 0;
      const req = vi.fn(async (method) =>
        method === "sessions.list" ? rows(++probes > 1 && newRun) : history([]),
      );
      const { pane, state } = mount(req);
      const reserved = { id: "q1", sendRunId: "reserved", sessionKey: key, sendAttempts: 0 };
      const unconfirmed = {
        id: "q2",
        sendRunId: "old",
        sessionKey: key,
        sendAttempts: 1,
        sendState: "unconfirmed",
      };
      state.chatQueue = [reserved, unconfirmed];
      state.removeQueuedMessage = vi.fn();
      state.retryQueuedChatMessage = vi.fn();
      const recovery = api["__laolaoQueueRecovery"];
      const results = await Promise.all([
        recovery.recover(pane, "queued-run-ended"),
        recovery.recover(pane, "queued-run-ended"),
      ]);
      expect(results).toEqual([!newRun, !newRun]);
      expect(probes).toBe(2);
      expect(state.removeQueuedMessage).not.toHaveBeenCalled();
      if (newRun) {
        expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
      } else {
        expect(state.retryQueuedChatMessage).toHaveBeenCalledExactlyOnceWith("q1");
      }
    },
  );
  it("publishes the real server cursor, scans through filtered pages and deduplicates overlap", async () => {
    const req = vi.fn(async (method, params) => {
      if (method === "sessions.list") {
        return rows(false);
      }
      if (params.offset === 0) {
        return history([msg("tail")], true, 24);
      }
      if (params.offset === 24) {
        return history([msg("ctrl", "user", "[pinkie-watchdog] hidden")], true, 51);
      }
      expect(params.offset).toBe(51);
      return history([msg("older"), msg("tail")]);
    });
    const { state } = mount(req);
    expect(await api["__laolaoSyncSelectedSession"](key)).toBe(true);
    expect(api["__laolaoHistoryStatus"]()).toMatchObject({
      sessionKey: key,
      loadedCount: 1,
      pagination: { nextOffset: 24 },
    });
    expect(await api["__laolaoLoadEarlierHistory"]()).toBe(true);
    expect(state.chatMessages).toEqual([msg("older"), msg("tail")]);
    expect(api["__laolaoHistoryStatus"]()).toMatchObject({
      loadedCount: 2,
      pagination: { hasMore: false },
    });
    expect(await api["__laolaoLoadEarlierHistory"]()).toBe(false);
    expect(req.mock.calls.filter((c) => c[0] === "chat.history").map((c) => c[1].offset)).toEqual([
      0, 24, 51,
    ]);
  });
  it("deduplicates a persisted page without dropping repeated user instructions or tool cards", async () => {
    const repeatedOne = msg("u1", "user", "相同指令");
    const repeatedTwo = msg("u2", "user", "相同指令");
    const anonymous = { role: "user", content: "无持久编号的相同指令" };
    const tool = {
      messageId: "tool",
      role: "assistant",
      content: [{ type: "toolCall", id: "t1", name: "fixture", arguments: {} }],
    };
    const final = msg("tail", "assistant", "完成");
    const req = vi.fn(async (method) =>
      method === "sessions.list"
        ? rows(false)
        : history([
            repeatedOne,
            { ...repeatedOne },
            repeatedTwo,
            anonymous,
            { ...anonymous },
            msg("blank", "assistant", "\u200b"),
            tool,
            final,
            { ...final },
          ]),
    );
    const { state } = mount(req);
    expect(await api["__laolaoSyncSelectedSession"](key)).toBe(true);
    expect(state.chatMessages).toEqual([
      repeatedOne,
      repeatedTwo,
      anonymous,
      anonymous,
      tool,
      final,
    ]);
  });

  it("rejects bad cursors, failed requests, session resets and does not advance the old cursor", async () => {
    const req = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(history([msg("x")], true, 12))
      .mockResolvedValueOnce({ ...history([msg("x")]), sessionId: "reset" });
    const { state } = mount(req);
    state.chatMessages = [msg("local")];
    state.chatHistoryPagination = { hasMore: true, nextOffset: 12, sessionId: "id-A" };
    for (let i = 0; i < 3; i++) {
      expect(await api["__laolaoLoadEarlierHistory"]()).toBe(false);
    }
    expect(state.chatMessages).toEqual([msg("local")]);
    expect(state.chatHistoryPagination.nextOffset).toBe(12);
  });
  it("deduplicates native paging, isolates the explicit split pane and reports the active pane", async () => {
    const left = mount(vi.fn());
    const { pane, state } = mount(vi.fn(), "B", false);
    const wait = Promise.withResolvers<void>();
    state.chatHistoryPagination = { hasMore: true, nextOffset: 9 };
    pane.loadOlderMessages = vi.fn(async () => {
      await wait.promise;
      state.chatMessages = [msg("B-history")];
    });
    const first = api["__laolaoLoadEarlierHistory"](pane);
    expect(await api["__laolaoLoadEarlierHistory"](pane)).toBe(false);
    wait.resolve();
    expect(await first).toBe(true);
    expect(pane.loadOlderMessages).toHaveBeenCalledOnce();
    expect(api["__laolaoHistoryStatus"]()?.sessionKey).toBe(left.state.sessionKey);
  });
  it("ignores an A→B→A late page and does not leak status to a new connection", async () => {
    const wait = Promise.withResolvers<unknown>();
    const { pane, state } = mount(vi.fn(() => wait.promise));
    state.chatHistoryPagination = { hasMore: true, nextOffset: 17 };
    const loading = api["__laolaoLoadEarlierHistory"]();
    pane.attachmentSessionGeneration = 2;
    wait.resolve(history([msg("old A")]));
    expect(await loading).toBe(false);
    expect(state.chatMessages).toEqual([]);
  });
  it("checks idle twice before repairing a missing persisted final, without changing a sibling", async () => {
    const req = vi.fn(async (method) =>
      method === "sessions.list" ? rows(false) : history([msg("u", "user"), msg("answer")]),
    );
    const { state } = mount(req);
    const other = mount(vi.fn(), "B", false);
    state.chatMessages = [msg("u", "user")];
    state.chatRunId = "missed-terminal";
    state.chatToolMessages = [{}];
    other.state.chatRunId = "real";
    expect(await api["__laolaoTerminalSync"].reconcile()).toBe(true);
    expect(state.chatRunId).toBe(null);
    expect(state.chatToolMessages).toEqual([]);
    expect(state.chatMessages.at(-1)).toEqual(msg("answer"));
    expect(other.state.chatRunId).toBe("real");
    expect(req.mock.calls.map((c) => c[0])).toEqual([
      "sessions.list",
      "chat.history",
      "sessions.list",
    ]);
    expect(api["__laolaoTerminalSync"].status()).toMatchObject({ restored: true });
    expect(await api["__laolaoTerminalSync"].reconcile()).toBe(false);
  });
  it("does not clear a replacement run that started while history loaded", async () => {
    const req = vi
      .fn()
      .mockResolvedValueOnce(rows(false))
      .mockResolvedValueOnce(history([msg("final")]))
      .mockResolvedValueOnce(rows(true));
    const { state } = mount(req);
    state.chatRunId = "kept";
    expect(await api["__laolaoTerminalSync"].reconcile()).toBe(false);
    expect(state.chatRunId).toBe("kept");
    expect(state.chatMessages).toEqual([]);
  });
  it("never treats a missing session, an unavailable backend, or an optimistic newer send as idle evidence", async () => {
    const req = vi
      .fn()
      .mockResolvedValueOnce({ sessions: [] })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(rows(false))
      .mockResolvedValueOnce(history([msg("older")]))
      .mockResolvedValueOnce(rows(false));
    const { state } = mount(req);
    state.chatMessages = [msg("optimistic", "user")];
    state.chatRunId = "new";
    expect(await api["__laolaoStaleBusy"].backendHasActiveRun()).toBeNull();
    expect(await api["__laolaoStaleBusy"].backendHasActiveRun()).toBeNull();
    expect(await api["__laolaoTerminalSync"].reconcile()).toBe(false);
    expect(state.chatMessages).toEqual([msg("optimistic", "user")]);
    expect(state.chatRunId).toBe("new");
  });
  it("uses the explicit selection and repairs a stale assistant from a different session", async () => {
    const { state } = mount(
      vi.fn(async (method) =>
        method === "sessions.list" ? rows(false) : history([msg("correct A")]),
      ),
    );
    state.chatMessages = [msg("stale B")];
    state.chatRunId = "stale";
    expect(await api["__laolaoSyncSelectedSession"](key)).toBe(true);
    expect(state.chatMessages).toEqual([msg("correct A")]);
    expect(state.chatRunId).toBeNull();
  });
  it("fences a late terminal result when the connection or selected pane was replaced", async () => {
    const wait = Promise.withResolvers<unknown>();
    const { pane, state } = mount(vi.fn(() => wait.promise));
    const pending = api["__laolaoTerminalSync"].reconcile();
    pane.connectionGeneration = 1;
    state.chatRunId = "B";
    wait.resolve(rows(false));
    expect(await pending).toBe(false);
    expect(state.chatRunId).toBe("B");
  });
  it("considers only the selected pane's stale queued run and ignores a real replacement", async () => {
    const req = vi.fn().mockResolvedValueOnce(rows(true)).mockResolvedValueOnce(rows(false));
    const { state } = mount(req);
    state.chatRunId = "stale";
    state.chatQueue = [{}];
    expect(await api["__laolaoStaleBusy"].reconcileQueued()).toBe(false);
    expect(await api["__laolaoStaleBusy"].reconcileQueued()).toBe(true);
    expect(state.chatQueue).toHaveLength(1);
    expect(state.chatRunId).toBeNull();
  });
  it("defers stale-busy cleanup until threshold and fresh authoritative idle, with no automatic hard reload", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const req = vi.fn(async () => rows(false));
    const { state } = mount(req);
    state.chatRunId = "stale";
    expect(await api["__laolaoStaleBusy"].reconcile()).toBe(false);
    expect(req).not.toHaveBeenCalled();
    vi.setSystemTime(126_000);
    expect(await api["__laolaoStaleBusy"].reconcile()).toBe(true);
    expect(state.chatRunId).toBeNull();
  });
  it("seeds an uninitialized native pager from offset zero, not the number of rendered rows", async () => {
    const req = vi.fn(async (_method, { offset }) =>
      offset === 0 ? history([msg("tail")], true, 72) : history([msg("older")]),
    );
    const { state } = mount(req);
    state.chatMessages = [msg("tail")];
    expect(await api["__laolaoLoadEarlierHistory"]()).toBe(true);
    expect(req.mock.calls.map((c) => c[1].offset)).toEqual([0, 72]);
    expect(state.chatMessages).toEqual([msg("older"), msg("tail")]);
    state.sessionKey = "B";
    expect(api["__laolaoHistoryStatus"]()).not.toHaveProperty("pagination");
  });
  it("publishes pagination for quiet chat without clicking a stale/abort control", async () => {
    vi.useFakeTimers();
    const req = vi.fn(async () => history([msg("u", "user")], true, 91));
    const { state } = mount(req);
    state.chatMessages = [msg("u", "user")];
    await vi.advanceTimersByTimeAsync(5000);
    expect(api["__laolaoHistoryStatus"]()?.pagination?.nextOffset).toBe(91);
    expect(req.mock.calls).toEqual([
      [
        "chat.history",
        { sessionKey: key, agentId: "main", offset: 0, limit: 128, maxChars: 240000 },
      ],
    ]);
  });
  it("exposes full native status, and yields read-only background work when the legacy injection starts afterwards", async () => {
    vi.useFakeTimers();
    const g = globalThis as unknown as Record<string, unknown>;
    const req = vi.fn();
    const { state } = mount(req);
    state.chatRunId = "running";
    expect(api["__laolaoStaleBusy"].isBusy()).toBe(true);
    expect(api["__laolaoStaleBusy"].state().enabled).toBe(true);
    expect(api["__laolaoStaleBusy"].candidates()).toMatchObject([
      { owner: "OPENCLAW-CHAT-PANE", hasRunId: true },
    ]);
    g["__laolaoRecoverCurrentChat"] = vi.fn();
    try {
      await vi.advanceTimersByTimeAsync(10000);
      expect(await api["__laolaoLoadEarlierHistory"]()).toBe(false);
      expect(req).not.toHaveBeenCalled();
      expect(state.chatRunId).toBe("running");
    } finally {
      delete g["__laolaoRecoverCurrentChat"];
    }
  });
  it("a newer same-session manual selection cancels the older one instead of dropping both", async () => {
    const slow = Promise.withResolvers<unknown>();
    const req = vi
      .fn()
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(rows(false))
      .mockResolvedValueOnce(history([msg("new")]))
      .mockResolvedValueOnce(rows(false));
    const { state } = mount(req);
    const first = api["__laolaoSyncSelectedSession"](key);
    expect(await api["__laolaoSyncSelectedSession"](key)).toBe(true);
    slow.resolve(rows(false));
    expect(await first).toBe(false);
    expect(state.chatMessages).toEqual([msg("new")]);
  });
  it("publishes native RecoverCurrentChat without treating its own hook as legacy", async () => {
    const request = vi.fn(async (_method: string) => history([msg("final")]));
    const { state, handle } = mount(request);
    expect(typeof api["__laolaoRecoverCurrentChat"]).toBe("function");
    expect(defaultLegacyResumeActive()).toBe(false);

    expect(await api["__laolaoRecoverCurrentChat"]("manual", { manual: true })).toBe(true);
    expect(state.chatMessages).toEqual([msg("final")]);
    expect(request.mock.calls[0]?.[0]).toBe("chat.history");

    handle.dispose();
    expect(api["__laolaoRecoverCurrentChat"]).toBeUndefined();
  });

  it("manually reconciles only idle pane histories, with an isolated busy split sibling", async () => {
    const leftRequest = vi.fn(async () => history([msg("left")]));
    const rightRequest = vi.fn(async () => history([msg("right")]));
    const left = mount(leftRequest);
    const right = mount(rightRequest, "agent:main:B", false);
    right.state.chatRunId = "real-running-turn";

    expect(await api["__laolaoRecoverCurrentChat"]("split", { manual: true })).toBe(true);
    expect(left.state.chatMessages).toEqual([msg("left")]);
    expect(rightRequest).not.toHaveBeenCalled();
    expect(right.state.chatRunId).toBe("real-running-turn");

    right.state.chatRunId = null;
    expect(await api["__laolaoRecoverCurrentChat"]("split-idle", { manual: true })).toBe(true);
    expect(leftRequest).toHaveBeenCalledTimes(2);
    expect(right.state.chatMessages).toEqual([msg("right")]);
    expect(rightRequest).toHaveBeenCalledTimes(1);
  });

  it("coalesces a pending recovery, force does not bypass throttle, but manual does", async () => {
    const hold = Promise.withResolvers<unknown>();
    const request = vi
      .fn()
      .mockReturnValueOnce(hold.promise)
      .mockResolvedValue(history([msg("final")]));
    mount(request);
    const first = api["__laolaoRecoverCurrentChat"]("first", { force: true });
    const duplicate = api["__laolaoRecoverCurrentChat"]("duplicate", { manual: true });
    hold.resolve(history([msg("final")]));
    expect(await first).toBe(true);
    expect(await duplicate).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await api["__laolaoRecoverCurrentChat"]("force", { force: true })).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await api["__laolaoRecoverCurrentChat"]("manual", { manual: true })).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("rejects late manual history after pane/session or client generation changes", async () => {
    const hold = Promise.withResolvers<unknown>();
    const request = vi.fn(() => hold.promise);
    const { pane, state } = mount(request);
    const pending = api["__laolaoRecoverCurrentChat"]("manual", { manual: true });
    pane.attachmentSessionGeneration = 2;
    state.chatMessages = [msg("new-session")];
    hold.resolve(history([msg("old-session")]));
    expect(await pending).toBe(false);
    expect(state.chatMessages).toEqual([msg("new-session")]);
  });

  it("never replaces a new optimistic send or a live run after the history request begins", async () => {
    const hold = Promise.withResolvers<unknown>();
    const { state } = mount(vi.fn(() => hold.promise));
    const pending = api["__laolaoRecoverCurrentChat"]("manual", { manual: true });
    state.chatMessages = [msg("optimistic", "user")];
    state.chatRunId = "started-during-fetch";
    hold.resolve(history([msg("older-final")]));
    expect(await pending).toBe(false);
    expect(state.chatMessages).toEqual([msg("optimistic", "user")]);
    expect(state.chatRunId).toBe("started-during-fetch");
  });

  it("does not recover off-route or a stale selected pane with another route", async () => {
    const request = vi.fn(async () => history([msg("wrong")]));
    mount(request);
    window.history.replaceState({}, "", "/overview");
    expect(await api["__laolaoRecoverCurrentChat"]("not-chat", { manual: true })).toBe(false);
    window.history.replaceState({}, "", "/chat?session=agent:main:B");
    expect(await api["__laolaoRecoverCurrentChat"]("stale-pane", { manual: true })).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("starts follow on the exact replay-click pane, clearing only its legacy history view", () => {
    const left = mount(vi.fn());
    const right = mount(vi.fn(), "agent:main:B", false);
    const follow = vi.fn();
    const oldLeft = {
      browsing: true,
      endKey: "left",
      userAnchor: { key: "left" },
      source: left.state.chatMessages,
    };
    const oldRight = {
      browsing: true,
      endKey: "right",
      userAnchor: { key: "right" },
      source: right.state.chatMessages,
    };
    vi.stubGlobal(
      "__pinkieLegacyHistoryViews",
      new Map([
        [key + ":main", oldLeft],
        ["agent:main:B:main", oldRight],
      ]),
    );
    vi.stubGlobal("__pinkieChatViewport", { follow });
    Object.assign(left.pane, { __pinkieHistoryBrowsing: true });
    Object.assign(right.pane, { __pinkieHistoryBrowsing: true });
    Object.assign(left.state, { chatUserNearBottom: false, chatFollowLocked: true });
    Object.assign(right.state, { chatUserNearBottom: false, chatFollowLocked: true });
    const send = document.createElement("button");
    send.className = "chat-send-btn";
    send.setAttribute("aria-label", "Send");
    right.pane.append(send);
    try {
      send.click();
      expect(follow).toHaveBeenCalledExactlyOnceWith(right.pane);
      expect(oldRight).toMatchObject({ browsing: false, endKey: null, userAnchor: null });
      expect(Reflect.get(right.pane, "__pinkieHistoryBrowsing")).toBe(false);
      expect(right.state).toMatchObject({ chatUserNearBottom: true, chatFollowLocked: false });
      expect(oldLeft).toMatchObject({ browsing: true, endKey: "left" });
      expect(left.state).toMatchObject({ chatUserNearBottom: false, chatFollowLocked: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("recognizes a mounted base-path chat and hidden split, but not an ordinary hidden tab", async () => {
    const request = vi.fn(async () => history([msg("new-final")]));
    mount(request);
    window.history.replaceState({}, "", "/control/chat");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      expect(await api["__laolaoRecoverCurrentChat"]("hidden", { manual: true })).toBe(false);
      document.documentElement.setAttribute("data-laolao-workspace-split", "1");
      expect(await api["__laolaoRecoverCurrentChat"]("split", { manual: true })).toBe(true);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      document.documentElement.removeAttribute("data-laolao-workspace-split");
      hidden.mockRestore();
    }
  });

  it("uses server offsets and retries once rather than mixing history from two incarnations", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(history([msg("old-first")], true, 128))
      .mockResolvedValueOnce({ ...history([msg("invalid-old", "user")]), sessionId: "id-B" })
      .mockResolvedValueOnce({ ...history([msg("fresh-final")], true, 200), sessionId: "id-B" })
      .mockResolvedValueOnce({ ...history([msg("fresh-user", "user")]), sessionId: "id-B" });
    const { state } = mount(request);
    expect(await api["__laolaoRecoverCurrentChat"]("reset", { manual: true })).toBe(true);
    expect(request.mock.calls.map((call) => call[1].offset)).toEqual([0, 128, 0, 200]);
    expect(state.chatMessages).toEqual([msg("fresh-user", "user"), msg("fresh-final")]);
    expect(state.currentSessionId).toBe("id-B");
  });

  it("does not exit history browsing for a modifier mismatch, blank, queue, stop, IME, or prevented event", () => {
    const { pane, state } = mount(vi.fn());
    const wrap = document.createElement("div");
    wrap.className = "agent-chat__composer-combobox";
    const input = document.createElement("textarea");
    input.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
    input.value = "draft";
    wrap.append(input);
    const send = document.createElement("button");
    send.className = "chat-send-btn chat-send-btn--stop";
    send.setAttribute("aria-label", "Send");
    pane.append(wrap, send);
    const follow = vi.fn();
    vi.stubGlobal("__pinkieChatViewport", { follow });
    const keydown = (options: KeyboardEventInit = {}) =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          ...options,
        }),
      );
    try {
      send.click();
      send.className = "chat-send-btn chat-send-btn--queue";
      send.click();
      keydown();
      keydown({ ctrlKey: true, isComposing: true });
      keydown({ ctrlKey: true, altKey: true });
      input.value = "  ";
      keydown({ ctrlKey: true });
      input.value = "draft";
      const blocked = new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      blocked.preventDefault();
      input.dispatchEvent(blocked);
      state.chatRunId = "busy";
      keydown({ ctrlKey: true });
      state.chatRunId = null;
      expect(follow).not.toHaveBeenCalled();
      keydown({ ctrlKey: true });
      expect(follow).toHaveBeenCalledExactlyOnceWith(pane);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("manual history updates preserve the owning pane viewport and do not exit older-history browsing", async () => {
    const request = vi.fn(async () => history([msg("old", "user"), msg("new-answer")]));
    const { pane, state } = mount(request);
    state.chatMessages = [msg("old", "user")];
    Object.assign(pane, { __pinkieHistoryBrowsing: true });
    const scroll = vi.fn();
    Object.assign(state, {
      chatUserNearBottom: false,
      chatFollowLocked: true,
      scrollToBottom: scroll,
    });
    const preserve = vi.fn((_pane: unknown, update: () => unknown) => update());
    const follow = vi.fn();
    const view = {
      browsing: true,
      endKey: "old",
      userAnchor: { key: "old" },
      source: state.chatMessages,
    };
    vi.stubGlobal("__pinkieLegacyHistoryViews", new Map([[key + ":main", view]]));
    vi.stubGlobal("__pinkieChatViewport", { follow, preserve });
    const events = vi.fn();
    window.addEventListener("pinkie:session-resynced", events);
    try {
      expect(await api["__laolaoRecoverCurrentChat"]("manual", { manual: true })).toBe(true);
      expect(state.chatMessages).toEqual([msg("old", "user"), msg("new-answer")]);
      expect(preserve).toHaveBeenCalledOnce();
      expect(preserve.mock.calls[0]?.[0]).toBe(pane);
      expect(view).toMatchObject({ browsing: true, endKey: "old", userAnchor: { key: "old" } });
      expect(state).toMatchObject({ chatUserNearBottom: false, chatFollowLocked: true });
      expect(scroll).not.toHaveBeenCalled();
      expect(follow).not.toHaveBeenCalled();
      expect(events).toHaveBeenCalledOnce();
      expect((events.mock.calls[0][0] as CustomEvent).detail).toEqual({
        sessionKey: key,
        reason: "manual",
      });
    } finally {
      window.removeEventListener("pinkie:session-resynced", events);
      vi.unstubAllGlobals();
    }
  });

  it("does not overwrite a preinstalled owner or remove a later owner at last dispose", () => {
    const g = globalThis as unknown as Record<string, unknown>;
    const early = vi.fn(),
      late = vi.fn();
    g["__laolaoLoadEarlierHistory"] = early;
    try {
      const a = mount(vi.fn());
      const b = mount(vi.fn(), "B", false);
      expect(api["__laolaoLoadEarlierHistory"]).toBe(early);
      g["__laolaoSyncSelectedSession"] = late;
      a.handle.dispose();
      expect(typeof g["__laolaoHistoryStatus"]).toBe("function");
      b.handle.dispose();
      expect(g["__laolaoHistoryStatus"]).toBeUndefined();
      expect(g["__laolaoLoadEarlierHistory"]).toBe(early);
      expect(g["__laolaoSyncSelectedSession"]).toBe(late);
    } finally {
      delete g["__laolaoLoadEarlierHistory"];
      delete g["__laolaoSyncSelectedSession"];
    }
  });
});
