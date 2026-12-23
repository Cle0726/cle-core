/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  METRE_BOARD_STATE_EVENT,
  startMetreBoardBoot,
  type MetreBoardBootTarget,
  type MetreBoardLegacyBridge,
} from "./metre-board-boot.ts";

const bridgeKey = ["_", "_pinkieMetreBoardData"].join("");
const getBridge = () => target()[bridgeKey] as MetreBoardLegacyBridge | undefined;

function target(): MetreBoardBootTarget {
  return window as unknown as MetreBoardBootTarget;
}

const SNAPSHOT = {
  generatedAt: 1,
  voices: [],
  plan: [],
  pending: [],
  changes: [],
  measures: [],
  errors: [],
  usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
  rawCount: 0,
  lastSequence: 0,
};

describe("metre-board-boot", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });
  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.removeAttribute("data-laolao-mode");
    document.documentElement.removeAttribute("data-metre-board");
    document.documentElement.removeAttribute("data-metre-board-status");
  });

  it("fetches the snapshot on run-view and announces the state", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async (_method: string) => SNAPSHOT);
    const seen: string[] = [];
    const onState = (event: Event) =>
      seen.push((event as CustomEvent<{ status: string }>).detail.status);
    window.addEventListener(METRE_BOARD_STATE_EVENT, onState);
    const boot = startMetreBoardBoot(target(), { request });
    expect(boot).not.toBeNull();
    window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: {} }));
    window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: {} }));
    await vi.advanceTimersByTimeAsync(500);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe("metre.board.snapshot");
    expect(seen).toEqual(["ready"]);
    expect(document.documentElement.getAttribute("data-metre-board-status")).toBe("ready");
    window.removeEventListener(METRE_BOARD_STATE_EVENT, onState);
    boot?.dispose();
    expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);
  });

  it("notifies legacy board consumers exactly once per accepted snapshot, after publishing data", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async () => SNAPSHOT);
    const snapshots: unknown[] = [];
    const onData = (event: Event) => {
      snapshots.push({ detail: (event as CustomEvent).detail, data: getBridge()?.data });
    };
    const boot = startMetreBoardBoot(target(), { request });
    window.addEventListener("pinkie:metre-board-data", onData);
    try {
      // Both callers observe the same in-flight request; only one may notify consumers.
      await Promise.all([boot?.refresh(), boot?.refresh()]);
      expect(request).toHaveBeenCalledTimes(1);
      expect(snapshots).toEqual([{ detail: null, data: { sessions: [] } }]);

      // Even identical data from a new request is a fresh accepted snapshot.
      await boot?.refresh();
      expect(request).toHaveBeenCalledTimes(2);
      expect(snapshots).toHaveLength(2);
      request.mockRejectedValueOnce(new Error("fixture failure"));
      await boot?.refresh();
      boot?.setClient(null);
      await boot?.refresh();
      window.dispatchEvent(new Event("pinkie:session-selected"));
      expect(snapshots).toHaveLength(2);
    } finally {
      window.removeEventListener("pinkie:metre-board-data", onData);
      boot?.dispose();
    }
  });

  it("does not notify legacy board consumers if native state listeners invalidate the snapshot", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async () => SNAPSHOT);
    const onData = vi.fn();
    const invalidate = () => window.dispatchEvent(new Event("pinkie:session-selected"));
    const boot = startMetreBoardBoot(target(), { request });
    window.addEventListener("pinkie:metre-board-data", onData);
    window.addEventListener(METRE_BOARD_STATE_EVENT, invalidate, { once: true });
    try {
      await boot?.refresh();
      expect(getBridge()?.data).toBeNull();
      expect(onData).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("pinkie:metre-board-data", onData);
      window.removeEventListener(METRE_BOARD_STATE_EVENT, invalidate);
      boot?.dispose();
    }
  });

  it("does not pull the snapshot while the score panel is closed, and resumes when it opens", async () => {
    const request = vi.fn(async () => SNAPSHOT);
    const boot = startMetreBoardBoot(target(), { request });
    try {
      // Closed board: run-view alone must not trigger a full snapshot pull.
      window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: {} }));
      await vi.advanceTimersByTimeAsync(500);
      expect(request).not.toHaveBeenCalled();
      expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);

      // Opening the board sets the host attribute and fires the open event.
      document.documentElement.setAttribute("data-metre-board", "plan");
      window.dispatchEvent(new Event("pinkie:metre-board-open"));
      await vi.advanceTimersByTimeAsync(500);
      expect(request).toHaveBeenCalledTimes(1);

      // Closing it again stops the run-view refresh.
      document.documentElement.removeAttribute("data-metre-board");
      window.dispatchEvent(new Event("pinkie:metre-board-closed"));
      window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: {} }));
      await vi.advanceTimersByTimeAsync(500);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      boot?.dispose();
    }
  });

  it("does not yield early: a legacy global published after boot (deferred script) wins on DOMContentLoaded", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const key = ["_", "_pinkieMetreBoardData"].join("");
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const request = vi.fn(async () => SNAPSHOT);
    const boot = startMetreBoardBoot(target(), { request });
    expect(boot).not.toBeNull();
    // deferred legacy script runs after boot, before DOMContentLoaded
    (window as unknown as Record<string, unknown>)[key] = {};
    readyState.mockReturnValue("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    window.dispatchEvent(new Event("DOMContentLoaded"));
    window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail: {} }));
    await vi.advanceTimersByTimeAsync(500);
    await boot?.refresh();
    expect(request).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);
    delete (window as unknown as Record<string, unknown>)[key];
    readyState.mockRestore();
    boot?.dispose();
  });

  it("rechecks lazily before each fetch when legacy appears after load", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const key = ["_", "_pinkieMetreBoardData"].join("");
    const request = vi.fn(async () => SNAPSHOT);
    const boot = startMetreBoardBoot(target(), { request });
    await boot?.refresh();
    expect(request).toHaveBeenCalledTimes(1);
    (window as unknown as Record<string, unknown>)[key] = {};
    await boot?.refresh();
    expect(request).toHaveBeenCalledTimes(1);
    delete (window as unknown as Record<string, unknown>)[key];
    boot?.dispose();
  });

  it("does not announce a fetch that resolves after yielding to legacy on DOMContentLoaded", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const key = ["_", "_pinkieMetreBoardData"].join("");
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    let resolveSnapshot: (value: unknown) => void = () => {};
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolveSnapshot = resolve;
        }),
    );
    const seen: string[] = [];
    const onState = (event: Event) =>
      seen.push((event as CustomEvent<{ status: string }>).detail.status);
    window.addEventListener(METRE_BOARD_STATE_EVENT, onState);
    const onData = vi.fn();
    window.addEventListener("pinkie:metre-board-data", onData);
    const boot = startMetreBoardBoot(target(), { request });
    try {
      expect(boot).not.toBeNull();
      const inFlight = boot?.refresh();
      expect(request).toHaveBeenCalledTimes(1);
      // deferred legacy script publishes its global, then DOMContentLoaded decides to yield
      (window as unknown as Record<string, unknown>)[key] = {};
      readyState.mockReturnValue("interactive");
      window.dispatchEvent(new Event("DOMContentLoaded"));
      resolveSnapshot(SNAPSHOT);
      await inFlight;
      await vi.advanceTimersByTimeAsync(500);
      expect(seen).toEqual([]);
      expect(onData).not.toHaveBeenCalled();
      expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);
    } finally {
      window.removeEventListener(METRE_BOARD_STATE_EVENT, onState);
      window.removeEventListener("pinkie:metre-board-data", onData);
      delete (window as unknown as Record<string, unknown>)[key];
      readyState.mockRestore();
      boot?.dispose();
    }
  });

  it("never sends timeoutMs in RPC params and enforces the timeout client-side", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn((_m: string, _p?: unknown) => new Promise<unknown>(() => {}));
    const boot = startMetreBoardBoot(target(), { request });
    const done = boot?.refresh();
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
    expect(request.mock.calls[0]?.[1]).not.toHaveProperty("timeoutMs");
    expect(boot?.client.getViewState().status).not.toBe("ready");
    boot?.dispose();
  });

  it("setClient only refreshes on change, and null outside metre does not write stale", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async () => SNAPSHOT);
    const c = { request };
    const boot = startMetreBoardBoot(target(), c);
    boot?.setClient(c);
    await vi.advanceTimersByTimeAsync(500);
    expect(request).not.toHaveBeenCalled();
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    boot?.setClient(null);
    expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);
    boot?.dispose();
  });

  it("marks the view stale when the gateway disconnects", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async () => SNAPSHOT);
    const boot = startMetreBoardBoot(target(), { request });
    await boot?.refresh();
    boot?.setClient(null);
    expect(document.documentElement.getAttribute("data-metre-board-status")).toBe("stale");
    boot?.dispose();
  });

  it("preserves stale data on reconnect to the same gateway but clears it before a different gateway loads", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const first = { request: vi.fn(async () => SNAPSHOT) };
    const other = { request: vi.fn(async () => ({ ...SNAPSHOT, rawCount: 2 })) };
    const boot = startMetreBoardBoot(target(), first);
    try {
      await boot?.refresh();
      const bridge = getBridge()!;
      const prior = bridge.data;
      expect(prior).not.toBeNull();
      boot?.setClient(null);
      expect(bridge.data).toBe(prior);
      expect(bridge.stale).toBe(true);
      boot?.setClient(first);
      expect(bridge.data).toBe(prior);
      expect(bridge.stale).toBe(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(bridge.stale).toBe(false);
      boot?.setClient(null);
      boot?.setClient(other);
      expect(bridge.data).toBeNull();
      expect(bridge.stale).toBe(false);
      expect(boot?.client.getViewState().status).toBe("loading");
      expect(other.request).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(500);
      expect(boot?.client.getViewState().snapshot?.rawCount).toBe(2);
      expect(bridge.data).not.toBeNull();
    } finally {
      boot?.dispose();
    }
  });

  it("invalidates old in-flight reads when a distinct gateway replaces the current one outside Metre", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    let release: (value: unknown) => void = () => {};
    const first = {
      request: vi.fn(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      ),
    };
    const next = { request: vi.fn(async () => ({ ...SNAPSHOT, rawCount: 2 })) };
    const boot = startMetreBoardBoot(target(), first);
    try {
      const pending = boot?.refresh();
      document.documentElement.setAttribute("data-laolao-mode", "pinkie");
      boot?.setClient(next);
      expect(getBridge()?.data).toBeNull();
      release({ ...SNAPSHOT, rawCount: 99 });
      await pending;
      expect(getBridge()?.data).toBeNull();
      expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);
      await vi.advanceTimersByTimeAsync(500);
      expect(next.request).not.toHaveBeenCalled();
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      await boot?.refresh();
      expect(boot?.client.getViewState().snapshot?.rawCount).toBe(2);
    } finally {
      boot?.dispose();
    }
  });

  it("classifies a locked gateway without throwing", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async () => {
      throw new Error("正式版中 Metre 需要先输入开发者密码解锁");
    });
    const boot = startMetreBoardBoot(target(), { request });
    await boot?.refresh();
    expect(document.documentElement.getAttribute("data-metre-board-status")).toBe("locked");
    boot?.dispose();
  });

  it("does nothing outside metre mode", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    document.documentElement.setAttribute("data-metre-board", "plan");
    const request = vi.fn(async () => SNAPSHOT);
    const boot = startMetreBoardBoot(target(), { request });
    await boot?.refresh();
    expect(request).not.toHaveBeenCalled();
    boot?.dispose();
  });

  it("is inert when the legacy injection owns the data layer, and publishes only its existing contract", () => {
    const key = ["_", "_pinkieMetreBoardData"].join("");
    (window as unknown as Record<string, unknown>)[key] = {};
    expect(startMetreBoardBoot(target(), null)).toBeNull();
    delete (window as unknown as Record<string, unknown>)[key];
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    const boot = startMetreBoardBoot(target(), null);
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual([...before, key]);
    expect(getBridge()?.data).toBeNull();
    boot?.dispose();
    expect(getBridge()).toBeUndefined();
  });
  it("projects validated snapshot voices into the legacy read-only sessions contract", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    const voice = {
      threadId: "fixture-thread",
      parentThreadId: null,
      title: "Fixture",
      model: null,
      external: true,
      provider: "Codex",
      mark: "done",
      status: null,
      doing: false,
      startedAt: null,
      endedAt: null,
      requestAt: null,
      usage: SNAPSHOT.usage,
    };
    const request = vi.fn(async () => ({ ...SNAPSHOT, voices: [voice] }));
    const boot = startMetreBoardBoot(target(), { request });
    try {
      const bridge = getBridge()!;
      expect(bridge.data).toBeNull();
      expect(bridge.stale).toBe(false);
      bridge.refresh();
      await vi.advanceTimersByTimeAsync(0);
      expect(request).toHaveBeenCalledTimes(1);
      expect(bridge.data?.sessions).toEqual([
        {
          key: "fixture-thread",
          threadId: "fixture-thread",
          title: "Fixture",
          engineName: null,
          external: true,
          state: "done",
          status: "done",
        },
      ]);
      expect(Object.isFrozen(bridge.data?.sessions)).toBe(true);
      boot?.setClient(null);
      expect(bridge.stale).toBe(true);
      expect(bridge.data?.sessions).toHaveLength(1);
      window.dispatchEvent(new Event("pinkie:session-selected"));
      expect(bridge.data).toBeNull();
      expect(bridge.stale).toBe(false);
      document.documentElement.removeAttribute("data-metre-board");
      bridge.refresh();
      await vi.advanceTimersByTimeAsync(500);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      boot?.dispose();
    }
  });

  it("does not publish a stale bridge snapshot when selection supersedes an in-flight read", async () => {
    document.documentElement.setAttribute("data-metre-board", "plan");
    let release: (value: unknown) => void = () => {};
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const boot = startMetreBoardBoot(target(), { request });
    const onData = vi.fn();
    window.addEventListener("pinkie:metre-board-data", onData);
    try {
      const pending = boot?.refresh();
      window.dispatchEvent(new Event("pinkie:session-selected"));
      release(SNAPSHOT);
      await pending;
      expect(getBridge()?.data).toBeNull();
      expect(boot?.client.getViewState().status).toBe("loading");
      expect(onData).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("pinkie:metre-board-data", onData);
      boot?.dispose();
    }
  });
});
