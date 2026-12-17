import { describe, expect, it, vi } from "vitest";

import {
  bindRecapTelemetryLive,
  formatCurrentMonth,
  projectRecapTelemetryModel,
  RECAP_DISMISSED_MONTH_STORAGE_KEY,
  type RecapTelemetryWireTarget,
} from "./recap-telemetry-wire.js";
import type { RecapTelemetryRpc, RecapTelemetrySnapshot } from "./recap-telemetry-loader.js";
import { createMemoryStorage, type StorageLike } from "../state/workspace-prefs-bridge.js";

function emptySnapshot(): RecapTelemetrySnapshot {
  return {
    recap: null,
    telemetry: { context: null, latency: null, usage: null },
    perSessionUsage: new Map(),
    loading: false,
    error: null,
    lastFetchedAt: null,
    sessionUsageState: new Map(),
  };
}

function usageTotals() {
  return { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, costUsd: 0.5 };
}

function latencySummary() {
  return { sampleCount: 3, avgFirstTokenMs: 100, avgTotalMs: 500, p95TotalMs: 900 };
}

/** A fake `RecapTelemetryWireTarget` that actually dispatches to its registered listeners,
 * so tests can exercise the real `metre-recap-dismissed` event flow. */
function createFakeTarget(): RecapTelemetryWireTarget & { dispatch(type: string): void } {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) ?? []) {
        listener({ type } as Event);
      }
    },
  };
}

function createFakeRpc(payload: unknown = {}): RecapTelemetryRpc & { calls: number } {
  const rpc = {
    calls: 0,
    request: vi.fn(async (_method: string, _params?: Record<string, unknown>) => {
      rpc.calls += 1;
      return payload;
    }),
  };
  return rpc;
}

describe("formatCurrentMonth", () => {
  it("formats a single-digit month with a zero-padded leading digit", () => {
    expect(formatCurrentMonth(() => new Date(2026, 0, 15).getTime())).toBe("2026-01");
  });

  it("formats a double-digit month without padding", () => {
    expect(formatCurrentMonth(() => new Date(2026, 11, 1).getTime())).toBe("2026-12");
  });
});

describe("projectRecapTelemetryModel", () => {
  it("returns telemetrySummary: null when usage is missing, never fabricating zeros", () => {
    const snapshot: RecapTelemetrySnapshot = {
      ...emptySnapshot(),
      telemetry: { context: null, latency: latencySummary(), usage: null },
    };
    expect(projectRecapTelemetryModel(snapshot).telemetrySummary).toBeNull();
  });

  it("returns telemetrySummary: null when latency is missing, never fabricating zeros", () => {
    const snapshot: RecapTelemetrySnapshot = {
      ...emptySnapshot(),
      telemetry: { context: null, latency: null, usage: usageTotals() },
    };
    expect(projectRecapTelemetryModel(snapshot).telemetrySummary).toBeNull();
  });

  it("populates telemetrySummary when both usage and latency are present", () => {
    const usage = usageTotals();
    const latency = latencySummary();
    const snapshot: RecapTelemetrySnapshot = {
      ...emptySnapshot(),
      telemetry: { context: null, latency, usage },
    };
    expect(projectRecapTelemetryModel(snapshot).telemetrySummary).toEqual({
      usage,
      latency,
      context: null,
    });
  });

  it("suppresses recap when dismissed: true while preserving telemetrySummary", () => {
    const usage = usageTotals();
    const latency = latencySummary();
    const snapshot: RecapTelemetrySnapshot = {
      ...emptySnapshot(),
      recap: { month: "2026-12", lines: ["x"], short: true },
      telemetry: { context: null, latency, usage },
    };
    const result = projectRecapTelemetryModel(snapshot, { dismissed: true });
    expect(result.recap).toBeNull();
    expect(result.telemetrySummary).toEqual({ usage, latency, context: null });
  });
});

