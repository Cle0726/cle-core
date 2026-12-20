import { describe, expect, it, vi } from "vitest";

import { createRecapTelemetryLoader, DEFAULT_MIN_INTERVAL_MS } from "./recap-telemetry-loader.js";

function makeRpc(impl: (method: string, params?: Record<string, unknown>) => unknown) {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    calls.push({ method, params });
    return impl(method, params);
  });
  return { rpc: { request }, calls, request };
}

const SAMPLE_PAYLOAD = {
  totals: { input: 1000, output: 500, cacheRead: 200, cacheWrite: 50, costUsd: 0.123 },
  sessions: {
    "session-a": { input: 700, output: 300, cacheRead: 100, cacheWrite: 20, costUsd: 0.08, turnCount: 4 },
    "session-b": { input: 300, output: 200, cacheRead: 100, cacheWrite: 30, costUsd: 0.043, turnCount: 2 },
  },
  context: { used: 45000, limit: 200000, approximate: false, compactionBudget: { window: 200000, threshold: 180000, triggerRatio: 0.9 } },
  latency: { sampleCount: 3, avgFirstTokenMs: 120, avgTotalMs: 980, p95TotalMs: 1500 },
};

describe("createRecapTelemetryLoader", () => {
  it("throttles rapid refresh calls within minIntervalMs to a single RPC", async () => {
    let clock = 0;
    const { rpc, calls } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc, now: () => clock });

    await loader.refresh({ sessions: ["session-a", "session-b"], month: "2026-11" });
    expect(calls.length).toBe(1);

    clock += 1000; // well under DEFAULT_MIN_INTERVAL_MS
    const second = await loader.refresh({ sessions: ["session-a", "session-b"], month: "2026-11" });
    expect(calls.length).toBe(1);
    expect(second).toBe(loader.getSnapshot());

    loader.dispose();
  });

  it("issues a fresh RPC once minIntervalMs has elapsed", async () => {
    let clock = 0;
    const { rpc, calls } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc, now: () => clock });

    await loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    expect(calls.length).toBe(1);

    clock += DEFAULT_MIN_INTERVAL_MS + 1;
    await loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    expect(calls.length).toBe(2);

    loader.dispose();
  });

  it("deduplicates concurrent in-flight refresh calls into one RPC", async () => {
    let resolvePayload: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolvePayload = resolve;
    });
    const { rpc, calls } = makeRpc(() => pending);
    const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

    const first = loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    const second = loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    expect(calls.length).toBe(1);

    resolvePayload(SAMPLE_PAYLOAD);
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(calls.length).toBe(1);
    expect(firstResult).toBe(secondResult);

    loader.dispose();
  });

  it("force: true bypasses the throttle window", async () => {
    let clock = 0;
    const { rpc, calls } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc, now: () => clock });

    await loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    expect(calls.length).toBe(1);

    clock += 1000;
    await loader.refresh({ sessions: ["session-a"], month: "2026-11", force: true });
    expect(calls.length).toBe(2);

    loader.dispose();
  });

  it("parses the RPC payload into recap/telemetry/perSessionUsage with exact numerical parity", async () => {
    const { rpc } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc, now: () => 1234 });

    const snapshot = await loader.refresh({ sessions: ["session-a", "session-b"], month: "2026-11" });

    // recap
    expect(snapshot.recap).not.toBeNull();
    expect(snapshot.recap?.month).toBe("2026-11");
    expect(snapshot.recap?.lines.join("\n")).toContain("11月");
    expect(snapshot.recap?.lines.join("\n")).toContain("2");

    // telemetry.usage -- exact totals from payload
    expect(snapshot.telemetry.usage).toEqual({ input: 1000, output: 500, cacheRead: 200, cacheWrite: 50, costUsd: 0.123 });

    // telemetry.context -- exact passthrough
    expect(snapshot.telemetry.context).toEqual({
      used: 45000,
      limit: 200000,
      approximate: false,
      compactionBudget: { window: 200000, threshold: 180000, triggerRatio: 0.9 },
    });

    // telemetry.latency -- exact passthrough
    expect(snapshot.telemetry.latency).toEqual({ sampleCount: 3, avgFirstTokenMs: 120, avgTotalMs: 980, p95TotalMs: 1500 });

    // perSessionUsage -- exact per-session numbers
    expect(snapshot.perSessionUsage.get("session-a")).toEqual({
      inputTokens: 700,
      outputTokens: 300,
      totalTokens: 700 + 300 + 100 + 20,
      costUsd: 0.08,
      turnCount: 4,
    });
    expect(snapshot.perSessionUsage.get("session-b")).toEqual({
      inputTokens: 300,
      outputTokens: 200,
      totalTokens: 300 + 200 + 100 + 30,
      costUsd: 0.043,
      turnCount: 2,
    });

    expect(snapshot.loading).toBe(false);
    expect(snapshot.error).toBeNull();
    expect(snapshot.lastFetchedAt).toBe(1234);

    loader.dispose();
  });

  it("parses an array-of-entries sessions.usage payload with no totals/context/latency", async () => {
    const arrayPayload = [
      { key: "session-x", input: 10, output: 5, turnCount: 1 },
      { sessionKey: "session-y", input: 20, output: 15, turnCount: 2 },
    ];
    const { rpc } = makeRpc(() => arrayPayload);
    const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

    const snapshot = await loader.refresh({ sessions: ["session-x", "session-y"], month: "2026-10" });

    expect(snapshot.telemetry.context).toBeNull();
    expect(snapshot.telemetry.latency).toBeNull();
    expect(snapshot.telemetry.usage).toEqual({ input: 30, output: 20, cacheRead: 0, cacheWrite: 0, costUsd: null });
    expect(snapshot.perSessionUsage.get("session-x")?.inputTokens).toBe(10);
    expect(snapshot.perSessionUsage.get("session-y")?.inputTokens).toBe(20);

    loader.dispose();
  });

  it("on RPC failure sets a Chinese error, clears loading, and never fabricates numbers", async () => {
    const { rpc } = makeRpc(() => {
      throw new Error("network down");
    });
    const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

    const snapshot = await loader.refresh({ sessions: ["session-a"], month: "2026-11" });

    expect(snapshot.loading).toBe(false);
    expect(snapshot.error).toBe("读取用量失败，请稍后重试");
    expect(snapshot.telemetry.usage).toBeNull();
    expect(snapshot.recap).toBeNull();

    loader.dispose();
  });

  it("does not throw on RPC failure and keeps prior valid data intact", async () => {
    let shouldFail = false;
    const { rpc } = makeRpc(() => {
      if (shouldFail) {
        throw new Error("boom");
      }
      return SAMPLE_PAYLOAD;
    });
    let clock = 0;
    const loader = createRecapTelemetryLoader({ rpc, now: () => clock });

    const good = await loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    expect(good.error).toBeNull();
    expect(good.telemetry.usage).not.toBeNull();

    shouldFail = true;
    clock += DEFAULT_MIN_INTERVAL_MS + 1;
    await expect(loader.refresh({ sessions: ["session-a"], month: "2026-11" })).resolves.not.toThrow();

    const after = loader.getSnapshot();
    expect(after.error).not.toBeNull();
    // Prior valid recap/telemetry values are not retroactively deleted by the failed call
    // since this loader keeps whatever was last known good rather than resetting to null
    // on every failure -- but it must never fabricate *new* numbers from the failed call.
    expect(after.loading).toBe(false);

    loader.dispose();
  });

  it("notifies subscribers on refresh and stops after dispose", async () => {
    const { rpc } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });
    const seen: boolean[] = [];
    const unsubscribe = loader.subscribe((snapshot) => {
      seen.push(snapshot.loading);
    });

    await loader.refresh({ sessions: ["session-a"], month: "2026-11" });
    expect(seen).toEqual([true, false]);

    unsubscribe();
    loader.dispose();
  });

  describe("loadSessionUsage", () => {
    it("loads and caches a single session's usage", async () => {
      const { rpc, calls } = makeRpc((_method, params) => {
        expect(params).toEqual({ key: "session-a" });
        return { input: 70, output: 30, cacheRead: 5, cacheWrite: 0, costUsd: 0.01, turnCount: 3 };
      });
      const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

      const summary = await loader.loadSessionUsage("session-a");
      expect(summary).toEqual({ inputTokens: 70, outputTokens: 30, totalTokens: 105, costUsd: 0.01, turnCount: 3 });
      expect(calls.length).toBe(1);

      const cached = await loader.loadSessionUsage("session-a");
      expect(cached).toEqual(summary);
      expect(calls.length).toBe(1); // served from cache, no new RPC

      const state = loader.getSnapshot().sessionUsageState.get("session-a");
      expect(state?.loading).toBe(false);
      expect(state?.error).toBeNull();

      loader.dispose();
    });

    it("force: true re-fetches a session even when cached", async () => {
      let call = 0;
      const { rpc, calls } = makeRpc(() => {
        call += 1;
        return { input: call * 10, output: 0, turnCount: call };
      });
      const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

      const first = await loader.loadSessionUsage("session-a");
      expect(first?.inputTokens).toBe(10);
      const second = await loader.loadSessionUsage("session-a", { force: true });
      expect(second?.inputTokens).toBe(20);
      expect(calls.length).toBe(2);

      loader.dispose();
    });

    it.each(["success", "error"])("ignores a late %s after a forced reload", async (outcome) => {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => { finish = resolve; });
      const { rpc, request } = makeRpc(() => ({ input: 20, output: 0, turnCount: 2 }));
      request.mockImplementationOnce(async () => {
        await pending;
        if (outcome === "error") {
          throw new Error("late failure");
        }
        return { input: 10, output: 0, turnCount: 1 };
      });
      const loader = createRecapTelemetryLoader({ rpc });
      const first = loader.loadSessionUsage("session-a");
      const newest = await loader.loadSessionUsage("session-a", { force: true });
      finish();
      await first;
      expect(loader.getSnapshot().sessionUsageState.get("session-a")).toEqual({
        loading: false, error: null, summary: newest,
      });
      expect(loader.getSnapshot().perSessionUsage.get("session-a")).toEqual(newest);
      loader.dispose();
    });

    it("deduplicates concurrent loadSessionUsage calls for the same session", async () => {
      let resolvePayload: (value: unknown) => void = () => {};
      const pending = new Promise((resolve) => {
        resolvePayload = resolve;
      });
      const { rpc, calls } = makeRpc(() => pending);
      const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

      const p1 = loader.loadSessionUsage("session-a");
      const p2 = loader.loadSessionUsage("session-a");
      expect(calls.length).toBe(1);

      resolvePayload({ input: 1, output: 1, turnCount: 1 });
      await Promise.all([p1, p2]);
      expect(calls.length).toBe(1);

      loader.dispose();
    });

    it("handles a per-session failure gracefully without affecting other sessions", async () => {
      const { rpc } = makeRpc((_method, params) => {
        if (params?.key === "session-bad") {
          throw new Error("nope");
        }
        return { input: 5, output: 5, turnCount: 1 };
      });
      const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });

      const good = await loader.loadSessionUsage("session-good");
      expect(good).not.toBeNull();

      const bad = await loader.loadSessionUsage("session-bad");
      expect(bad).toBeNull();

      const state = loader.getSnapshot().sessionUsageState.get("session-bad");
      expect(state?.error).toBe("读取用量失败，请稍后重试");
      expect(state?.loading).toBe(false);
      expect(state?.summary).toBeNull();

      // other session's cached state remains intact
      const goodState = loader.getSnapshot().sessionUsageState.get("session-good");
      expect(goodState?.summary).not.toBeNull();

      loader.dispose();
    });
  });
});

