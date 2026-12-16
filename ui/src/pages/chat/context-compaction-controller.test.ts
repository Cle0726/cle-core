import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createContextCompactionController,
  startContextCompactionController,
  USAGE_CACHE_TTL_MS,
  USAGE_REFRESH_FOLLOWUP_MS,
  type PinkieContextCompactBridge,
  type ContextCompactionRequestFn,
} from "./context-compaction-controller.ts";
import { compactionStorageKey, type CompactionStorage } from "./context-compaction.ts";

function createMemoryStorage(): CompactionStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

function createFakeTimers() {
  let nextId = 1;
  const tasks = new Map<number, { cb: () => void; ms: number }>();
  return {
    setTimeoutFn: (cb: () => void, ms: number): ReturnType<typeof setTimeout> => {
      const id = nextId;
      nextId += 1;
      tasks.set(id, { cb, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id: ReturnType<typeof setTimeout>): void => {
      tasks.delete(id as unknown as number);
    },
    flushAll(): void {
      const entries = [...tasks.entries()];
      tasks.clear();
      for (const [, task] of entries) {
        task.cb();
      }
    },
    pendingCount(): number {
      return tasks.size;
    },
  };
}

const g = globalThis as unknown as Record<string, unknown>;

describe("context-compaction-controller", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    delete g["__laolaoContextCompact"];
    const pinkie = g["Pinkie"] as Record<string, unknown> | undefined;
    if (pinkie && Object.hasOwn(pinkie, "contextCompact")) {
      delete pinkie["contextCompact"];
    }
  });

  it("tracks live session.message prompt tokens and clears live override once run ends", async () => {
    const storage = createMemoryStorage();
    const key = "agent:main:main";
    let now = 1_000_000;
    const request = vi.fn(async () => ({
      sessions: [{ key, totalTokens: 120_000, contextTokens: 1_000_000, hasActiveRun: false }],
      defaults: { contextTokens: 1_000_000 },
    }));

    const controller = createContextCompactionController({
      getSessionKey: () => key,
      request: request as unknown as ContextCompactionRequestFn,
      storage,
      now: () => now,
      isLegacyActive: () => false,
    });
    controller.seedUsage(key, { totalTokens: 100_000, contextTokens: 1_000_000 }, null);

    const handled = controller.handleGatewayEvent("session.message", {
      sessionKey: key,
      message: {
        role: "assistant",
        usage: { input: 150_000, cacheRead: 50_000, cacheWrite: 10_000 },
      },
    });
    expect(handled).toBe(true);
    expect(controller.currentUsage()?.used).toBe(210_000);
    expect(controller.currentUsage()?.percent).toBe(21);

    // Fetch after run ends (hasActiveRun: false) drops live override and uses stored session total.
    now += USAGE_CACHE_TTL_MS + 1;
    const settled = await controller.fetchContextCapacity();
    expect(settled?.used).toBe(120_000);
    expect(settled?.percent).toBe(12);
    controller.dispose();
  });

  it("handles automatic compaction start -> retrying -> matching terminal runId and ignores mismatched runId", () => {
    const storage = createMemoryStorage();
    const timers = createFakeTimers();
    const key = "agent:thinking:thread-1";
    let now = 2_000_000;
    const request = vi.fn(async () => ({
      sessions: [{ key, totalTokens: 80_000, contextTokens: 200_000, compactionCount: 2 }],
      defaults: { contextTokens: 200_000 },
    }));

    const controller = createContextCompactionController({
      getSessionKey: () => key,
      request: request as unknown as ContextCompactionRequestFn,
      storage,
      now: () => now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      isLegacyActive: () => false,
    });
    controller.seedUsage(
      key,
      { totalTokens: 180_000, contextTokens: 200_000, compactionCount: 1 },
      null,
    );

    expect(
      controller.handleGatewayEvent("agent", {
        sessionKey: key,
        stream: "compaction",
        runId: "run-1",
        data: { phase: "start" },
      }),
    ).toBe(true);
    expect(controller.readCompactionState(key)?.phase).toBe("active");
    expect(controller.readCompactionState(key)?.beforeTokens).toBe(180_000);

    now += 3_000;
    expect(
      controller.handleGatewayEvent("agent", {
        sessionKey: key,
        stream: "compaction",
        runId: "run-1",
        data: { phase: "end", completed: true, willRetry: true },
      }),
    ).toBe(true);
    expect(controller.readCompactionState(key)?.phase).toBe("retrying");

    // Different runId terminal event must NOT clear this retrying notice.
    controller.handleGatewayEvent("chat", {
      sessionKey: key,
      state: "final",
      runId: "run-other",
    });
    expect(controller.readCompactionState(key)?.phase).toBe("retrying");

    // Matching runId clears retrying notice into complete and schedules usage refresh.
    now += 2_000;
    expect(
      controller.handleGatewayEvent("agent", {
        sessionKey: key,
        stream: "lifecycle",
        runId: "run-1",
        data: { phase: "end" },
      }),
    ).toBe(true);
    expect(controller.readCompactionState(key)?.phase).toBe("complete");
    expect(timers.pendingCount()).toBe(1);
    controller.dispose();
  });

  it("quietly drops active notice on preflight skipped event", () => {
    const storage = createMemoryStorage();
    const key = "agent:main:main";
    const controller = createContextCompactionController({
      getSessionKey: () => key,
      storage,
      now: () => 3_000_000,
      isLegacyActive: () => false,
    });

    controller.handleGatewayEvent("agent", {
      sessionKey: key,
      stream: "compaction",
      runId: "run-pre",
      data: { phase: "start" },
    });
    expect(controller.readCompactionState(key)?.phase).toBe("active");

    expect(
      controller.handleGatewayEvent("agent", {
        sessionKey: key,
        stream: "compaction",
        runId: "run-pre",
        data: { phase: "end", preflight: true, skipped: true },
      }),
    ).toBe(true);
    expect(controller.readCompactionState(key)).toBeNull();
    expect(storage.data.has(compactionStorageKey(key))).toBe(false);
    controller.dispose();
  });

  it("executes manual compact() RPC with tokensBefore/tokensAfter, dispatches sessions-changed, and handles skipped & failed", async () => {
    const storage = createMemoryStorage();
    const timers = createFakeTimers();
    const target = new EventTarget();
    let sessionsChangedCount = 0;
    target.addEventListener("laolao:sessions-changed", () => {
      sessionsChangedCount += 1;
    });

    const key = "agent:project:alpha";
    let mode: "complete" | "skipped" | "not_ok" | "throw" = "complete";
    const request = vi.fn(async (method: string, params?: unknown) => {
      if (method === "sessions.list") {
        return {
          sessions: [{ key, totalTokens: 64_000, contextTokens: 200_000 }],
          defaults: { contextTokens: 200_000 },
        };
      }
      if (method === "sessions.compact") {
        expect(params).toEqual({ key, agentId: "project" });
        if (mode === "complete") {
          return {
            ok: true,
            compacted: true,
            result: { tokensBefore: 160_000, tokensAfter: 64_000 },
          };
        }
        if (mode === "skipped") {
          return { ok: true, compacted: false };
        }
        if (mode === "not_ok") {
          return { ok: false, compacted: false };
        }
        throw new Error("gateway timeout");
      }
      return null;
    });

    const controller = createContextCompactionController({
      getSessionKey: () => key,
      request: request as unknown as ContextCompactionRequestFn,
      storage,
      windowTarget: target,
      now: () => 4_000_000,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      isLegacyActive: () => false,
    });

    const okRes = await controller.compact();
    expect(okRes.ok).toBe(true);
    expect(okRes.outcome).toBe("complete");
    expect(okRes.state?.beforeTokens).toBe(160_000);
    expect(okRes.state?.afterTokens).toBe(64_000);
    expect(sessionsChangedCount).toBe(1);

    mode = "skipped";
    const skipRes = await controller.compact();
    expect(skipRes.ok).toBe(true);
    expect(skipRes.outcome).toBe("skipped");
    expect(skipRes.state?.phase).toBe("skipped");

    mode = "not_ok";
    const notOkRes = await controller.compact();
    expect(notOkRes.ok).toBe(false);
    expect(notOkRes.outcome).toBe("failed");
    expect(notOkRes.state?.phase).toBe("failed");

    mode = "throw";
    const failRes = await controller.compact();
    expect(failRes.ok).toBe(false);
    expect(failRes.outcome).toBe("failed");
    expect(failRes.reason).toContain("gateway timeout");

    // Follow-up refresh timer fires cleanly without error.
    expect(USAGE_REFRESH_FOLLOWUP_MS).toBe(1800);
    timers.flushAll();
    controller.dispose();
  });

  it("blocks compact() when streaming, busy, subagent session, or request unavailable", async () => {
    const storage = createMemoryStorage();
    let sessionKey = "agent:main:main";
    let runActive = true;
    let resolveRpc = null as ((v: unknown) => void) | null;
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRpc = resolve;
        }),
    );

    const controller = createContextCompactionController({
      getSessionKey: () => sessionKey,
      isRunActive: () => runActive,
      request: request as unknown as ContextCompactionRequestFn,
      storage,
      isLegacyActive: () => false,
    });

    expect(await controller.compact()).toMatchObject({
      ok: false,
      outcome: "blocked",
      reason: "streaming",
    });

    runActive = false;
    sessionKey = "agent:main:subagent:worker-1";
    expect(await controller.compact()).toMatchObject({
      ok: false,
      outcome: "blocked",
      reason: "unavailable",
    });

    sessionKey = "agent:main:main";
    const first = controller.compact();
    expect(await controller.compact()).toMatchObject({
      ok: false,
      outcome: "blocked",
      reason: "busy",
    });
    resolveRpc?.({ ok: true, compacted: true });
    expect((await first).outcome).toBe("complete");

    const offline = createContextCompactionController({
      getSessionKey: () => "agent:main:main",
      request: null,
      storage,
      isLegacyActive: () => false,
    });
    expect(await offline.compact()).toMatchObject({
      ok: false,
      outcome: "blocked",
      reason: "unavailable",
    });

    controller.dispose();
    offline.dispose();
  });

  it("caches fetchContextCapacity for 15s, dedupes in-flight fetches, and reconciles active compaction", async () => {
    const storage = createMemoryStorage();
    const key = "agent:learning:lesson-1";
    let now = 5_000_000;
    let resolveFetch = null as ((v: unknown) => void) | null;
    let listCalls = 0;

    const request = vi.fn(() => {
      listCalls += 1;
      return new Promise((resolve) => {
        resolveFetch = resolve;
      });
    });

    const controller = createContextCompactionController({
      getSessionKey: () => key,
      request: request as unknown as ContextCompactionRequestFn,
      storage,
      now: () => now,
      isLegacyActive: () => false,
    });

    // Seed an active compaction with beforeTokens=150_000, beforeCount=1
    controller.seedUsage(
      key,
      { totalTokens: 150_000, contextTokens: 200_000, compactionCount: 1 },
      null,
    );
    controller.handleGatewayEvent("session.operation", {
      sessionKey: key,
      operation: "compact",
      phase: "start",
      operationId: "op-1",
    });
    expect(controller.readCompactionState(key)?.phase).toBe("active");

    // In-flight deduplication: two forced fetches share one RPC.
    const p1 = controller.fetchContextCapacity({ force: true });
    const p2 = controller.fetchContextCapacity({ force: true });
    expect(listCalls).toBe(1);
    resolveFetch?.({
      sessions: [{ key, totalTokens: 50_000, contextTokens: 200_000, compactionCount: 2 }],
      defaults: { contextTokens: 200_000 },
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1?.used).toBe(50_000);
    expect(r2?.used).toBe(50_000);
    // Reconciliation auto-completed the active compaction!
    expect(controller.readCompactionState(key)?.phase).toBe("complete");
    expect(controller.readCompactionState(key)?.afterTokens).toBe(50_000);

    // Within 15s TTL: cached result returned without new RPC.
    now += USAGE_CACHE_TTL_MS - 1_000;
    await controller.fetchContextCapacity();
    expect(listCalls).toBe(1);

    // Past 15s TTL: triggers a fresh RPC.
    now += 2_000;
    const p3 = controller.fetchContextCapacity();
    expect(listCalls).toBe(2);
    resolveFetch?.({
      sessions: [{ key, totalTokens: 55_000, contextTokens: 200_000, compactionCount: 2 }],
      defaults: { contextTokens: 200_000 },
    });
    expect((await p3)?.used).toBe(55_000);
    controller.dispose();
  });

  it("refreshes the selected session during a pending fetch and ignores superseded responses", async () => {
    const a = "agent:main:first";
    const b = "agent:main:second";
    let key = a;
    const replies: Array<(value: unknown) => void> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          replies.push(resolve);
        }),
    );
    const controller = createContextCompactionController({
      getSessionKey: () => key,
      request: request as unknown as ContextCompactionRequestFn,
      storage: createMemoryStorage(),
      isLegacyActive: () => false,
    });
    cleanups.push(controller.dispose);
    const reply = (i: number, sessionKey: string, tokens: number) =>
      replies[i]({ sessions: [{ key: sessionKey, totalTokens: tokens, contextTokens: 100 }] });

    const firstA = controller.fetchContextCapacity();
    key = b;
    const firstB = controller.fetchContextCapacity();
    expect(controller.fetchContextCapacity({ force: true })).toBe(firstB);
    expect(request).toHaveBeenCalledTimes(2);
    reply(1, b, 27);
    expect((await firstB)?.used).toBe(27);
    expect(controller.getSnapshot().usage?.used).toBe(27);

    key = a;
    const latestA = controller.fetchContextCapacity();
    expect(request).toHaveBeenCalledTimes(3);
    reply(0, a, 11);
    expect(await firstA).toBeNull();
    expect(controller.getSnapshot().usage).toBeNull();
    expect(controller.fetchContextCapacity({ force: true })).toBe(latestA);
    reply(2, a, 42);
    expect((await latestA)?.used).toBe(42);
    expect(controller.getSnapshot().usage?.used).toBe(42);
  });

  it("renders standard and Metre getSnapshot() view-models and isolates usage across session switches", () => {
    const storage = createMemoryStorage();
    let key = "agent:metre:score-1";
    let now = 6_000_000;
    const controller = createContextCompactionController({
      getSessionKey: () => key,
      storage,
      now: () => now,
      isLegacyActive: () => false,
    });

    controller.seedUsage(
      key,
      {
        totalTokens: 120_000,
        contextTokens: 200_000,
        pinkieCompactionBudget: { window: 200_000, threshold: 160_000, triggerRatio: 0.8 },
        pinkieContextBreakdown: { tools: 40_000, rules: 8_000, files: 12_000, skills: 4_000 },
      },
      null,
    );

    const stdSnap = controller.getSnapshot({ metre: false, streaming: false });
    expect(stdSnap.viewer.headTitle).toBe("上下文");
    expect(stdSnap.viewer.percentText).toBe("60%");
    expect(stdSnap.viewer.compactButton).toEqual({ text: "现在整理上下文", disabled: false });
    expect(stdSnap.viewer.rows.some((r) => r.id === "reserve" && r.label === "自动整理预留")).toBe(
      true,
    );

    const metreStreamingSnap = controller.getSnapshot({ metre: true, streaming: true });
    expect(metreStreamingSnap.viewer.headTitle).toBe("谱纸");
    expect(metreStreamingSnap.viewer.compactButton).toEqual({
      text: "这一段奏完再誊清",
      disabled: true,
    });
    expect(
      metreStreamingSnap.viewer.rows.some((r) => r.id === "reserve" && r.label === "誊清前留白"),
    ).toBe(true);

    // Active compaction updates button copy & notice elapsed timer.
    controller.handleGatewayEvent("agent", {
      sessionKey: key,
      stream: "compaction",
      runId: "r-metre",
      data: { phase: "start" },
    });
    now += 65_000;
    const activeSnap = controller.getSnapshot({ metre: true, streaming: false });
    expect(activeSnap.viewer.compactButton).toEqual({ text: "正在誊清…", disabled: true });
    expect(activeSnap.notice?.message).toBe("正在整理上下文");
    expect(activeSnap.notice?.elapsed).toBe("已用时 1:05");

    // Switching session isolates stale usage from previous key.
    key = "agent:metre:score-2";
    const switchedSnap = controller.getSnapshot({ metre: true });
    expect(switchedSnap.usage).toBeNull();
    expect(switchedSnap.viewer.percentText).toBe("—");
    expect(switchedSnap.viewer.compactButton.disabled).toBe(true);
    controller.dispose();
  });

  it("coexists safely with legacy window.__laolaoContextCompact and suppresses passive side effects", () => {
    const legacySentinel = { legacy: true };
    g["__laolaoContextCompact"] = legacySentinel;

    const storage = createMemoryStorage();
    const request = vi.fn(async () => ({ sessions: [] }));
    const target = new EventTarget();
    const key = "agent:main:main";

    const handle = startContextCompactionController({
      getSessionKey: () => key,
      request: request as unknown as ContextCompactionRequestFn,
      storage,
      windowTarget: target,
      now: () => 7_000_000,
    });
    cleanups.push(handle);

    // Legacy global is untouched while native window.Pinkie.contextCompact is installed.
    expect(g["__laolaoContextCompact"]).toBe(legacySentinel);
    const pinkie = g["Pinkie"] as Record<string, unknown>;
    expect(pinkie["contextCompact"]).toBeDefined();

    // Passive gateway events & laolao:sessions-changed do not fight legacy storage or RPC.
    expect(
      handle.handleGatewayEvent("agent", {
        sessionKey: key,
        stream: "compaction",
        runId: "r-leg",
        data: { phase: "start" },
      }),
    ).toBe(false);
    expect(storage.data.size).toBe(0);
    target.dispatchEvent(new Event("laolao:sessions-changed"));
    expect(request).not.toHaveBeenCalled();

    // Explicit bridge invocation (including legacy CustomEvent shape) still works.
    const bridge = pinkie["contextCompact"] as PinkieContextCompactBridge;
    expect(
      bridge.handleCompactionEvent({
        detail: {
          event: "agent",
          payload: {
            sessionKey: key,
            stream: "compaction",
            runId: "r-explicit",
            data: { phase: "start" },
          },
        },
      }),
    ).toBe(true);
    expect(handle.readCompactionState(key)?.phase).toBe("active");

    handle();
    // Dispose leaves legacy global intact and cleans up native Pinkie.contextCompact.
    expect(g["__laolaoContextCompact"]).toBe(legacySentinel);
    expect(
      (g["Pinkie"] as Record<string, unknown> | undefined)?.["contextCompact"],
    ).toBeUndefined();
  });

  it("ref-counts window.Pinkie.contextCompact and compat window.__laolaoContextCompact across multiple panes", () => {
    const storage = createMemoryStorage();
    const target = new EventTarget();
    let pane1Active = false;
    let pane2Active = true;

    const pane1 = startContextCompactionController({
      isActive: () => pane1Active,
      getSessionKey: () => "agent:main:pane-1",
      storage,
      windowTarget: target,
    });
    cleanups.push(pane1);

    const pane2 = startContextCompactionController({
      isActive: () => pane2Active,
      getSessionKey: () => "agent:main:pane-2",
      storage,
      windowTarget: target,
    });
    cleanups.push(pane2);

    const pinkie = g["Pinkie"] as Record<string, unknown>;
    const bridge = pinkie["contextCompact"] as PinkieContextCompactBridge;
    expect(bridge).toBeDefined();
    expect(g["__laolaoContextCompact"]).toBe(bridge);
    expect(bridge.currentSessionKey()).toBe("agent:main:pane-2");

    // Passive window pinkie:gateway-event works natively when legacy is absent (not mistaken for legacy!).
    target.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: {
          event: "agent",
          payload: {
            sessionKey: "agent:main:pane-2",
            stream: "compaction",
            runId: "r-native",
            data: { phase: "start" },
          },
        },
      }),
    );
    expect(pane2.readCompactionState("agent:main:pane-2")?.phase).toBe("active");

    // Disposing pane2 keeps bridge alive for pane1.
    pane2Active = false;
    pane1Active = true;
    pane2.dispose();
    expect((g["Pinkie"] as Record<string, unknown>)["contextCompact"]).toBe(bridge);
    expect(bridge.currentSessionKey()).toBe("agent:main:pane-1");

    // Disposing last pane tears down both bridge slots cleanly.
    pane1.dispose();
    expect(
      (g["Pinkie"] as Record<string, unknown> | undefined)?.["contextCompact"],
    ).toBeUndefined();
    expect(g["__laolaoContextCompact"]).toBeUndefined();
  });
});
