/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  METRE_BOARD_STATE_EVENT,
  startMetreBoardBoot,
  type MetreBoardBootTarget,
} from "./metre-board-boot.ts";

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
    const request = vi.fn(async () => SNAPSHOT);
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
      expect(document.documentElement.hasAttribute("data-metre-board-status")).toBe(false);
    } finally {
      window.removeEventListener(METRE_BOARD_STATE_EVENT, onState);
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

  it("is inert when the legacy injection owns the data layer, and publishes no global", () => {
    const key = ["_", "_pinkieMetreBoardData"].join("");
    (window as unknown as Record<string, unknown>)[key] = {};
    expect(startMetreBoardBoot(target(), null)).toBeNull();
    delete (window as unknown as Record<string, unknown>)[key];
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    const boot = startMetreBoardBoot(target(), null);
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
    boot?.dispose();
  });
});