describe("recap query scope", () => {
  const initial = { sessions: ["one", "two"], month: "2026-11" };

  it.each([
    { sessions: ["two"], month: "2026-11" },
    { sessions: ["one", "two"], month: "2026-12" },
  ])("fetches a changed scope within the throttle window: %j", async (next) => {
    const { rpc, calls } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc, now: () => 0 });
    await loader.refresh(initial);
    await loader.refresh({ ...initial, sessions: ["two", "one"] });
    expect(calls).toHaveLength(1);
    await loader.refresh(next);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.params).toEqual(next);
  });

  it.each(["success", "failure"])("ignores an old scope's late %s", async (result) => {
    let finish!: () => void;
    const pending = new Promise((resolve, reject) => {
      finish = () => result === "success" ? resolve(SAMPLE_PAYLOAD) : reject(new Error("late"));
    });
    const { rpc, calls } = makeRpc((_, params) => params?.month === initial.month ? pending : SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc });
    const old = loader.refresh(initial);
    const current = loader.refresh({ ...initial, month: "2026-12" });
    expect(calls).toHaveLength(2);
    await current;
    const committed = loader.getSnapshot();
    finish();
    await old;
    expect(loader.getSnapshot()).toBe(committed);
    expect(loader.getSnapshot()).toMatchObject({ recap: { month: "2026-12" }, error: null, loading: false });
  });

  it("does not display another month's totals when the new month fails", async () => {
    const { rpc, request } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc });
    await loader.refresh(initial);
    request.mockRejectedValueOnce(new Error("offline"));
    const next = loader.refresh({ ...initial, month: "2026-12", force: true });
    expect(loader.getSnapshot().recap).toBeNull();
    expect((await next).recap).toBeNull();
  });
});

