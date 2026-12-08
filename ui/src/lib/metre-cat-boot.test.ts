/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startMetreCat, type MetreCatTarget } from "./metre-cat-boot.ts";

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
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: "",
    })) as never;
  });
  afterEach(() => {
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
    const legacyKey = ["_", "_pinkieMetreCat"].join("");
    (window as unknown as Record<string, unknown>)[legacyKey] = {};
    expect(startMetreCat(target())).toBeNull();
    delete (window as unknown as Record<string, unknown>)[legacyKey];
  });

  it("stays idle when run-view reports idle", () => {
    const boot = startMetreCat(target());
    vi.advanceTimersByTime(10);
    runView({ kind: "idle" });
    vi.advanceTimersByTime(10);
    expect(boot?.state).toBe("idle");
    boot?.dispose();
  });
});
