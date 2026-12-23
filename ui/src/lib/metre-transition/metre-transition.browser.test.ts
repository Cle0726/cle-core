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
