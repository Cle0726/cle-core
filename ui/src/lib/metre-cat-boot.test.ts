/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreCat, startMetreCat, type MetreCatTarget } from "./metre-cat-boot.ts";

function target(): MetreCatTarget {
  return window as unknown as MetreCatTarget;
}
function runView(detail: unknown) {
  window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail }));
}

describe("metre-cat-boot", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.innerHTML = '<div class="agent-chat__composer-combobox"></div>';
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: "",
    })) as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  it("mounts a perch on the composer and follows run-view state", () => {
    const boot = startMetreCat(target());
    expect(boot).not.toBeNull();
    vi.advanceTimersByTime(10);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
    runView({ kind: "idle", live: { active: true, state: "working", toolName: "grep" } });
    vi.advanceTimersByTime(10);
    expect(boot?.state).toBe("read");
    runView({ kind: "ask" });
    vi.advanceTimersByTime(10);
    expect(boot?.state).toBe("ask");
    boot?.dispose();
    expect(document.querySelector(".pk-metre-perch")).toBeNull();
  });

  it("publishes no window global and stays out of non-metre modes", () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    const boot = startMetreCat(target());
    vi.advanceTimersByTime(10);
    expect(document.querySelector(".pk-metre-perch")).toBeNull();
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
    boot?.dispose();
  });

  it("is inert when the legacy injection owns the perch or global", () => {
    const legacy = Object.assign(document.createElement("span"), { className: "pk-metre-perch" });
    document.querySelector(".agent-chat__composer-combobox")?.append(legacy);
    expect(startMetreCat(target())).toBeNull();
    legacy.remove();
    const legacyKey = "__pinkieMetreCat";
    (window as unknown as Record<string, unknown>)[legacyKey] = {};
    expect(startMetreCat(target())).toBeNull();
    delete (window as unknown as Record<string, unknown>)[legacyKey];
  });

  it("pauses on document visibility changes and wakes without duplicating the perch", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const boot = startMetreCat(target());
    try {
      vi.advanceTimersByTime(10);
      expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(vi.getTimerCount()).toBe(0);
      hidden.mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(10);
      expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
    } finally {
      boot?.dispose();
    }
    document.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stays idle when run-view reports idle", () => {
    const boot = startMetreCat(target());
    vi.advanceTimersByTime(10);
    runView({ kind: "idle" });
    vi.advanceTimersByTime(10);
    expect(boot?.state).toBe("idle");
    boot?.dispose();
  });

  it("does not start at readyState interactive; waits for DOMContentLoaded and yields to a legacy global", () => {
    const state = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const off = installMetreCat(target());
    vi.advanceTimersByTime(10);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(0);
    const legacyKey = "__pinkieMetreCat";
    (window as unknown as Record<string, unknown>)[legacyKey] = {};
    document.dispatchEvent(new Event("DOMContentLoaded"));
    vi.advanceTimersByTime(10);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(0);
    delete (window as unknown as Record<string, unknown>)[legacyKey];
    off();
    state.mockRestore();
  });

  it("starts once on DOMContentLoaded when no legacy cat exists", () => {
    const state = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const off = installMetreCat(target());
    document.dispatchEvent(new Event("DOMContentLoaded"));
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(10);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
    off();
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(0);
    state.mockRestore();
  });

  it("mountPerch never appends a second perch when a foreign one appears later", () => {
    const boot = startMetreCat(target());
    vi.advanceTimersByTime(10);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
    const own = document.querySelector(".pk-metre-perch");
    own?.remove();
    const foreign = Object.assign(document.createElement("span"), { className: "pk-metre-perch" });
    document.querySelector(".agent-chat__composer-combobox")?.append(foreign);
    runView({ kind: "ask" });
    vi.advanceTimersByTime(10);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
    expect(document.querySelector(".pk-metre-perch")).toBe(foreign);
    boot?.dispose();
  });

  it("stands down when a foreign perch is appended while its own perch is still mounted", () => {
    const boot = startMetreCat(target());
    try {
      vi.advanceTimersByTime(10);
      const own = document.querySelector(".pk-metre-perch");
      expect(own).not.toBeNull();
      const foreign = Object.assign(document.createElement("span"), {
        className: "pk-metre-perch",
      });
      document.querySelector(".agent-chat__composer-combobox")?.append(foreign);
      runView({ kind: "ask" });
      vi.advanceTimersByTime(50);
      expect(own?.isConnected).toBe(false);
      expect([...document.querySelectorAll(".pk-metre-perch")]).toEqual([foreign]);
    } finally {
      boot?.dispose();
    }
  });

  it("stays down after stand-down or dispose: run-view never re-mounts the perch", () => {
    const boot = startMetreCat(target());
    vi.advanceTimersByTime(10);
    boot?.dispose();
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(0);
    runView({ kind: "ask" });
    vi.advanceTimersByTime(50);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(0);
    const foreign = Object.assign(document.createElement("span"), { className: "pk-metre-perch" });
    const second = startMetreCat(target());
    vi.advanceTimersByTime(10);
    second?.paint();
    document.querySelector(".pk-metre-perch")?.remove();
    document.querySelector(".agent-chat__composer-combobox")?.append(foreign);
    runView({ kind: "ask" });
    vi.advanceTimersByTime(10);
    foreign.remove();
    runView({ kind: "ask" });
    vi.advanceTimersByTime(50);
    expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(0);
  });
});
