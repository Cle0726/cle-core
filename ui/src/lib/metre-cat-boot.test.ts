/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreCat,
  startMetreCat,
  isNativeMetreCatOwner,
  type MetreCatTarget,
  type MetreCatCompat,
} from "./metre-cat-boot.ts";
import {
  startMetreCatMemory,
  type MetreCatMemoryTarget,
} from "./metre-cat/metre-cat-memory-boot.ts";

const CAT_KEY = "__pinkieMetreCat";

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
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
    Reflect.deleteProperty(window, "__pinkieMetreCat");
  });

  it.each([
    { app: undefined, system: true, marker: false, reduced: true },
    { app: undefined, system: false, marker: false, reduced: false },
    { app: false, system: true, marker: false, reduced: false },
    { app: true, system: false, marker: false, reduced: true },
    { app: false, system: false, marker: true, reduced: true },
  ])(
    "uses app motion $app before system $system (marker $marker)",
    ({ app, system, marker, reduced }) => {
      const query = vi.fn(() => ({ matches: system }));
      vi.stubGlobal("matchMedia", query);
      vi.stubGlobal("__pinkieMotion", app === undefined ? undefined : { reduce: app });
      document.documentElement.toggleAttribute("data-pinkie-reduce-motion", marker);
      const boot = startMetreCat(target());
      try {
        vi.advanceTimersByTime(10);
        runView({ kind: "idle", live: { active: true, state: "working", toolName: "grep" } });
        vi.advanceTimersByTime(10);
        expect(boot?.state).toBe("read");
        expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
        expect(vi.getTimerCount() > 0).toBe(!reduced);
        if (app !== undefined) {
          expect(query).not.toHaveBeenCalled();
        }
      } finally {
        boot?.dispose();
      }
    },
  );

  it("restarts animation when the app changes to full motion despite OS reduction", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const preference = { reduce: true };
    vi.stubGlobal("__pinkieMotion", preference);
    const boot = startMetreCat(target());
    try {
      vi.advanceTimersByTime(10);
      expect(vi.getTimerCount()).toBe(0);
      preference.reduce = false;
      window.dispatchEvent(new CustomEvent("pinkie:motion-change", { detail: { reduce: false } }));
      vi.advanceTimersByTime(10);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
      preference.reduce = true;
      window.dispatchEvent(new CustomEvent("pinkie:motion-change", { detail: { reduce: true } }));
      vi.advanceTimersByTime(10);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      boot?.dispose();
    }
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

  it("publishes only the established alias and stays out of non-metre modes", () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    const before = new Set(Object.keys(window).filter((k) => k.startsWith("__")));
    const boot = startMetreCat(target());
    vi.advanceTimersByTime(10);
    expect(document.querySelector(".pk-metre-perch")).toBeNull();
    expect(Object.keys(window).filter((k) => k.startsWith("__") && !before.has(k))).toEqual([
      "__pinkieMetreCat",
    ]);
    const api = target()[CAT_KEY] as MetreCatCompat;
    expect(api.stateFor({ kind: "offline" })).toBe("stopped");
    expect(api.frameIndex("read", { fps: 8, frames: [0, 1] }, 1, false, null)).toBe(1);
    expect(api.SLEEP_AFTER_MS).toBeGreaterThan(0);
    expect(api.state).toBe("idle");
    expect(isNativeMetreCatOwner(target())).toBe(true);
    target()[CAT_KEY] = { state: "foreign" };
    expect(target()[CAT_KEY]).toBe(api);
    api.paint();
    expect(document.querySelector(".pk-metre-perch")).toBeNull();
    boot?.dispose();
    expect(Object.hasOwn(window, "__pinkieMetreCat")).toBe(false);
  });

  it("shares the real native memory snapshot without suppressing the separate memory boot", async () => {
    const win = target() as unknown as MetreCatMemoryTarget;
    const previous = win.Pinkie;
    const body = document.createElement("div");
    body.className = "pk-run__body";
    document.body.append(body);
    const cat = startMetreCat(target());
    const request = vi.fn(async () => ({
      ok: true,
      count: 7,
      key: "synthetic",
      folder: "fixture/project",
      name: "Demo",
      byCategory: { overview: 2 },
      known: 1,
    }));
    const memory = startMetreCatMemory(win, { rpc: request });
    try {
      expect(memory).not.toBeNull();
      const api = target()[CAT_KEY] as MetreCatCompat;
      expect(api.memory.count).toBeNull();
      expect(request).not.toHaveBeenCalled();
      await memory?.refresh("agent:metre:fixture");
      expect(api.memory).toMatchObject({
        ok: true,
        count: 7,
        byCategory: { overview: 2 },
        known: 1,
      });
      (api.memory.byCategory as Record<string, number>).overview = 99;
      expect(api.memory.byCategory.overview).toBe(2);
      expect(request).toHaveBeenCalledTimes(1);
      expect(document.querySelectorAll(".pk-metre-mem")).toHaveLength(1);
      vi.advanceTimersByTime(10);
      runView({ kind: "ask", key: "agent:metre:fixture" });
      vi.advanceTimersByTime(10);
      expect(api.state).toBe("ask");
      expect(document.querySelectorAll(".pk-metre-perch")).toHaveLength(1);
      api.paint();
    } finally {
      memory?.dispose();
      cat?.dispose();
      if (previous) {
        win.Pinkie = previous;
      } else {
        delete win.Pinkie;
      }
    }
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