describe("bindRecapTelemetryLive", () => {
  it("skips sessions.usage while disconnected, then fetches once connected via notifyConnected/syncSessions", async () => {
    const rpc = createFakeRpc({
      sessions: [],
      totals: { input: 1, output: 2 },
      latency: { sampleCount: 1, avgFirstTokenMs: 100, avgTotalMs: 200, p95TotalMs: 300 },
    });
    const target = createFakeTarget();
    let state = "disconnected";
    const onChange = vi.fn();
    const handle = bindRecapTelemetryLive({
      target,
      rpc,
      getConnectionState: () => state,
      onChange,
      storage: createMemoryStorage(),
    });

    await handle.syncSessions(["s1"]);
    expect(rpc.calls).toBe(0);

    state = "connected";
    await handle.notifyConnected();
    expect(rpc.calls).toBe(1);
    expect(onChange).toHaveBeenCalled();
    expect(handle.getModelFields().telemetrySummary).not.toBeNull();

    handle.dispose();
  });

  it("notifyThreadEvent respects the minIntervalMs throttle window", async () => {
    let currentTime = 0;
    const now = () => currentTime;
    const rpc = createFakeRpc({ sessions: [], totals: { input: 1, output: 1 } });
    const target = createFakeTarget();
    const handle = bindRecapTelemetryLive({
      target,
      rpc,
      getConnectionState: () => "connected",
      onChange: () => {},
      storage: createMemoryStorage(),
      minIntervalMs: 15_000,
      now,
    });

    await handle.syncSessions(["s1"], { force: true });
    expect(rpc.calls).toBe(1);

    currentTime += 5_000;
    handle.notifyThreadEvent();
    await Promise.resolve();
    expect(rpc.calls).toBe(1);

    currentTime += 20_000;
    handle.notifyThreadEvent();
    await Promise.resolve();
    expect(rpc.calls).toBe(2);

    handle.dispose();
  });

  it("dismisses the displayed recap across midnight without suppressing the next month", async () => {
    let currentTime = new Date(2026, 11, 31, 23, 59).getTime();
    const target = createFakeTarget();
    const storage = createMemoryStorage();
    const handle = bindRecapTelemetryLive({
      target,
      rpc: createFakeRpc({ sessions: [], totals: { input: 1, output: 1, cost: 0 } }),
      getConnectionState: () => "connected",
      onChange: vi.fn(),
      storage,
      now: () => currentTime,
    });
    await handle.syncSessions([], { force: true });
    expect(handle.getModelFields().recap?.month).toBe("2026-12");
    currentTime = new Date(2027, 0, 1).getTime();
    target.dispatch("metre-recap-dismissed");
    expect(storage.getItem(RECAP_DISMISSED_MONTH_STORAGE_KEY)).toBe("2026-12");
    expect(handle.getModelFields().recap).toBeNull();
    await handle.syncSessions([], { force: true });
    expect(handle.getModelFields().recap?.month).toBe("2027-01");
    handle.dispose();
  });

  it("persists the dismissal, hides recap for the month, tolerates a throwing storage, and re-shows next month", async () => {
    let currentTime = new Date(2026, 11, 7).getTime();
    const now = () => currentTime;
    const rpc = createFakeRpc({ recap: { month: "2026-12" }, sessions: [], totals: { input: 1, output: 1, cost: 0 } });
    const target = createFakeTarget();
    const storage = createMemoryStorage();
    const onChange = vi.fn();
    const handle = bindRecapTelemetryLive({
      target,
      rpc,
      getConnectionState: () => "connected",
      onChange,
      storage,
      now,
    });
    await handle.syncSessions([], { force: true });
    expect(handle.getModelFields().recap).not.toBeNull();

    target.dispatch("metre-recap-dismissed");
    expect(handle.getModelFields().recap).toBeNull();
    expect(storage.getItem(RECAP_DISMISSED_MONTH_STORAGE_KEY)).toBe("2026-12");
    expect(onChange).toHaveBeenCalled();

    // The dismissed December snapshot stays hidden until January data arrives.
    currentTime = new Date(2027, 0, 2).getTime();
    expect(handle.getModelFields().recap).toBeNull();
    await handle.syncSessions([], { force: true });
    expect(handle.getModelFields().recap?.month).toBe("2027-01");

    handle.dispose();
  });

  it("tolerates a storage whose setItem throws when persisting the dismissal", async () => {
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const target = createFakeTarget();
    const handle = bindRecapTelemetryLive({
      target,
      rpc: createFakeRpc({ sessions: [], totals: { input: 1, output: 1, cost: 0 } }),
      getConnectionState: () => "connected",
      onChange: () => {},
      storage: throwingStorage,
    });

    await handle.syncSessions([], { force: true });
    expect(handle.getModelFields().recap).not.toBeNull();
    expect(() => target.dispatch("metre-recap-dismissed")).not.toThrow();
    expect(handle.getModelFields().recap).toBeNull();
    handle.dispose();
  });

  it("dispose removes the metre-recap-dismissed listener and stops further onChange notifications", async () => {
    const rpc = createFakeRpc({ sessions: [], totals: { input: 1, output: 1 } });
    const target = createFakeTarget();
    const onChange = vi.fn();
    const handle = bindRecapTelemetryLive({
      target,
      rpc,
      getConnectionState: () => "connected",
      onChange,
      storage: createMemoryStorage(),
    });

    handle.dispose();
    onChange.mockClear();

    target.dispatch("metre-recap-dismissed");
    expect(onChange).not.toHaveBeenCalled();

    await handle.syncSessions(["s1"], { force: true });
    expect(onChange).not.toHaveBeenCalled();
  });
});
