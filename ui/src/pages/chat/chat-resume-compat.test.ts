import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinkieTuning } from "../../lib/tuning-config-boot.ts";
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
  vi.unstubAllGlobals();
});
describe("native resume compatibility, mounted panes and a synthetic gateway", () => {
  it("shows a confirmed watchdog retry on failure and clears on recovery", async () => {
    vi.useFakeTimers();
    const gwRequest = vi.fn(async (method: string) =>
      method === "pinkie.watchdog.status" ? { state: "retrying" } : {},
    );
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    mount(vi.fn(async () => history([])));
    window.dispatchEvent(new Event("pinkie:run-failed"));
    expect(document.documentElement.hasAttribute("data-laolao-watchdog-state")).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(gwRequest).toHaveBeenCalledWith("pinkie.watchdog.status", { sessionKey: key }, 5000);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
    expect(document.body.getAttribute("data-laolao-watchdog-message")).toBe(
      "上游波动，碧琪正在自动重试…",
    );
    window.dispatchEvent(new Event("pinkie:run-recovered"));
    expect(document.documentElement.hasAttribute("data-laolao-watchdog-state")).toBe(false);
  });

  it("closes an owned retry ribbon on authoritative history synchronization, then expires once", async () => {
    vi.useFakeTimers();
    const gwRequest = vi.fn(async (method: string) =>
      method === "pinkie.watchdog.status" ? { state: "retrying" } : {},
    );
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    const { state } = mount(vi.fn(async () => history([msg("final")])));
    const events = vi.fn();
    window.addEventListener("pinkie:watchdog-status", events);
    try {
      window.dispatchEvent(new Event("pinkie:run-failed"));
      await vi.advanceTimersByTimeAsync(300);
      expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
      expect(
        await api["__laolaoRecoverCurrentChat"]("test-sync", { manual: true, force: true }),
      ).toBe(true);
      expect(state.chatMessages).toEqual([msg("final")]);
      for (const root of [document.documentElement, document.body]) {
        expect(root.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
        expect(root.getAttribute("data-laolao-watchdog-message")).toBe(
          "连接已恢复，当前回复已同步",
        );
      }
      // Rendering the synchronized reply can independently emit run-recovered.
      // Keep the freshly published confirmation for its full legacy duration.
      window.dispatchEvent(new Event("pinkie:run-recovered"));
      expect(document.body.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
      expect(events.mock.calls.map(([event]) => (event as CustomEvent).detail)).toStrictEqual([
        { state: "retrying", message: "上游波动，碧琪正在自动重试…" },
        { state: "recovered", message: "连接已恢复，当前回复已同步" },
      ]);
      await vi.advanceTimersByTimeAsync(1799);
      expect(document.body.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
      // Duplicate notification cannot restart the recovered timer.
      window.dispatchEvent(
        new CustomEvent("pinkie:session-resynced", {
          detail: { sessionKey: key, reason: "manual" },
        }),
      );
      await vi.advanceTimersByTimeAsync(1);
      for (const root of [document.documentElement, document.body]) {
        expect(root.hasAttribute("data-laolao-watchdog-state")).toBe(false);
        expect(root.hasAttribute("data-laolao-watchdog-message")).toBe(false);
      }
      expect(events).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("pinkie:watchdog-status", events);
    }
  });

  it.each(["initial", "stopped", "missing"])(
    "history sync does not replace %s with a recovered retry",
    async (scenario) => {
      vi.useFakeTimers();
      const gwRequest = vi.fn(async (method: string) => {
        if (scenario === "missing") {
          throw new Error("unknown method");
        }
        if (method === "pinkie.watchdog.status") {
          return { state: "stopped", message: "本机代理没开，这次失败不会自动重试。" };
        }
        return {};
      });
      vi.stubGlobal("__laolaoSidebar", { gwRequest });
      mount(vi.fn(async () => history([msg("final")])));
      if (scenario !== "initial") {
        window.dispatchEvent(new Event("pinkie:run-failed"));
        await vi.advanceTimersByTimeAsync(300);
      }
      const previous = document.documentElement.getAttribute("data-laolao-watchdog-message");
      expect(
        await api["__laolaoRecoverCurrentChat"]("test-sync", { manual: true, force: true }),
      ).toBe(true);
      expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe(
        scenario === "initial" ? null : "offline",
      );
      expect(document.documentElement.getAttribute("data-laolao-watchdog-message")).toBe(previous);
    },
  );

  it("old A history completion cannot close the new B retry ribbon", async () => {
    vi.useFakeTimers();
    const gwRequest = vi.fn(async (method: string) =>
      method === "pinkie.watchdog.status" ? { state: "retrying" } : {},
    );
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    const { state } = mount(vi.fn(async () => history([msg("final")])));
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    state.sessionKey = "agent:main:B";
    window.dispatchEvent(new Event("pinkie:session-selected"));
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
    window.dispatchEvent(
      new CustomEvent("pinkie:session-resynced", { detail: { sessionKey: key, reason: "manual" } }),
    );
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
    expect(
      await api["__laolaoRecoverCurrentChat"]("test-sync", { manual: true, force: true }),
    ).toBe(true);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
  });

  it("late watchdog response cannot revive a ribbon closed by authoritative sync", async () => {
    vi.useFakeTimers();
    let finish!: (value: unknown) => void;
    let calls = 0;
    const gwRequest = vi.fn(async (method: string) => {
      if (method !== "pinkie.watchdog.status") {
        return {};
      }
      if (++calls === 1) {
        return { state: "retrying" };
      }
      return new Promise<unknown>((resolve) => {
        finish = resolve;
      });
    });
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    mount(vi.fn(async () => history([msg("final")])));
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toBe(2);
    expect(
      await api["__laolaoRecoverCurrentChat"]("test-sync", { manual: true, force: true }),
    ).toBe(true);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
    finish({ state: "retrying" });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
    await vi.advanceTimersByTimeAsync(1800);
    expect(document.documentElement.hasAttribute("data-laolao-watchdog-state")).toBe(false);
  });

  it("a recovered expiry cannot erase a newer confirmed retry", async () => {
    vi.useFakeTimers();
    const gwRequest = vi.fn(async (method: string) =>
      method === "pinkie.watchdog.status" ? { state: "retrying" } : {},
    );
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    mount(vi.fn(async () => history([msg("final")])));
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    expect(
      await api["__laolaoRecoverCurrentChat"]("test-sync", { manual: true, force: true }),
    ).toBe(true);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("recovered");
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
    await vi.advanceTimersByTimeAsync(1500);
    expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
  });

  it("does not recover a foreign retry marker or a stale same-key client lease", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("__laolaoSidebar", {
      gwRequest: vi.fn(async (method: string) =>
        method === "pinkie.watchdog.status" ? { state: "retrying" } : {},
      ),
    });
    const { state } = mount(vi.fn(async () => history([msg("final")])));
    const syncEvent = () =>
      window.dispatchEvent(
        new CustomEvent("pinkie:session-resynced", {
          detail: { sessionKey: key, reason: "manual" },
        }),
      );
    for (const root of [document.documentElement, document.body]) {
      root.setAttribute("data-laolao-watchdog-state", "retrying");
      root.setAttribute("data-laolao-watchdog-message", "上游波动，碧琪正在自动重试…");
    }
    try {
      // If the foreign attrs are byte-identical, publishing cannot claim them.
      window.dispatchEvent(new Event("pinkie:run-failed"));
      await vi.advanceTimersByTimeAsync(300);
      syncEvent();
      expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
      for (const root of [document.documentElement, document.body]) {
        root.removeAttribute("data-laolao-watchdog-state");
        root.removeAttribute("data-laolao-watchdog-message");
      }
      window.dispatchEvent(new Event("pinkie:run-failed"));
      await vi.advanceTimersByTimeAsync(300);
      state.client = { request: vi.fn(async () => history([msg("new-final")])) };
      syncEvent();
      expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe("retrying");
    } finally {
      for (const root of [document.documentElement, document.body]) {
        root.removeAttribute("data-laolao-watchdog-state");
        root.removeAttribute("data-laolao-watchdog-message");
      }
    }
  });

  it.each(["older", "missing", "timeout"])(
    "watchdog distinguishes %s plugin without guessing retry",
    async (scenario) => {
      vi.useFakeTimers();
      const gwRequest = vi.fn(async (method: string) => {
        if (method === "pinkie.watchdog.status") {
          throw new Error("unknown method");
        }
        if (scenario === "missing") {
          throw new Error("unknown method");
        }
        if (scenario === "timeout") {
          throw new Error("timeout");
        }
        return {};
      });
      vi.stubGlobal("__laolaoSidebar", { gwRequest });
      mount(vi.fn(async () => history([])));
      window.dispatchEvent(new Event("pinkie:run-failed"));
      await vi.advanceTimersByTimeAsync(300);
      expect(gwRequest).toHaveBeenCalledWith("pinkie.usage.get", {}, 8000);
      expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe(
        scenario === "missing" ? "offline" : null,
      );
      window.dispatchEvent(new Event("pinkie:run-recovered"));
      expect(document.documentElement.getAttribute("data-laolao-watchdog-state")).toBe(
        scenario === "missing" ? "offline" : null,
      );
    },
  );

  it("ignores a stale watchdog response after changing the pane session", async () => {
    vi.useFakeTimers();
    let resolve!: (value: unknown) => void;
    const gwRequest = vi.fn(
      () =>
        new Promise<unknown>((done) => {
          resolve = done;
        }),
    );
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    const { state } = mount(vi.fn(async () => history([])));
    window.dispatchEvent(new Event("pinkie:run-failed"));
    await vi.advanceTimersByTimeAsync(300);
    state.sessionKey = "agent:main:B";
    window.dispatchEvent(new Event("pinkie:session-selected"));
    resolve({ state: "retrying" });
    await Promise.resolve();
    expect(document.documentElement.hasAttribute("data-laolao-watchdog-state")).toBe(false);
  });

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
  it("reconciles older no-ID queue cards by user text, timestamp and attachment shape", () => {
    const { pane } = mount(vi.fn(async () => history([])));
    const recovery = api["__laolaoQueueRecovery"];
    const createdAt = 1_700_000_000_000;
    const card = { id: "old", text: "same words", createdAt };
    const persisted = { role: "user", content: "same words", timestamp: createdAt + 1 };
    expect(recovery.isDelivered(card, [persisted])).toBe(true);
    expect(recovery.isDelivered(card, [{ ...persisted, timestamp: createdAt - 1 }])).toBe(false);
    expect(recovery.isDelivered(card, [{ ...persisted, timestamp: undefined }])).toBe(false);
    expect(recovery.isDelivered(card, [{ ...persisted, role: "assistant" }])).toBe(false);
    expect(recovery.isDelivered(card, [{ ...persisted, content: "different words" }])).toBe(false);
    expect(recovery.isDelivered({ ...card, attachments: [{ id: "photo" }] }, [persisted])).toBe(
      false,
    );
    const photo = {
      role: "user",
      content: [{ type: "image_url", image_url: { url: "synthetic" } }],
      timestamp: createdAt + 1,
    };
    expect(
      recovery.isDelivered({ id: "photo", text: "", createdAt, attachments: [{ id: "photo" }] }, [
        photo,
      ]),
    ).toBe(true);
    // A durable native send identity must never fall back to payload, even for a steer.
    expect(
      recovery.isDelivered({ ...card, sendRunId: "other-run" }, [
        { ...persisted, idempotencyKey: "another-run:user" },
      ]),
    ).toBe(false);
    expect(
      recovery.isDelivered({ ...card, sendRunId: "other-run", kind: "steered" }, [persisted]),
    ).toBe(false);
    expect(
      recovery.isDelivered({ ...card, sendRunId: "exact" }, [
        { ...persisted, content: "normalized text", idempotencyKey: "exact:user" },
      ]),
    ).toBe(true);
    expect(pane.isConnected).toBe(true);
  });

  it("normalizes legacy second/ISO timestamps, rejects invalid and future time, and never borrows a named receipt", () => {
    mount(vi.fn(async () => history([])));
    const recovery = api["__laolaoQueueRecovery"];
    const card = { id: "old", text: "exact words", createdAt: 1000 };
    const row = { role: "user", content: "exact words", timestamp: "1970-01-01T00:16:41.000Z" };
    expect(recovery.isDelivered(card, [row])).toBe(true);
    expect(recovery.isDelivered({ ...card, createdAt: "bad time" }, [row])).toBe(false);
    expect(recovery.isDelivered({ ...card, createdAt: Number.POSITIVE_INFINITY }, [row])).toBe(
      false,
    );
    expect(recovery.isDelivered(card, [{ ...row, timestamp: "bad time" }])).toBe(false);
    expect(recovery.isDelivered(card, [{ ...row, timestamp: Date.now() + 60_000 }])).toBe(false);
    expect(
      recovery.isDelivered({ ...card, createdAt: Date.now() + 60_000 }, [
        { ...row, timestamp: Date.now() + 120_000 },
      ]),
    ).toBe(false);
    expect(
      recovery.isDelivered(card, [{ ...row, idempotencyKey: "another-submission:user" }]),
    ).toBe(false);
    expect(
      recovery.isDelivered({ ...card, text: "", attachments: [{ id: "photo" }] }, [
        { role: "user", attachments: [{ id: "persisted-photo" }], timestamp: 1001 },
      ]),
    ).toBe(true);
  });

  it("never falls back past empty or conflicting receipt fields at different metadata depths", () => {
    mount(vi.fn(async () => history([])));
    const recovery = api["__laolaoQueueRecovery"];
    const card = { id: "legacy", text: "same", createdAt: 1000 };
    const row = {
      role: "user",
      content: "same",
      timestamp: 2000,
      idempotencyKey: "",
      __openclaw: { idempotencyKey: "different:user" },
    };
    expect(recovery.isDelivered(card, [row])).toBe(false);
    expect(
      recovery.isDelivered({ ...card, sendRunId: "exact" }, [
        { ...row, idempotencyKey: "exact:user" },
      ]),
    ).toBe(false);
    expect(
      recovery.isDelivered({ ...card, sendRunId: "exact" }, [
        { ...row, idempotencyKey: "exact:user", __openclaw: { idempotencyKey: "exact:user" } },
      ]),
    ).toBe(true);
  });

  it.each(["attachments", "media"])(
    "uses direct %s-only gateway history as delivery evidence without projecting it into the transcript",
    async (field) => {
      const createdAt = 1_700_000_000_000;
      const req = vi.fn(async () =>
        history([{ role: "user", [field]: [{ id: "photo" }], timestamp: createdAt + 1 }]),
      );
      const { pane, state } = mount(req);
      state.chatRunId = "active";
      state.chatQueue = [
        {
          id: "photo",
          text: "",
          attachments: [{ id: "photo" }],
          createdAt,
          sendState: "waiting-model",
        },
      ];
      state.removeQueuedMessage = vi.fn((id) => {
        state.chatQueue = state.chatQueue?.filter((item) => item.id !== id);
      });
      state.retryQueuedChatMessage = vi.fn();
      expect(await api["__laolaoQueueRecovery"].pruneDelivered(pane)).toEqual(["photo"]);
      expect(state.removeQueuedMessage).toHaveBeenCalledExactlyOnceWith("photo");
      expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
      expect(state.chatMessages).toEqual([]);
    },
  );

  it("keeps pending-send rows out of delivery confirmation and holds possibly submitted legacy cards", async () => {
    const createdAt = 1_700_000_000_000;
    const pending = {
      role: "user",
      content: "possible pending",
      timestamp: createdAt + 1,
      __openclaw: { kind: "pending-send" },
    };
    const req = vi.fn(async (method) =>
      method === "sessions.list" ? rows(false) : history([pending]),
    );
    const { pane, state } = mount(req);
    const card = { id: "pending", text: "possible pending", createdAt, sendState: "waiting-model" };
    state.chatQueue = [card];
    state.removeQueuedMessage = vi.fn();
    state.retryQueuedChatMessage = vi.fn();
    const recovery = api["__laolaoQueueRecovery"];
    expect(recovery.isDelivered(card, [pending])).toBe(false);
    expect(
      recovery.isDelivered({ ...card, sendRunId: "exact" }, [
        { ...pending, idempotencyKey: "exact:user" },
      ]),
    ).toBe(false);
    expect(await recovery.recover(pane)).toBe(false);
    expect(state.chatQueue).toEqual([card]);
    expect(state.removeQueuedMessage).not.toHaveBeenCalled();
    expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
  });

  it("holds a waiting-model card when only another durable receipt has matching payload", async () => {
    const createdAt = 1_700_000_000_000;
    const req = vi.fn(async (method) =>
      method === "sessions.list"
        ? rows(false)
        : history([
            {
              role: "user",
              content: "possibly sent",
              timestamp: createdAt + 1,
              idempotencyKey: "unknown-native-run:user",
            },
          ]),
    );
    const { pane, state } = mount(req);
    const card = { id: "waiting", text: "possibly sent", createdAt, sendState: "waiting-model" };
    state.chatQueue = [card];
    state.removeQueuedMessage = vi.fn();
    state.retryQueuedChatMessage = vi.fn();
    expect(await api["__laolaoQueueRecovery"].recover(pane)).toBe(false);
    expect(state.chatQueue).toEqual([card]);
    expect(state.removeQueuedMessage).not.toHaveBeenCalled();
    expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
  });

  it.each([undefined, "invalid", Date.now() + 60_000])(
    "does not retry a same-payload legacy card if the persisted time is uncertain (%s)",
    async (timestamp) => {
      const createdAt = 1_700_000_000_000;
      const req = vi.fn(async (method) =>
        method === "sessions.list"
          ? rows(false)
          : history([{ role: "user", content: "possible duplicate", timestamp }]),
      );
      const { pane, state } = mount(req);
      const card = {
        id: "waiting",
        text: "possible duplicate",
        createdAt,
        sendState: "waiting-model",
      };
      state.chatQueue = [card];
      state.retryQueuedChatMessage = vi.fn();
      state.removeQueuedMessage = vi.fn();
      expect(await api["__laolaoQueueRecovery"].recover(pane)).toBe(false);
      expect(state.chatQueue).toEqual([card]);
      expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
      expect(state.removeQueuedMessage).not.toHaveBeenCalled();
    },
  );

  it("prunes the first no-ID duplicate then advances only the second behind a verified idle run", async () => {
    const createdAt = 1_700_000_000_000;
    const req = vi.fn(async (method) =>
      method === "sessions.list"
        ? rows(false)
        : history([{ role: "user", content: "repeat", timestamp: createdAt + 2 }]),
    );
    const { pane, state } = mount(req);
    const first = { id: "first", text: "repeat", createdAt, sendState: "waiting-model" };
    const second = { ...first, id: "second", createdAt: createdAt + 1 };
    state.chatQueue = [first, second];
    state.removeQueuedMessage = vi.fn((id) => {
      state.chatQueue = state.chatQueue?.filter((item) => item.id !== id);
    });
    state.retryQueuedChatMessage = vi.fn((id) => {
      expect(state.chatQueue?.find((item) => item.id === id)?.sendState).toBe("waiting-reconnect");
      state.chatQueue = state.chatQueue?.filter((item) => item.id !== id);
    });
    expect(await api["__laolaoQueueRecovery"].recover(pane)).toBe(true);
    expect(state.removeQueuedMessage).toHaveBeenCalledExactlyOnceWith("first");
    expect(state.retryQueuedChatMessage).toHaveBeenCalledExactlyOnceWith("second");
    expect(state.chatQueue).toEqual([]);
  });

  it("reserves durable receipts before no-ID matching and consumes evidence only once across passes", async () => {
    const createdAt = 1_700_000_000_000;
    const persisted = {
      role: "user",
      messageId: "history-1",
      content: "repeat",
      timestamp: createdAt + 10,
    };
    const exact = { ...persisted, messageId: "history-2", idempotencyKey: "native:user" };
    const req = vi.fn(async () => history([persisted, exact]));
    const { pane, state } = mount(req);
    state.chatRunId = "active";
    const first = { id: "first", text: "repeat", createdAt, sessionKey: key };
    const second = { ...first, id: "second", createdAt: createdAt + 1 };
    const receipt = { ...first, id: "durable", sendRunId: "native", createdAt: createdAt + 2 };
    state.chatQueue = [second, receipt, first];
    state.removeQueuedMessage = vi.fn((id) => {
      state.chatQueue = state.chatQueue?.filter((item) => item.id !== id);
    });
    state.retryQueuedChatMessage = vi.fn();
    const recovery = api["__laolaoQueueRecovery"];
    expect(await recovery.pruneDelivered(pane)).toEqual(
      expect.arrayContaining(["first", "durable"]),
    );
    expect(state.chatQueue).toEqual([second]);
    expect(await recovery.pruneDelivered(pane)).toEqual([]);
    expect(state.removeQueuedMessage).toHaveBeenCalledTimes(2);
    expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
  });

  it("does not let anonymous matching borrow a receipt with ambiguous durable owners", async () => {
    const createdAt = 1_700_000_000_000;
    const req = vi.fn(async () =>
      history([
        {
          role: "user",
          content: "repeat",
          timestamp: createdAt + 1,
          idempotencyKey: "native:user",
        },
      ]),
    );
    const { pane, state } = mount(req);
    const anonymous = { id: "old", text: "repeat", createdAt };
    const durableOne = { ...anonymous, id: "one", sendRunId: "native" };
    const durableTwo = { ...durableOne, id: "two" };
    state.chatQueue = [anonymous, durableOne, durableTwo];
    state.removeQueuedMessage = vi.fn();
    expect(await api["__laolaoQueueRecovery"].pruneDelivered(pane)).toEqual([]);
    expect(state.chatQueue).toEqual([anonymous, durableOne, durableTwo]);
    expect(state.removeQueuedMessage).not.toHaveBeenCalled();
  });

  it("recovers only one demonstrably unsent legacy waiting-model card without retrying a possibly submitted one", async () => {
    const createdAt = 1_700_000_000_000;
    const req = vi.fn(async (method) => (method === "sessions.list" ? rows(false) : history([])));
    const { pane, state } = mount(req);
    const one = { id: "waiting", text: "unsent", createdAt, sendState: "waiting-model" };
    const two = { ...one, id: "second-waiting" };
    const unknown = { ...one, id: "accepted", kind: "steered", pendingRunId: "old-run" };
    const durable = { ...one, id: "durable-waiting", sendRunId: "possibly-sent" };
    const started = { ...one, id: "started", sendRequestStartedAtMs: createdAt };
    state.chatQueue = [unknown, durable, started, one, two];
    state.removeQueuedMessage = vi.fn();
    state.retryQueuedChatMessage = vi.fn((id) => {
      expect(state.chatQueue?.find((row) => row.id === id)?.sendState).toBe("waiting-reconnect");
      state.chatQueue = state.chatQueue?.filter((row) => row.id !== id);
    });
    expect(await api["__laolaoQueueRecovery"].recover(pane)).toBe(true);
    expect(state.retryQueuedChatMessage).toHaveBeenCalledExactlyOnceWith("waiting");
    expect(state.chatQueue).toEqual([unknown, durable, started, two]);
    expect(state.removeQueuedMessage).not.toHaveBeenCalled();
  });

  it("does not retry a duplicate unconfirmed legacy row after failed removal or a stale session", async () => {
    const createdAt = 1_700_000_000_000;
    const persisted = { role: "user", content: "already delivered", timestamp: createdAt + 1 };
    const req = vi.fn(async (method) =>
      method === "sessions.list" ? rows(false) : history([persisted]),
    );
    const { pane, state } = mount(req);
    const waiting = {
      id: "waiting",
      text: "already delivered",
      createdAt,
      sendState: "waiting-model",
    };
    state.chatQueue = [waiting];
    state.removeQueuedMessage = vi.fn();
    state.retryQueuedChatMessage = vi.fn();
    expect(await api["__laolaoQueueRecovery"].recover(pane)).toBe(false);
    expect(state.removeQueuedMessage).toHaveBeenCalledExactlyOnceWith("waiting");
    expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
    expect(state.chatQueue).toEqual([waiting]);
  });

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
  it("uses the shared tuning preset in recovery and reads updated page budgets for earlier history", async () => {
    const tuning = createPinkieTuning({});
    tuning.setLevel("saver");
    vi.stubGlobal("PinkieTuning", tuning);
    const req = vi.fn(async (_method, params: Record<string, unknown>) => {
      const offset = Number(params.offset);
      const size = Number(params.limit);
      return history(
        Array.from({ length: size }, (_, i) => msg("persisted-" + (offset + i), "user")),
        true,
        offset + size,
      );
    });
    const { state } = mount(req);
    expect(await api["__laolaoRecoverCurrentChat"]("tuned", { manual: true })).toBe(true);
    expect(req.mock.calls).toEqual(
      [0, 64, 128, 192].map((offset) => [
        "chat.history",
        { sessionKey: key, agentId: "main", offset, limit: 64, maxChars: 120000 },
      ]),
    );
    expect(state.chatMessages).toHaveLength(256);
    expect(state.chatHistoryPagination?.nextOffset).toBe(256);

    tuning.setLevel("standard");
    expect(await api["__laolaoLoadEarlierHistory"]()).toBe(true);
    expect(req.mock.lastCall).toEqual([
      "chat.history",
      { sessionKey: key, agentId: "main", offset: 256, limit: 128, maxChars: 240000 },
    ]);
    expect(state.chatMessages).toHaveLength(384);
    expect(state.chatHistoryPagination?.nextOffset).toBe(384);
  });

  it("preserves a same-incarnation reading span across a bounded offline append and fills its middle", async () => {
    const tuning = createPinkieTuning({});
    tuning.setLevel("saver");
    vi.stubGlobal("PinkieTuning", tuning);
    const persisted = Array.from({ length: 1034 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: i < 10 ? "reading-" + (i + 1) : "offline-added-" + (i - 9),
      __openclaw: { id: "persisted-" + (i + 1) },
    }));
    const req = vi.fn(async (_method, params: Record<string, unknown>) => {
      const end = Math.max(0, persisted.length - Number(params.offset));
      const start = Math.max(0, end - Number(params.limit));
      return {
        ...history(persisted.slice(start, end), start > 0, persisted.length - start),
        totalMessages: persisted.length,
      };
    });
    const { state, pane } = mount(req);
    const reading = persisted.slice(0, 10);
    state.chatMessages = reading;
    state.chatHistoryPagination = { sessionId: "id-A", totalMessages: 10, hasMore: false };
    const follow = vi.fn();
    state.scrollToBottom = follow;
    pane["__pinkieHistoryBrowsing"] = true;
    const resynced = vi.fn();
    window.addEventListener("pinkie:session-resynced", resynced);
    try {
      expect(await api["__laolaoRecoverCurrentChat"]("offline-gap", { manual: true })).toBe(true);
      expect(req.mock.calls).toEqual(
        [0, 64, 128, 192].map((offset) => [
          "chat.history",
          { sessionKey: key, agentId: "main", offset, limit: 64, maxChars: 120000 },
        ]),
      );
      expect(state.chatMessages).toEqual([...reading, ...persisted.slice(-256)]);
      expect(state.chatMessages[0]).toBe(reading[0]);
      expect(state.chatMessages.at(-1)).toBe(persisted.at(-1));
      expect(state.chatHistoryPagination).toStrictEqual({
        sessionId: "id-A",
        totalMessages: 1034,
        hasMore: true,
        nextOffset: 256,
      });
      expect(resynced).toHaveBeenCalledOnce();
      expect(resynced.mock.calls[0][0].detail).toEqual({ sessionKey: key, reason: "offline-gap" });

      // The old reading span precedes the disconnected gap; filling it is not
      // a normal prepend operation until the server pages reach that span.
      pane.loadOlderMessages = vi.fn();
      expect(await api["__laolaoLoadEarlierHistory"](pane)).toBe(true);
      expect(pane.loadOlderMessages).not.toHaveBeenCalled();
      expect(state.chatMessages).toEqual([...reading, ...persisted.slice(-320)]);
      expect(state.chatHistoryPagination?.nextOffset).toBe(320);
      for (let scans = 0; state.chatHistoryPagination?.hasMore; scans++) {
        expect(scans).toBeLessThan(20);
        expect(await api["__laolaoLoadEarlierHistory"](pane)).toBe(true);
      }
      expect(state.chatMessages).toEqual(persisted);
      expect(state.chatMessages[0]).toBe(reading[0]);
      expect(follow).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("pinkie:session-resynced", resynced);
    }
  });

  it("rebases an already-partial reading span at the gap join and rejects a stale gap page", async () => {
    const persisted = Array.from({ length: 3000 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: "message-" + (i + 1),
      __openclaw: { id: "persisted-" + (i + 1) },
    }));
    let count = 1000;
    const serverPage = (offset: number) => {
      const end = Math.max(0, count - offset);
      const start = Math.max(0, end - 128);
      return {
        ...history(persisted.slice(start, end), start > 0, count - start),
        totalMessages: count,
      };
    };
    let pending: { promise: Promise<unknown>; resolve: (value: unknown) => void } | undefined;
    const request = vi.fn(async (_method, params: Record<string, unknown>) =>
      pending ? pending.promise : serverPage(Number(params.offset)),
    );
    const { state, pane } = mount(request);
    expect(await api["__laolaoRecoverCurrentChat"]("start", { manual: true })).toBe(true);
    expect(await api["__laolaoLoadEarlierHistory"](pane)).toBe(true);
    expect(state.chatHistoryPagination?.nextOffset).toBe(640);
    const reading = state.chatMessages[0];
    count = 3000;
    expect(await api["__laolaoRecoverCurrentChat"]("gap", { manual: true })).toBe(true);
    expect(state.chatHistoryPagination?.nextOffset).toBe(512);

    let resolve!: (value: unknown) => void;
    const promise = new Promise<unknown>((done) => {
      resolve = done;
    });
    pending = { promise, resolve };
    const before = state.chatMessages;
    const cursor = state.chatHistoryPagination;
    const loading = api["__laolaoLoadEarlierHistory"](pane);
    pane.attachmentSessionGeneration = 2;
    pending.resolve(serverPage(512));
    expect(await loading).toBe(false);
    pending = undefined;
    expect(state.chatMessages).toBe(before);
    expect(state.chatHistoryPagination).toBe(cursor);

    for (let scans = 0; state.chatHistoryPagination?.hasMore; scans++) {
      expect(scans).toBeLessThan(30);
      const lastCursor = state.chatHistoryPagination.nextOffset!;
      expect(await api["__laolaoLoadEarlierHistory"](pane)).toBe(true);
      const ids = state.chatMessages.map((row) =>
        persisted.indexOf(row as (typeof persisted)[number]),
      );
      expect(ids).toEqual([...new Set(ids)].toSorted((a, b) => a - b));
      expect(state.chatMessages).toContain(reading);
      if (lastCursor === 1920) {
        expect(state.chatHistoryPagination?.nextOffset).toBe(2640);
      }
    }
    expect(state.chatMessages).toEqual(persisted);
    expect(state.chatHistoryPagination?.hasMore).toBe(false);
  });

  it.each(["optimistic", "missing-total", "not-appended", "changing-total", "missing-incarnation"])(
    "does not join an unrelated disjoint recovery span (%s)",
    async (scenario) => {
      const tuning = createPinkieTuning({});
      tuning.setLevel("saver");
      vi.stubGlobal("PinkieTuning", tuning);
      const request = vi.fn(async (_method, params: Record<string, unknown>) => {
        const offset = Number(params.offset);
        return {
          ...history(
            Array.from({ length: 64 }, (_, i) => ({
              role: "user",
              content: "new",
              __openclaw: { id: "new-" + (offset + i) },
            })),
            true,
            offset + 64,
          ),
          sessionId: scenario === "missing-incarnation" && offset === 64 ? undefined : "id-A",
          totalMessages:
            scenario === "not-appended"
              ? 260
              : scenario === "changing-total"
                ? 1024 + offset
                : 1024,
        };
      });
      const { state } = mount(request);
      const old = Array.from({ length: 10 }, (_, i) => ({
        role: "user",
        content: "reading",
        ...(scenario === "optimistic"
          ? { messageId: "optimistic-" + i }
          : { __openclaw: { id: "reading-" + i } }),
      }));
      const pagination = {
        sessionId: "id-A",
        hasMore: false,
        totalMessages: scenario === "missing-total" ? undefined : 10,
      };
      state.chatMessages = old;
      state.chatHistoryPagination = pagination;
      expect(await api["__laolaoRecoverCurrentChat"]("disjoint", { manual: true })).toBe(false);
      expect(state.chatMessages).toBe(old);
      expect(state.chatHistoryPagination).toBe(pagination);
    },
  );

  it("bounds sparse recovery and earlier scans by the configured page count, preserving server cursors", async () => {
    const tuning = createPinkieTuning({});
    tuning.setLevel("saver");
    vi.stubGlobal("PinkieTuning", tuning);
    const req = vi.fn(async (_method, params: Record<string, unknown>) =>
      history(
        Number(params.offset) === 0 ? [msg("tail", "user")] : [],
        true,
        Number(params.offset) + 77,
      ),
    );
    const { state } = mount(req);
    expect(await api["__laolaoRecoverCurrentChat"]("sparse", { manual: true })).toBe(true);
    expect(req.mock.calls.map(([, params]) => params.offset)).toEqual([0, 77, 154, 231, 308, 385]);
    expect(state.chatMessages).toEqual([msg("tail", "user")]);
    expect(state.chatHistoryPagination?.nextOffset).toBe(462);
    req.mockClear();
    expect(await api["__laolaoLoadEarlierHistory"]()).toBe(true);
    expect(req.mock.calls.map(([, params]) => params.offset)).toEqual([
      462, 539, 616, 693, 770, 847,
    ]);
    expect(state.chatMessages).toEqual([msg("tail", "user")]);
    expect(state.chatHistoryPagination?.nextOffset).toBe(924);
  });

  it("rejects malformed history tuning values and preserves the safe default request", async () => {
    vi.stubGlobal("PinkieTuning", {
      num: (name: string) => {
        if (name === "history.maxChars") {
          throw new Error("unavailable");
        }
        return Infinity;
      },
    });
    const req = vi.fn(async () => history([msg("tail", "user")]));
    mount(req);
    expect(await api["__laolaoRecoverCurrentChat"]("invalid", { manual: true })).toBe(true);
    expect(req.mock.calls).toEqual([
      [
        "chat.history",
        { sessionKey: key, agentId: "main", offset: 0, limit: 128, maxChars: 240000 },
      ],
    ]);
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

  it("recovers final history through the independent sidebar when the pane client rejects", async () => {
    const request = vi.fn(async () => {
      throw new Error("native socket poisoned");
    });
    const { state } = mount(request);
    const sidebar = {
      gwRequest: vi.fn(async () => history([msg("fallback-final")])),
    };
    vi.stubGlobal("__laolaoSidebar", sidebar);
    expect(await api["__laolaoRecoverCurrentChat"]("native-rpc-failed", { manual: true })).toBe(
      true,
    );
    expect(state.chatMessages).toEqual([msg("fallback-final")]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(sidebar.gwRequest).toHaveBeenCalledExactlyOnceWith(
      "chat.history",
      { sessionKey: key, agentId: "main", offset: 0, limit: 128, maxChars: 240000 },
      20_000,
    );
    expect(sidebar.gwRequest.mock.contexts[0]).toBe(sidebar);
  });

  it.each([true, false])(
    "read-only recovery survives a missing native client during handoff (connected: %s)",
    async (connected) => {
      const request = vi.fn();
      const { pane, state } = mount(request);
      state.client = undefined;
      state.connected = connected;
      const sidebarRequest = vi.fn(async () => history([msg("handoff-final")]));
      vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
      expect(await api["__laolaoRecoverCurrentChat"]("client-handoff", { manual: true })).toBe(
        true,
      );
      expect(state.chatMessages).toEqual([msg("handoff-final")]);
      expect(request).not.toHaveBeenCalled();
      expect(sidebarRequest).toHaveBeenCalledTimes(1);
      // A working read-only bridge never authorizes queue retry or receipt pruning
      // without the live native connection.
      state.chatQueue = [{ id: "q1", sendRunId: "exact", sessionKey: key, sendAttempts: 0 }];
      state.removeQueuedMessage = vi.fn();
      state.retryQueuedChatMessage = vi.fn();
      expect(await api["__laolaoQueueRecovery"].recover(pane, "handoff")).toBe(false);
      expect(sidebarRequest).toHaveBeenCalledTimes(1);
      expect(state.removeQueuedMessage).not.toHaveBeenCalled();
      expect(state.retryQueuedChatMessage).not.toHaveBeenCalled();
    },
  );

  it("never falls back after a successful but invalid native history response", async () => {
    const request = vi.fn(async () => ({ messages: [], hasMore: true, nextOffset: 0 }));
    const { state } = mount(request);
    state.chatMessages = [msg("existing")];
    const sidebarRequest = vi.fn(async () => history([msg("malformed-fallback")]));
    vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
    expect(await api["__laolaoRecoverCurrentChat"]("invalid-page", { manual: true })).toBe(false);
    expect(state.chatMessages).toEqual([msg("existing")]);
    expect(sidebarRequest).not.toHaveBeenCalled();
  });

  it("discards the partial native scan and restarts history at zero through the sidebar", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(history([msg("native-only-tail")], true, 128))
      .mockRejectedValueOnce(new Error("native socket closed"));
    const { state } = mount(request);
    const sidebarRequest = vi
      .fn()
      .mockResolvedValueOnce(history([msg("sidebar-tail")], true, 25))
      .mockResolvedValueOnce(history([msg("sidebar-user", "user")]));
    vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
    expect(await api["__laolaoRecoverCurrentChat"]("transport-change", { manual: true })).toBe(
      true,
    );
    expect(sidebarRequest.mock.calls.map((call) => call[1])).toEqual([
      { sessionKey: key, agentId: "main", offset: 0, limit: 128, maxChars: 240000 },
      { sessionKey: key, agentId: "main", offset: 25, limit: 128, maxChars: 240000 },
    ]);
    expect(state.chatMessages).toEqual([msg("sidebar-user", "user"), msg("sidebar-tail")]);
  });

  it("never carries a sidebar paging cursor into a later native earlier-page request", async () => {
    const tail = Array.from({ length: 512 }, (_, i) => msg("tail-" + i, "user"));
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error("native temporary failure"))
      .mockResolvedValueOnce(history([tail.at(-1)], true, 1))
      .mockResolvedValueOnce(history([msg("older", "user")]));
    const { state } = mount(request);
    const sidebarRequest = vi.fn(async () => history(tail, true, 777));
    vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
    expect(await api["__laolaoRecoverCurrentChat"]("sidebar-page", { manual: true })).toBe(true);
    expect(state.chatHistoryPagination?.nextOffset).toBe(777);
    expect(await api["__laolaoLoadEarlierHistory"]()).toBe(true);
    expect(request.mock.calls.map((call) => call[1]?.offset)).toEqual([0, 0, 1]);
    expect(sidebarRequest).toHaveBeenCalledTimes(1);
    expect(state.chatMessages[0]).toEqual(msg("older", "user"));
  });

  it("a healthy native history result never asks the fallback owner", async () => {
    const request = vi.fn(async () => history([msg("native-final")]));
    const { state } = mount(request);
    const sidebarRequest = vi.fn();
    vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
    expect(await api["__laolaoRecoverCurrentChat"]("native-ok", { manual: true })).toBe(true);
    expect(state.chatMessages).toEqual([msg("native-final")]);
    expect(sidebarRequest).not.toHaveBeenCalled();
  });

  it("leasing an unused sidebar never clears the current native cursor", async () => {
    const tail = Array.from({ length: 512 }, (_, i) => msg("native-" + i, "user"));
    const request = vi
      .fn()
      .mockResolvedValueOnce(history(tail, true, 128))
      .mockResolvedValueOnce({ messages: [], hasMore: true, nextOffset: 0 });
    const { state } = mount(request);
    expect(await api["__laolaoRecoverCurrentChat"]("native-cursor", { manual: true })).toBe(true);
    const cursor = state.chatHistoryPagination;
    expect(cursor?.nextOffset).toBe(128);
    const sidebarRequest = vi.fn();
    vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
    expect(await api["__laolaoRecoverCurrentChat"]("invalid-native", { manual: true })).toBe(false);
    expect(state.chatHistoryPagination).toBe(cursor);
    expect(state.chatMessages).toEqual(tail);
    expect(sidebarRequest).not.toHaveBeenCalled();
  });

  it("does not start a sidebar request when the native rejection belongs to a stale route", async () => {
    const native = Promise.withResolvers<unknown>();
    const { state } = mount(vi.fn(() => native.promise));
    const sidebarRequest = vi.fn(async () => history([msg("stale-fallback")]));
    vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
    const pending = api["__laolaoRecoverCurrentChat"]("stale-native", { manual: true });
    window.history.replaceState({}, "", "/chat?session=agent:main:B");
    native.reject(new Error("old request"));
    expect(await pending).toBe(false);
    expect(sidebarRequest).not.toHaveBeenCalled();
    expect(state.chatMessages).toEqual([]);
  });

  it.each(["route", "session", "client", "bridge", "new-run"] as const)(
    "discards delayed sidebar history when its %s lease changes",
    async (fence) => {
      const { state } = mount(
        vi.fn(async () => {
          throw new Error("native socket poisoned");
        }),
      );
      const fallback = Promise.withResolvers<unknown>();
      const sidebarRequest = vi.fn(() => fallback.promise);
      vi.stubGlobal("__laolaoSidebar", { gwRequest: sidebarRequest });
      const pending = api["__laolaoRecoverCurrentChat"]("fallback-pending", { manual: true });
      await vi.waitFor(() => expect(sidebarRequest).toHaveBeenCalledTimes(1));
      if (fence === "route") {
        window.history.replaceState({}, "", "/chat?session=agent:main:B");
      } else if (fence === "session") {
        state.currentSessionId = "id-B";
      } else if (fence === "client") {
        state.client = { request: vi.fn() };
      } else if (fence === "bridge") {
        vi.stubGlobal("__laolaoSidebar", { gwRequest: vi.fn() });
      } else {
        state.chatRunId = "new";
      }
      fallback.resolve(history([msg("stale-fallback")]));
      expect(await pending).toBe(false);
      expect(state.chatMessages).toEqual([]);
    },
  );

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
