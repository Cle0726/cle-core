import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResumePane, ResumePagination } from "./chat-resume-history.ts";
import { startChatResume, type ChatResumeHandle } from "./chat-resume.ts";

type Legacy = {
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
