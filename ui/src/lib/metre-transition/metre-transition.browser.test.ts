import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { createMetreTransition, OPEN } from "./metre-transition.ts";

// Real canvas animation with synthetic mode changes only. No engine, gateway,
// user data or persisted preferences; the root attributes are restored.
describe("Metre count-in transition in Chromium", () => {
  const root = document.documentElement;
  let oldTheme: string | null;
  let oldNight: boolean;
  let oldReduce: boolean;
  beforeEach(async () => {
    oldTheme = root.getAttribute("data-theme");
    oldNight = root.hasAttribute("data-pinkie-night");
    oldReduce = root.hasAttribute("data-pinkie-reduce-motion");
    root.removeAttribute("data-pinkie-reduce-motion");
    await page.viewport(390, 540);
  });
  afterEach(() => {
    if (oldTheme === null) {
      root.removeAttribute("data-theme");
    } else {
      root.setAttribute("data-theme", oldTheme);
    }
    root.toggleAttribute("data-pinkie-night", oldNight);
    root.toggleAttribute("data-pinkie-reduce-motion", oldReduce);
  });

  it.each([
    ["light", [247, 246, 243, 255]],
    ["dark", [21, 21, 20, 255]],
  ] as const)(
    "uses %s paper, dispatches sweep, then removes the entry cover",
    async (theme, color) => {
      root.setAttribute("data-theme", theme);
      root.toggleAttribute("data-pinkie-night", theme === "dark");
      const transition = createMetreTransition({ win: window, doc: document });
      const sweep: unknown[] = [];
      const onSweep = (event: Event) => sweep.push((event as CustomEvent).detail);
      window.addEventListener("pinkie:metre-sweep", onSweep);
      const entry = transition.play();
      expect(entry).not.toBeNull();
      try {
        await entry!.ready;
        await entry!.covered;
        expect(entry!.overlay.isConnected).toBe(true);
        const canvas = entry!.overlay.querySelector("canvas")!;
        expect(canvas.getBoundingClientRect().width).toBe(390);
        const data = canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data;
        expect([...data]).toEqual(color);
        await entry!.finish();
        expect(sweep).toEqual([{ ms: OPEN }]);
        expect(entry!.overlay.isConnected).toBe(false);
      } finally {
        entry?.abort();
        window.removeEventListener("pinkie:metre-sweep", onSweep);
      }
    },
    10_000,
  );

  it("preserves every covered score pixel and the exact same-host legacy wordmark", async () => {
    root.setAttribute("data-theme", "light");
    root.removeAttribute("data-pinkie-night");
    const callbacks: FrameRequestCallback[] = [];
    let now = 0;
    const win = {
      innerWidth: 390,
      innerHeight: 540,
      devicePixelRatio: 1,
      matchMedia: window.matchMedia.bind(window),
      performance: { now: () => now },
      requestAnimationFrame: (callback: FrameRequestCallback) => callbacks.push(callback),
      setTimeout: window.setTimeout.bind(window),
      CustomEvent: window.CustomEvent,
      dispatchEvent: window.dispatchEvent.bind(window),
    } as unknown as Window & typeof globalThis;
    const entry = createMetreTransition({ win, doc: document }).play()!;
    let covered = false;
    const settled = entry.covered.then(() => {
      covered = true;
    });
    try {
      // One deterministic score frame per 10ms, without replacing any global
      // animation clock or tying the proof to machine load.
      for (let frame = 0; frame < 50; frame += 1) {
        if (covered) {
          break;
        }
        now += 10;
        for (const callback of callbacks.splice(0)) {
          callback(now);
        }
        for (let tick = 0; tick < 8; tick += 1) {
          await Promise.resolve();
        }
      }
      expect(covered).toBe(true);
      await settled;
      expect(now).toBe(400);
      const canvas = entry.overlay.querySelector("canvas")!;
      expect([canvas.width, canvas.height]).toEqual([390, 540]);
      const pixels = canvas.getContext("2d")!.getImageData(0, 0, 390, 540).data;

      // Independent legacy wordmark oracle: same host, font and positioning.
      // Different browser rasterizers legitimately draw a different number of
      // glyph pixels (e.g. WebKit's 197 instead of Chromium's 184). The full
      // non-text raster and every wordmark pixel must still match exactly.
      const reference = canvas.cloneNode(false) as HTMLCanvasElement;
      entry.overlay.append(reference);
      const context = reference.getContext("2d")!;
      const bg = [247, 246, 243, 255];
      context.fillStyle = "#F7F6F3";
      context.fillRect(0, 0, 390, 540);
      context.font = '600 10px ui-monospace, "Cascadia Mono", Consolas, monospace';
      context.textAlign = "center";
      context.textBaseline = "top";
      context.fillStyle = "#DDDAD3";
      context.fillText("METRE", 104.5, 312);
      const expected = context.getImageData(0, 0, 390, 540).data;
      let geometryHash = 2166136261;
      let geometryInk = 0;
      let markInk = 0;
      let markMismatch = 0;
      let totalInk = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const x = (i / 4) % 390;
        const y = Math.floor(i / 4 / 390);
        const wordmark = x >= 72 && x < 137 && y >= 305 && y < 332;
        const actualInk = bg.some((value, k) => pixels[i + k] !== value);
        if (actualInk) {
          totalInk += 1;
        }
        if (wordmark) {
          if (bg.some((value, k) => expected[i + k] !== value)) {
            markInk += 1;
          }
          if (bg.some((_, k) => pixels[i + k] !== expected[i + k])) {
            markMismatch += 1;
          }
        } else if (actualInk) {
          geometryInk += 1;
        }
        for (let k = 0; k < 4; k += 1) {
          geometryHash = Math.imul(geometryHash ^ (wordmark ? bg[k] : pixels[i + k]), 16777619);
        }
      }
      expect(geometryInk).toBe(2035);
      expect((geometryHash >>> 0).toString(16)).toBe("1f2af7d6");
      expect(markMismatch).toBe(0);
      expect(markInk).toBeGreaterThan(0);
      expect(totalInk).toBe(geometryInk + markInk);
      reference.remove();
    } finally {
      entry.abort();
      for (const callback of callbacks.splice(0)) {
        callback(now);
      }
    }
  });

  it("leaves covered until handoff release and skips animation for reduced motion", async () => {
    const transition = createMetreTransition({ win: window, doc: document });
    const leave = transition.leave("unrestricted")!;
    try {
      expect(leave.handoff.intro).toBe(0);
      await leave.handoff.hold;
      await leave.covered;
      expect(leave.overlay.isConnected).toBe(true);
      leave.release();
      expect(leave.overlay.isConnected).toBe(false);
      root.setAttribute("data-pinkie-reduce-motion", "");
      expect(transition.play()).toBeNull();
      expect(transition.leave("chat")).toBeNull();
      expect(document.querySelector(".pk-metre-transition")).toBeNull();
    } finally {
      leave.release();
    }
  }, 10_000);
});
