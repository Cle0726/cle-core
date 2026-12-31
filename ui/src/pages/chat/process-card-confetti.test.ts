// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleProcessCardConfetti } from "./process-card-confetti.ts";

describe("scheduleProcessCardConfetti memory hygiene", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    delete document.documentElement.dataset.pinkiePlatform;
  });

  it("does not append a canvas when the anchor has a zero bounding rect", () => {
    vi.useFakeTimers();
    const anchor = document.createElement("div");
    document.body.append(anchor);
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({
      width: 0,
      height: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const cancel = scheduleProcessCardConfetti(anchor, () => true);
    vi.advanceTimersByTime(200);
    expect(document.querySelector("canvas.pinkie-confetti")).toBeNull();
    cancel();
  });

  it("caps Windows DPR to 1 and auto-releases the canvas via the 4s safety timeout even if rAF never fires", () => {
    vi.useFakeTimers();
    document.documentElement.dataset.pinkiePlatform = "windows";
    Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
    Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });

    const ctxStub = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      fillRect: vi.fn(),
      globalAlpha: 1,
      fillStyle: "",
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);

    const anchor = document.createElement("div");
    document.body.append(anchor);
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({
      width: 120,
      height: 32,
      top: 20,
      left: 40,
      right: 160,
      bottom: 52,
      x: 40,
      y: 20,
      toJSON: () => ({}),
    });

    scheduleProcessCardConfetti(anchor, () => true);
    vi.advanceTimersByTime(150);

    const canvas = document.querySelector<HTMLCanvasElement>("canvas.pinkie-confetti");
    expect(canvas).not.toBeNull();
    expect(canvas?.width).toBe(1200);
    expect(canvas?.height).toBe(800);

    // Simulate backgrounded / occluded WebView2 where rAF never advances: safety timer must release canvas.
    vi.advanceTimersByTime(4_100);
    expect(document.querySelector("canvas.pinkie-confetti")).toBeNull();
    expect(canvas?.width).toBe(0);
    expect(canvas?.height).toBe(0);
  });
});
