import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { installPinkieMotion, type PinkieMotionApi } from "./motion-boot.ts";
import { installMotionPreference } from "./motion-preference-boot.ts";

const html = readFileSync("index.html", "utf8");
const parserMarker = Symbol.for("pinkie.motion.parser-progress.v1");
type NativeWindow = Window & Record<string, unknown>;

function parse(options: { handoff?: string; legacy?: PinkieMotionApi } = {}) {
  const errors: Error[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (err) => errors.push(err));
  const images: FakeImage[] = [];
  class FakeImage {
    decoding = "";
    naturalWidth = 20;
    src = "";
    private handlers = new Map<string, () => void>();
    addEventListener(type: string, listener: () => void) {
      this.handlers.set(type, listener);
    }
    fire(type: string) {
      this.handlers.get(type)?.();
    }
    decode = () => Promise.resolve();
    constructor() {
      images.push(this);
    }
  }
  // The retained handoff and other synchronous readers run before the
  // module entry, so assert the actual parser-created object at that point.
  const markup = html
    .replace("<html ", '<html data-pinkie-native-glass="1" ')
    .replace(
      "<openclaw-app>",
      "<script>window.parserReader = window.PinkieMotion;</script><openclaw-app>",
    );
  const dom = new JSDOM(markup, {
    url: "https://ui.example/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(win) {
      win.matchMedia = (query: string) =>
        ({ matches: query.includes("min-width: 0px"), media: query }) as MediaQueryList;
      win.localStorage.setItem("pinkie.motion.reduce.v1", "0");
      if (options.handoff) {
        win.sessionStorage.setItem("laolao:mode-handoff", options.handoff);
      }
      if (options.legacy) {
        (win as unknown as NativeWindow).PinkieMotion = options.legacy;
      }
      Object.defineProperty(win, "Image", { value: FakeImage });
    },
  });
  return { dom, win: dom.window as unknown as NativeWindow, images, errors };
}

describe("native motion parser bridge", () => {
  it("publishes every synchronous consumer method even without a mode handoff", async () => {
    const { dom, win, images, errors } = parse();
    try {
      const early = win.parserReader as PinkieMotionApi;
      expect(early).toBeDefined();
      for (const method of [
        "progress",
        "updateProgress",
        "displayedProgress",
        "animateProgress",
        "finishProgress",
        "text",
        "preload",
        "stable",
        "frames",
        "reduced",
        "modeAssets",
        "chatReady",
        "enter",
      ] as const) {
        expect(typeof early[method]).toBe("function");
      }
      expect((win.Pinkie as { motion: unknown }).motion).toBe(early);
      expect(early.reduced()).toBe(false);
      expect(early.chatReady("project")).toBe(false);
      win.document.documentElement.setAttribute("data-laolao-mode", "project");
      const input = win.document.createElement("textarea");
      input.className = "agent-chat__input";
      win.document.body.append(input);
      expect(early.chatReady("project")).toBe(true);
      const stable = early.stable(() => true, 10);
      expect([stable(1), stable(11)]).toEqual([false, true]);
      expect(await early.modeAssets("metre")).toEqual([]);
      const assets = early.modeAssets("project");
      expect(images.map((image) => image.src)).toEqual([
        "/laolao-mode-transition-project.png",
        "/laolao-mode-project-hd.png",
        "/laolao-wallpaper-project.png",
      ]);
      images.forEach((image) => image.fire("load"));
      expect(await assets).toEqual([true, true, true]);
      expect(errors).toEqual([]);
    } finally {
      dom.window.close();
    }
  });

  it("adopts progress for every bar, pending images and the same enter timer without state loss", async () => {
    const { dom, win, images, errors } = parse({
      handoff: '{"mode":"metre","progress":93}',
    });
    try {
      const early = win.parserReader as PinkieMotionApi;
      const { document } = win;
      const fill = document.createElement("div");
      const label = document.createElement("span");
      const bar = document.createElement("div");
      expect(early.progress(fill, label, bar, 76)).toBe(76);
      const pending = early.preload("/test.png");
      expect(images).toHaveLength(1);
      const setTimer = vi.spyOn(win, "setTimeout");
      const clearTimer = vi.spyOn(win, "clearTimeout");
      early.enter();
      const timer = setTimer.mock.results.at(-1)?.value;
      expect(document.documentElement.hasAttribute("data-laolao-mode-enter")).toBe(true);
      const promoted = installPinkieMotion(win)!;
      expect(promoted).toBe(early);
      expect(win.PinkieMotion).toBe(early);
      expect((win.Pinkie as { motion: unknown }).motion).toBe(early);
      expect(Reflect.has(early, parserMarker)).toBe(false);
      expect(promoted.progress(fill, label, bar, 5)).toBe(76);
      expect([label.textContent, bar.getAttribute("aria-valuenow"), fill.style.transform]).toEqual([
        "76%",
        "76",
        "scaleX(0.76)",
      ]);
      const splashFill = document.getElementById("laolao-splash-fill")!;
      expect(promoted.progress(splashFill, null, null, 68)).toBe(93);
      expect(promoted.preload("/test.png")).toBe(pending);
      expect(images).toHaveLength(1);
      images[0].fire("load");
      expect(await pending).toBe(true);
      promoted.enter();
      expect(clearTimer).toHaveBeenCalledWith(timer);
      expect(setTimer.mock.calls.filter((args) => args[1] === 1250)).toHaveLength(2);
      expect(installPinkieMotion(win)).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      dom.window.close();
    }
  });

  it.each([
    null,
    {},
    { progressValues: new WeakMap(), fxOwned: new Set(), images: new Map(), enterTimer: null },
  ])("leaves a foreign malformed parser marker untouched (%s)", (marker) => {
    const legacy = { [parserMarker]: marker };
    const target = { document, PinkieMotion: legacy };
    expect(installPinkieMotion(target)).toBeNull();
    expect(target.PinkieMotion).toBe(legacy);
  });

  it("keeps the parser media-list listeners through preference hydration and yields to retained motion", () => {
    const { dom, win, errors } = parse();
    try {
      const list = win.matchMedia("(prefers-reduced-motion: reduce)");
      const changed = vi.fn();
      list.addEventListener("change", changed);
      const motion = win.PinkieMotion as PinkieMotionApi;
      const preference = installMotionPreference(win, () => null)!;
      expect(changed).not.toHaveBeenCalled();
      expect(preference.reduce).toBe(false);
      preference.set(true);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(motion.reduced()).toBe(true);
      expect(installPinkieMotion(win)).toBe(motion);
      preference.set(false);
      expect(changed).toHaveBeenCalledTimes(2);
      expect(motion.reduced()).toBe(false);
      expect(errors).toEqual([]);
      const other = parse({ legacy: motion });
      try {
        expect(other.win.parserReader).toBe(motion);
        expect(installPinkieMotion(other.win)).toBeNull();
        expect(other.errors).toEqual([]);
      } finally {
        other.dom.window.close();
      }
    } finally {
      dom.window.close();
    }
  });
});
