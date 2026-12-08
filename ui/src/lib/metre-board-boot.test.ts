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
    document.documentElement.removeAttribute("data-metre-board-status");
  });

  it("fetches the snapshot on run-view and announces the state", async () => {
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

  it("marks the view stale when the gateway disconnects", async () => {
    const request = vi.fn(async () => SNAPSHOT);
    const boot = startMetreBoardBoot(target(), { request });
    await boot?.refresh();
    boot?.setClient(null);
    expect(document.documentElement.getAttribute("data-metre-board-status")).toBe("stale");
    boot?.dispose();
  });

  it("classifies a locked gateway without throwing", async () => {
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