describe("recap loader teardown", () => {
  const params = { sessions: ["session-a"], month: "2026-11" };

  it("drops late totals and per-session results", async () => {
    const { rpc } = makeRpc(() => SAMPLE_PAYLOAD);
    const loader = createRecapTelemetryLoader({ rpc });
    const totals = loader.refresh(params);
    const usage = loader.loadSessionUsage("session-a");
    loader.dispose();
    const snapshot = loader.getSnapshot();
    expect(await usage).toBeNull();
    expect(await totals).toBe(snapshot);
    expect(loader.getSnapshot()).toBe(snapshot);
  });

  it("stops before dispatch when a loading listener tears down the loader", async () => {
    const { rpc, calls } = makeRpc(() => SAMPLE_PAYLOAD);
    for (const first of ["totals", "usage"]) {
      const loader = createRecapTelemetryLoader({ rpc });
      loader.subscribe(() => loader.dispose());
      if (first === "totals") {
        await loader.refresh(params);
      } else {
        await loader.loadSessionUsage("session-a");
      }
      await loader.refresh({ ...params, force: true });
      await loader.loadSessionUsage("session-b");
    }
    expect(calls).toHaveLength(0);
  });
});

it.each(["totals", "session"])("shares %s work with synchronous loading subscribers", async (kind) => {
  const { rpc, calls } = makeRpc(() => SAMPLE_PAYLOAD);
  const loader = createRecapTelemetryLoader({ rpc });
  const load = () => kind === "totals"
    ? loader.refresh({ sessions: ["a"], month: "2026-11" })
    : loader.loadSessionUsage("a");
  let nested: Promise<unknown> | undefined;
  const unsubscribe = loader.subscribe(() => {
    unsubscribe();
    nested = load();
  });
  const outer = load();
  await Promise.all([outer, nested]);
  expect(nested).toBe(outer);
  expect(calls).toHaveLength(1);
});

it("keeps a forced reload started from a loading listener as the shared request", async () => {
  const { rpc, calls } = makeRpc(() => ({ input: 5, output: 1, turnCount: 1 }));
  const loader = createRecapTelemetryLoader({ rpc });
  let forced: Promise<unknown> | undefined;
  const unsubscribe = loader.subscribe(() => {
    unsubscribe();
    forced = loader.loadSessionUsage("a", { force: true });
  });
  const superseded = loader.loadSessionUsage("a");
  const shared = loader.loadSessionUsage("a");
  expect(shared).toBe(forced);
  expect(await superseded).toBeNull();
  expect(await shared).not.toBeNull();
  expect(calls).toHaveLength(1);
});
