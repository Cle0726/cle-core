/* @vitest-environment jsdom */

// K6 laser-pointer: overlay lifecycle, global listeners bound only while
// active, pen / highlighter strokes with undo / redo, keys, Shift+wheel, the
// left toolbar and the sidebar footer launcher (first half); the hint strip,
// spotlight / magnifier, settings panel and rail launcher (second half).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LASER_SETTINGS_KEY } from "../laser-settings.ts";
import { LASER_HINTS, LASER_TOOLS } from "./laser-ink.ts";
import {
  LASER_CANVAS_ID,
  LASER_ENTRY_ID,
  LASER_HINT_COMPOSER,
  LASER_HINT_COMPOSER_GAP,
  LASER_HINT_ID,
  LASER_HINT_MIN_BOTTOM,
  LASER_INK_CLASS,
  LASER_ON_CLASS,
  LASER_RAIL_ENTRY_ID,
  LASER_SETTINGS_ID,
  LASER_TOOLBAR_ID,
  SETTINGS_EDGE,
  SETTINGS_GAP,
  SETTINGS_MAX_HEIGHT,
  SETTINGS_WIDTH,
  createLaserPointer,
  type LaserPointer,
} from "./laser-pointer.ts";

const GLOBAL_TYPES = [
  "resize",
  "pointermove",
  "pointerdown",
  "pointerup",
  "pointercancel",
  "blur",
  "selectstart",
  "dragstart",
  "click",
  "keydown",
  "wheel",
];

let pointer: LaserPointer | null = null;
let frames: FrameRequestCallback[] = [];
let clock = 0;
// Canvas calls made by the frame loop, by method name.
let drawn: string[] = [];

function fakeContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() };
  return new Proxy({} as Record<string | symbol, unknown>, {
    get(store, key) {
      if (key in store) {
        return store[key];
      }
      if (key === "createRadialGradient") {
        return () => gradient;
      }
      return () => {
        drawn.push(String(key));
      };
    },
    set(store, key, value) {
      store[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function make(): LaserPointer {
  pointer = createLaserPointer({
    doc: document,
    win: window,
    storage: window.localStorage,
    reducedMotion: false,
    now: () => clock,
  });
  return pointer;
}

function pointerEvent(type: string, x: number, y: number, button = 0): void {
  window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true }));
}

function runFrames(t = 0): void {
  for (const cb of frames.splice(0)) {
    cb(t);
  }
}

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
const hintText = () => document.getElementById(LASER_HINT_ID)?.textContent;

function stubCapture(result?: Promise<MediaStream>) {
  let ended: (() => void) | null = null;
  const track = {
    stop: vi.fn(),
    addEventListener: (type: string, fn: () => void) => {
      if (type === "ended") {
        ended = fn;
      }
    },
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  const getDisplayMedia = vi.fn(() => result ?? Promise.resolve(stream));
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getDisplayMedia },
    configurable: true,
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  return { track, stream, getDisplayMedia, end: () => ended?.() };
}

function pressKey(init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function footer(): HTMLElement {
  const shell = document.createElement("div");
  shell.className = "sidebar-shell__footer";
  const bar = document.createElement("div");
  bar.className = "sidebar-footer-bar";
  shell.append(bar);
  document.body.append(shell);
  return bar;
}

beforeEach(() => {
  frames = [];
  clock = 0;
  drawn = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => fakeContext() as never,
  );
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    frames.push(cb);
    return frames.length;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
});

afterEach(() => {
  pointer?.dispose();
  pointer = null;
  document.body.replaceChildren();
  document.documentElement.className = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  window.localStorage.clear();
  delete (navigator as unknown as Record<string, unknown>).mediaDevices;
  vi.restoreAllMocks();
});

describe("overlay lifecycle", () => {
  it("on() adds the canvas, toolbar and root class; off() removes all of it", () => {
    const p = make();
    p.on();
    expect(p.active()).toBe(true);
    expect(document.documentElement.classList.contains(LASER_ON_CLASS)).toBe(true);
    expect(document.getElementById(LASER_CANVAS_ID)).toBeInstanceOf(HTMLCanvasElement);
    const bar = document.getElementById(LASER_TOOLBAR_ID);
    expect(bar?.getAttribute("role")).toBe("toolbar");
    expect(
      [...bar!.querySelectorAll<HTMLElement>("[data-tool]")].map((b) => b.getAttribute("title")),
    ).toEqual(["激光笔（1）", "画笔（2）", "荧光笔（3）", "聚光灯（4）", "放大镜（5）"]);
    expect([...bar!.querySelectorAll<HTMLElement>("[data-act]")].map((b) => b.dataset.act)).toEqual(
      ["undo", "redo", "clear", "close"],
    );
    p.off();
    expect(p.active()).toBe(false);
    expect(document.documentElement.classList.contains(LASER_ON_CLASS)).toBe(false);
    expect(document.getElementById(LASER_CANVAS_ID)).toBeNull();
    expect(document.getElementById(LASER_TOOLBAR_ID)).toBeNull();
  });

  it("binds global listeners only while active and releases every one on off()", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const rootAdd = vi.spyOn(document.documentElement, "addEventListener");
    const rootRemove = vi.spyOn(document.documentElement, "removeEventListener");
    const p = make();
    expect(add).not.toHaveBeenCalled();
    p.on();
    expect(add.mock.calls.map((c) => c[0]).toSorted()).toEqual(GLOBAL_TYPES.toSorted());
    expect(add.mock.calls.find((c) => c[0] === "wheel")?.[2]).toEqual({ passive: false });
    expect(add.mock.calls.find((c) => c[0] === "pointerdown")?.[2]).toEqual({ passive: false });
    expect(add.mock.calls.find((c) => c[0] === "click")?.[2]).toBe(true);
    expect(rootAdd.mock.calls.map((c) => c[0])).toEqual(["pointerleave"]);
    p.off();
    for (const [type, listener, options] of add.mock.calls) {
      if (options === true) {
        expect(remove).toHaveBeenCalledWith(type, listener, true);
      } else {
        expect(remove).toHaveBeenCalledWith(type, listener);
      }
    }
    expect(rootRemove).toHaveBeenCalledWith("pointerleave", rootAdd.mock.calls[0][1]);
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
  });

  it("keeps animating frames and draws without throwing", () => {
    const p = make();
    p.on();
    clock = 10;
    pointerEvent("pointermove", 300, 300);
    clock = 20;
    pointerEvent("pointermove", 310, 305);
    clock = 30;
    pointerEvent("pointermove", 330, 300);
    pointerEvent("pointerdown", 330, 300);
    expect(p.trailPoints()).toBe(3);
    for (let i = 0; i < 3; i++) {
      frames.shift()?.(40 + i * 16);
    }
    expect(frames.length).toBe(1);
  });
});

describe("tools and strokes", () => {
  it("records laser samples only with the laser, and drops them on a tool switch", () => {
    const p = make();
    p.on();
    pointerEvent("pointermove", 100, 100);
    pointerEvent("pointermove", 100.5, 100.5);
    pointerEvent("pointermove", 120, 100);
    expect(p.trailPoints()).toBe(2);
    p.setTool("pen");
    expect(p.trailPoints()).toBe(0);
    pointerEvent("pointermove", 140, 100);
    expect(p.trailPoints()).toBe(0);
    p.setTool("zoom");
    expect(p.tool()).toBe("pen");
  });

  it("commits pen strokes on pointerup and drives undo / redo / clear and the toolbar state", () => {
    const p = make();
    p.on();
    p.setTool("pen");
    const bar = document.getElementById(LASER_TOOLBAR_ID)!;
    const act = (name: string) => bar.querySelector<HTMLButtonElement>(`[data-act="${name}"]`)!;
    expect(act("undo").disabled).toBe(true);
    pointerEvent("pointerdown", 10, 10);
    pointerEvent("pointermove", 30, 10);
    pointerEvent("pointermove", 50, 12);
    pointerEvent("pointerup", 50, 12);
    expect(p.strokes()).toBe(1);
    expect(p.strokePoints()).toEqual([3]);
    expect(act("undo").disabled).toBe(false);
    expect(bar.querySelector('[data-tool="pen"]')?.getAttribute("aria-pressed")).toBe("true");

    // A click without travel is not a stroke; a right button never starts one.
    pointerEvent("pointerdown", 80, 80);
    pointerEvent("pointerup", 80, 80);
    pointerEvent("pointerdown", 90, 90, 2);
    pointerEvent("pointermove", 120, 90);
    pointerEvent("pointerup", 120, 90);
    expect(p.strokes()).toBe(1);

    act("undo").click();
    expect(p.strokes()).toBe(0);
    expect(act("redo").disabled).toBe(false);
    act("redo").click();
    expect(p.strokes()).toBe(1);
    act("clear").click();
    expect(p.strokes()).toBe(0);
    expect(act("clear").disabled).toBe(true);
    act("close").click();
    expect(p.active()).toBe(false);
  });

  it("prevents text selection, dragstart, and accidental clicks while drawing with pen or highlighter", () => {
    const p = make();
    const paragraph = document.createElement("p");
    paragraph.textContent = "selectable chat text";
    const clicked = vi.fn();
    paragraph.addEventListener("click", clicked);
    document.body.append(paragraph);

    p.on();
    expect(document.documentElement.classList.contains(LASER_INK_CLASS)).toBe(false);
    p.setTool("pen");
    expect(document.documentElement.classList.contains(LASER_INK_CLASS)).toBe(true);

    const down = new MouseEvent("pointerdown", {
      clientX: 40,
      clientY: 40,
      button: 0,
      bubbles: true,
      cancelable: true,
    });
    paragraph.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);

    const sel = new Event("selectstart", { bubbles: true, cancelable: true });
    paragraph.dispatchEvent(sel);
    expect(sel.defaultPrevented).toBe(true);

    const drag = new Event("dragstart", { bubbles: true, cancelable: true });
    paragraph.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);

    pointerEvent("pointermove", 90, 60);
    pointerEvent("pointercancel", 90, 60);
    expect(p.strokes()).toBe(1);

    const strayClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    paragraph.dispatchEvent(strayClick);
    expect(strayClick.defaultPrevented).toBe(true);
    expect(clicked).not.toHaveBeenCalled();

    // Clicking a toolbar button does not start an ink stroke.
    const barBtn = document.querySelector<HTMLButtonElement>(
      `#${LASER_TOOLBAR_ID} [data-tool="hl"]`,
    )!;
    const barDown = new MouseEvent("pointerdown", {
      clientX: 12,
      clientY: 12,
      button: 0,
      bubbles: true,
      cancelable: true,
    });
    barBtn.dispatchEvent(barDown);
    expect(barDown.defaultPrevented).toBe(false);
    barBtn.click();
    expect(p.tool()).toBe("hl");
    expect(document.documentElement.classList.contains(LASER_INK_CLASS)).toBe(true);

    p.setTool("laser");
    expect(document.documentElement.classList.contains(LASER_INK_CLASS)).toBe(false);
  });

  it("a new stroke empties the redo stack", () => {
    const p = make();
    p.on();
    p.setTool("hl");
    for (const x of [10, 200]) {
      pointerEvent("pointerdown", x, 10);
      pointerEvent("pointermove", x + 40, 10);
      pointerEvent("pointerup", x + 40, 10);
    }
    p.undo();
    pointerEvent("pointerdown", 400, 10);
    p.redo();
    expect(p.strokes()).toBe(1);
  });
});

describe("keyboard and wheel", () => {
  it("switches tools with 1-5, undoes with Cmd/Ctrl+Z, clears with C, leaves on Escape", () => {
    const p = make();
    p.on();
    pressKey({ key: "2" });
    expect(p.tool()).toBe("pen");
    pressKey({ key: "6" });
    expect(p.tool()).toBe("pen");
    pointerEvent("pointerdown", 10, 10);
    pointerEvent("pointermove", 40, 10);
    pointerEvent("pointerup", 40, 10);
    const undo = pressKey({ key: "z", ctrlKey: true });
    expect(undo.defaultPrevented).toBe(true);
    expect(p.strokes()).toBe(0);
    pressKey({ key: "z", metaKey: true, shiftKey: true });
    expect(p.strokes()).toBe(1);
    pressKey({ key: "c" });
    expect(p.strokes()).toBe(0);
    pressKey({ key: "Escape" });
    expect(p.active()).toBe(false);
  });

  it("leaves typing targets alone (but Escape still exits)", () => {
    const p = make();
    p.on();
    const input = document.createElement("textarea");
    document.body.append(input);
    pressKey({ key: "3" }, input);
    expect(p.tool()).toBe("laser");
    pressKey({ key: "Escape" }, input);
    expect(p.active()).toBe(false);
  });

  it("Shift+wheel retunes the active tool and persists; a plain wheel does nothing", () => {
    const p = make();
    p.on();
    const plain = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    window.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(p.settings.width).toBe(1);
    const tuned = new WheelEvent("wheel", { deltaY: -100, shiftKey: true, cancelable: true });
    window.dispatchEvent(tuned);
    expect(tuned.defaultPrevented).toBe(true);
    expect(p.settings.width).toBeCloseTo(1.1);
    expect(JSON.parse(window.localStorage.getItem(LASER_SETTINGS_KEY) ?? "{}").width).toBeCloseTo(
      1.1,
    );
  });

  it("reads saved settings on creation", () => {
    window.localStorage.setItem(LASER_SETTINGS_KEY, JSON.stringify({ penWidth: 6 }));
    expect(make().settings.penWidth).toBe(6);
  });
});

describe("left toolbar", () => {
  it("slides in near the left edge and hides 500ms after the pointer moves away", () => {
    // The animation frame is already spied on by beforeEach. Do not let
    // fake timers replace that spy and leak it into later jsdom suites.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const p = make();
      p.on();
      const bar = document.getElementById(LASER_TOOLBAR_ID)!;
      pointerEvent("pointermove", 20, 300);
      expect(bar.classList.contains("laolao-laser-toolbar--show")).toBe(true);
      pointerEvent("pointermove", 150, 300);
      vi.advanceTimersByTime(600);
      expect(bar.classList.contains("laolao-laser-toolbar--show")).toBe(true);
      pointerEvent("pointermove", 400, 300);
      vi.advanceTimersByTime(499);
      expect(bar.classList.contains("laolao-laser-toolbar--show")).toBe(true);
      vi.advanceTimersByTime(1);
      expect(bar.classList.contains("laolao-laser-toolbar--show")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("footer launcher", () => {
  it("mounts once into the footer bar, before the more button, and toggles the overlay", () => {
    const bar = footer();
    const more = document.createElement("button");
    more.className = "laolao-footer-more";
    bar.append(more);
    const p = make();
    p.mountLauncher();
    p.mountLauncher();
    const entries = document.querySelectorAll(`#${LASER_ENTRY_ID}`);
    expect(entries.length).toBe(1);
    const btn = entries[0] as HTMLButtonElement;
    expect(btn.nextElementSibling).toBe(more);
    expect(btn.className).toBe("sidebar-brand__icon sidebar-footer-icon");
    expect(btn.title).toBe("演示工具：左键开启，右键设置（ESC 退出）");
    expect(btn.getAttribute("aria-label")).toBe("演示工具：激光笔、画笔、荧光笔、聚光灯、放大镜");
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    btn.click();
    expect(p.active()).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    btn.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    expect(document.getElementById(LASER_SETTINGS_ID)).not.toBeNull();
    btn.click();
    expect(p.active()).toBe(false);
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  });

  it("removes the launcher when the footer is gone or in Metre", () => {
    footer();
    const p = make();
    p.mountLauncher();
    expect(document.getElementById(LASER_ENTRY_ID)).not.toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    p.mountLauncher();
    expect(document.getElementById(LASER_ENTRY_ID)).toBeNull();
    document.documentElement.removeAttribute("data-laolao-mode");
    p.mountLauncher();
    expect(document.getElementById(LASER_ENTRY_ID)).not.toBeNull();
    document.querySelector(".sidebar-shell__footer")?.remove();
    p.mountLauncher();
    expect(document.getElementById(LASER_ENTRY_ID)).toBeNull();
  });
});

describe("hint strip", () => {
  it("announces the toolbox and each tool, slides away after 2.6s and leaves with the overlay", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const p = make();
      p.on();
      const hint = document.getElementById(LASER_HINT_ID)!;
      expect(hint.textContent).toBe(LASER_HINTS.on);
      expect(hint.classList.contains("laolao-laser-hint--show")).toBe(false);
      runFrames();
      expect(hint.classList.contains("laolao-laser-hint--show")).toBe(true);
      vi.advanceTimersByTime(2599);
      expect(hint.classList.contains("laolao-laser-hint--show")).toBe(true);
      vi.advanceTimersByTime(1);
      expect(hint.classList.contains("laolao-laser-hint--show")).toBe(false);
      p.setTool("hl");
      expect(document.getElementById(LASER_HINT_ID)).toBe(hint);
      expect(hint.textContent).toBe("荧光笔 · 半透明宽笔触，不遮字");
      p.off();
      expect(document.getElementById(LASER_HINT_ID)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sits above the composer instead of on its toolbar row, and keeps the CSS spot without one", () => {
    // Without a composer the strip keeps the injection's CSS `bottom: 34px`.
    const p = make();
    p.on();
    const hint = document.getElementById(LASER_HINT_ID)!;
    expect(hint.style.bottom).toBe("");

    // An 820-wide chat page: input box + toolbar row from y=782 to the bottom.
    const composer = document.createElement("div");
    composer.className = LASER_HINT_COMPOSER.slice(1);
    const top = window.innerHeight - 118;
    composer.getBoundingClientRect = () =>
      ({
        top,
        bottom: top + 88,
        left: 0,
        right: 820,
        width: 820,
        height: 88,
        x: 0,
        y: top,
      }) as DOMRect;
    document.body.append(composer);
    try {
      p.setTool("spot");
      expect(hint.textContent).toBe(LASER_TOOLS.spot.hint);
      expect(hint.style.bottom).toBe(`${118 + LASER_HINT_COMPOSER_GAP}px`);

      // A composer hugging the bottom edge never pushes the strip below its CSS spot.
      const low = window.innerHeight - 10;
      composer.getBoundingClientRect = () =>
        ({
          top: low,
          bottom: low + 10,
          left: 0,
          right: 820,
          width: 820,
          height: 10,
          x: 0,
          y: low,
        }) as DOMRect;
      p.setTool("hl");
      expect(hint.style.bottom).toBe(`${LASER_HINT_MIN_BOTTOM}px`);

      // A hidden composer (display:none, zero rect) is ignored.
      composer.getBoundingClientRect = () =>
        ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 }) as DOMRect;
      p.setTool("spot");
      expect(hint.style.bottom).toBe("");
    } finally {
      composer.remove();
    }
  });
});

describe("spotlight and magnifier", () => {
  it("4 selects the spotlight, which dims the screen around the pointer and retunes its aperture", () => {
    const p = make();
    p.on();
    pointerEvent("pointermove", 300, 300);
    runFrames(16);
    expect(drawn).not.toContain("fillRect");
    pressKey({ key: "4" });
    expect(p.tool()).toBe("spot");
    expect(hintText()).toBe(LASER_TOOLS.spot.hint);
    pointerEvent("pointermove", 320, 300);
    expect(p.trailPoints()).toBe(0);
    drawn = [];
    runFrames(32);
    expect(drawn).toContain("fillRect");
    window.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, shiftKey: true, cancelable: true }),
    );
    expect(p.settings.spotRadius).toBe(140);
  });

  it("falls back to the spotlight with the injection's hint where screen capture is missing", () => {
    const p = make();
    p.on();
    pressKey({ key: "5" });
    expect(p.tool()).toBe("spot");
    expect(hintText()).toBe(LASER_HINTS.magUnsupported);
  });

  it("captures the screen for the lens and stops the capture when the tool changes", async () => {
    const media = stubCapture();
    const p = make();
    p.on();
    p.setTool("mag");
    expect(media.getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: false });
    await flush();
    expect(p.tool()).toBe("mag");
    expect(hintText()).toBe(LASER_TOOLS.mag.hint);
    pointerEvent("pointermove", 200, 200);
    drawn = [];
    runFrames(16);
    expect(drawn.filter((name) => name === "arc").length).toBeGreaterThanOrEqual(2);
    p.setTool("pen");
    expect(media.track.stop).toHaveBeenCalledTimes(1);
  });

  it("returns to the spotlight when the share ends or permission is refused", async () => {
    const media = stubCapture();
    const p = make();
    p.on();
    p.setTool("mag");
    await flush();
    media.end();
    expect(media.track.stop).toHaveBeenCalled();
    expect(p.tool()).toBe("spot");
    expect(hintText()).toBe(LASER_HINTS.magEnded);

    media.getDisplayMedia.mockImplementationOnce(() => Promise.reject(new Error("denied")));
    p.setTool("mag");
    await flush();
    expect(p.tool()).toBe("spot");
    expect(hintText()).toBe(LASER_HINTS.magDenied);
  });

  it("captures only while the overlay is on and releases a capture that resolves after off()", async () => {
    let resolve!: (stream: MediaStream) => void;
    const media = stubCapture(
      new Promise<MediaStream>((r) => {
        resolve = r;
      }),
    );
    const p = make();
    p.setTool("mag");
    expect(media.getDisplayMedia).not.toHaveBeenCalled();
    p.on();
    expect(media.getDisplayMedia).toHaveBeenCalledTimes(1);
    p.off();
    resolve(media.stream);
    await flush();
    expect(media.track.stop).toHaveBeenCalledTimes(1);
    expect(p.tool()).toBe("mag");
  });

  it("uses native viewport snapshot capture for magnifier where getDisplayMedia is absent", async () => {
    const capture = vi.fn(async () => {
      expect(document.getElementById(LASER_CANVAS_ID)?.style.visibility).toBe("hidden");
      return "data:image/jpeg;base64,AAAA";
    });
    const origCreate = document.createElement.bind(document);
    const imgLoad = vi.spyOn(document, "createElement");
    imgLoad.mockImplementation(((tag: string) => {
      const el = origCreate(tag);
      if (tag === "img") {
        Object.defineProperty(el, "naturalWidth", { value: 1280, configurable: true });
        Object.defineProperty(el, "naturalHeight", { value: 800, configurable: true });
        Object.defineProperty(el, "complete", { value: true, configurable: true });
      }
      return el;
    }) as typeof document.createElement);
    pointer = createLaserPointer({
      doc: document,
      win: window,
      storage: window.localStorage,
      reducedMotion: false,
      now: () => clock,
      captureViewport: () => capture,
    });
    pointer.on();
    pointer.setTool("mag");
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(pointer.tool()).toBe("mag");
    expect(document.getElementById(LASER_CANVAS_ID)?.style.visibility).toBe("");
    pointerEvent("pointermove", 240, 180);
    drawn = [];
    runFrames(16);
    expect(drawn).toContain("drawImage");
    pointer.setTool("laser");
    expect(pointer.tool()).toBe("laser");
  });
});

describe("settings panel", () => {
  // jsdom has no layout; model the actual responsive stylesheet's panel size
  // so anchored dialog geometry is tested with measured dimensions.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.id === LASER_SETTINGS_ID
          ? Math.min(SETTINGS_WIDTH, window.innerWidth - 2 * SETTINGS_EDGE)
          : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.id === LASER_SETTINGS_ID
          ? Math.min(SETTINGS_MAX_HEIGHT, window.innerHeight - 56)
          : 0;
      },
    );
  });

  it("opens from the launcher's right-click with the injection's sliders, colours and foot", () => {
    footer();
    const p = make();
    p.mountLauncher();
    const btn = document.getElementById(LASER_ENTRY_ID)!;
    vi.spyOn(btn, "getBoundingClientRect").mockReturnValue({ left: 100, top: 700 } as DOMRect);
    btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const panel = document.getElementById(LASER_SETTINGS_ID)!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-label")).toBe("演示工具设置");
    expect(panel.querySelector("h4")?.firstChild?.textContent).toBe("演示工具设置");
    expect([...panel.querySelectorAll("h5")].map((h) => h.textContent)).toEqual([
      "激光笔",
      "画笔 / 荧光笔",
      "聚光灯 / 放大镜",
    ]);
    expect([...panel.querySelectorAll(".laser-row label")].map((l) => l.textContent)).toEqual([
      "粗细",
      "轨迹时长",
      "辉光",
      "画笔粗细",
      "荧光宽幅",
      "荧光浓度",
      "光孔大小",
      "压暗程度",
      "放大倍率",
      "颜色",
    ]);
    expect(panel.querySelectorAll('.laser-fields input[type="range"]').length).toBe(9);
    expect(panel.firstElementChild?.tagName).toBe("H4");
    for (const input of panel.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
      expect(input.id).toMatch(/^pinkie-laser-range-/);
      expect(input.labels?.[0]?.textContent).toBe(input.getAttribute("aria-label"));
    }
    expect(document.activeElement).toBe(panel.querySelector("h4 button"));
    expect(
      [...panel.querySelectorAll(".laser-swatch")].map((s) => s.getAttribute("aria-pressed")),
    ).toEqual(["true", "false", "false", "false"]);
    expect(panel.querySelector(".laser-foot")?.textContent).toBe("右键图标随时调整 · 设置自动保存");
    // Above the launcher: 600px tall (CSS max; jsdom has no layout), 10px gap.
    expect(panel.style.left).toBe("88px");
    expect(panel.style.top).toBe(`${700 - SETTINGS_GAP - SETTINGS_MAX_HEIGHT}px`);
    expect(panel.style.bottom).toBe("");
    btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
  });

  it("stays on screen: opens below a rail entry near the top, clamps a tall panel, and survives a hidden anchor", () => {
    const p = make();
    const inView = (panel: HTMLElement, height: number) => {
      const top = Number.parseFloat(panel.style.top);
      const left = Number.parseFloat(panel.style.left);
      expect(top).toBeGreaterThanOrEqual(48);
      expect(top + height).toBeLessThanOrEqual(window.innerHeight - SETTINGS_EDGE);
      expect(left).toBeGreaterThanOrEqual(SETTINGS_EDGE);
      expect(left + panel.offsetWidth).toBeLessThanOrEqual(window.innerWidth - SETTINGS_EDGE);
    };
    // The right rail entry sits near the top right: no room above, so below.
    const rail = document.createElement("button");
    rail.id = LASER_RAIL_ENTRY_ID;
    const railRect = { left: window.innerWidth - 44, top: 60, bottom: 96, width: 36, height: 36 };
    rail.getBoundingClientRect = () => railRect as DOMRect;
    document.body.append(rail);
    p.openSettings(rail);
    let panel = document.getElementById(LASER_SETTINGS_ID)!;
    expect(panel.style.top).toBe(`${96 + SETTINGS_GAP}px`);
    inView(panel, panel.offsetHeight);

    // Resize while open, using the legacy 48 px protected titlebar and
    // 8 px bottom margin; the measured panel scrolls its fields internally.
    const tall = vi.spyOn(window, "innerHeight", "get").mockReturnValue(500);
    const narrow = vi.spyOn(window, "innerWidth", "get").mockReturnValue(260);
    window.dispatchEvent(new Event("resize"));
    expect(panel.style.top).toBe("48px");
    expect(panel.offsetWidth).toBe(244);
    inView(panel, panel.offsetHeight);
    p.openSettings();
    tall.mockRestore();
    narrow.mockRestore();

    // A hidden anchor (zero rect) falls back to the bottom-left corner.
    rail.getBoundingClientRect = () =>
      ({ left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }) as DOMRect;
    p.openSettings(rail);
    panel = document.getElementById(LASER_SETTINGS_ID)!;
    expect(panel.style.left).toBe(`${SETTINGS_EDGE}px`);
    inView(panel, panel.offsetHeight);
    p.openSettings();
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
  });

  it("a real right-click on the launcher's svg toggles the panel closed, not closed-then-reopened", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      footer();
      const p = make();
      p.mountLauncher();
      const btn = document.getElementById(LASER_ENTRY_ID)!;
      const svg = btn.querySelector("svg")!;
      const rightClick = (el: Element) => {
        el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 2 }));
        el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      };
      rightClick(svg);
      expect(document.getElementById(LASER_SETTINGS_ID)).not.toBeNull();
      vi.advanceTimersByTime(0);
      // pointerdown on the <path> inside must not dismiss before contextmenu toggles.
      rightClick(svg.querySelector("path") ?? svg);
      expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();

      // Same for the rail entry, which also opens the panel.
      const rail = document.createElement("button");
      rail.id = LASER_RAIL_ENTRY_ID;
      rail.innerHTML = '<svg viewBox="0 0 24 24"><path d="M0 0h1"/></svg>';
      document.body.append(rail);
      p.openSettings(rail);
      vi.advanceTimersByTime(0);
      rail.querySelector("path")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      expect(document.getElementById(LASER_SETTINGS_ID)).not.toBeNull();
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies and saves slider and colour changes live", () => {
    const p = make();
    p.openSettings();
    const panel = document.getElementById(LASER_SETTINGS_ID)!;
    const inputs = panel.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(inputs[0].style.getPropertyValue("--p")).toBe(`${((1 - 0.5) / 1.5) * 100}%`);
    const trail = inputs[1];
    trail.value = "6000";
    trail.dispatchEvent(new Event("input"));
    expect(p.settings.trail).toBe(6000);
    expect(trail.closest(".laser-row")?.querySelector("output")?.textContent).toBe("6.0s");
    expect(trail.style.getPropertyValue("--p")).toBe("100%");
    const saved = () => JSON.parse(window.localStorage.getItem(LASER_SETTINGS_KEY) ?? "{}");
    expect(saved().trail).toBe(6000);
    const swatches = panel.querySelectorAll<HTMLButtonElement>(".laser-swatch");
    swatches[2].click();
    expect(p.settings.color).toBe(2);
    expect(saved().color).toBe(2);
    expect(swatches[2].getAttribute("aria-pressed")).toBe("true");
    expect(swatches[0].getAttribute("aria-pressed")).toBe("false");
    panel.querySelector<HTMLButtonElement>("h4 button")!.click();
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
  });

  it("closes on an outside pointerdown or the first Escape; the next Escape leaves the toolbox", () => {
    footer();
    const p = make();
    p.mountLauncher();
    const anchor = document.getElementById(LASER_ENTRY_ID)!;
    p.on();
    p.openSettings(anchor);
    const panel = document.getElementById(LASER_SETTINGS_ID)!;
    // A pointer event on the opener or within the dialog must not dismiss it.
    anchor.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    panel.querySelector("input")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(document.getElementById(LASER_SETTINGS_ID)).toBe(panel);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
    expect(p.active()).toBe(true);

    p.openSettings(anchor);
    const closer = document.querySelector<HTMLButtonElement>(`#${LASER_SETTINGS_ID} h4 button`)!;
    expect(document.activeElement).toBe(closer);
    expect(pressKey({ key: "Escape", isComposing: true }, closer).defaultPrevented).toBe(false);
    expect(closer.isConnected).toBe(true);
    expect(p.active()).toBe(true);
    const received = vi.fn();
    anchor.addEventListener("keydown", received);
    const escape = pressKey({ key: "Escape" }, anchor);
    expect(escape.defaultPrevented).toBe(true);
    expect(received).not.toHaveBeenCalled();
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
    expect(document.activeElement).toBe(anchor);
    expect(p.active()).toBe(true);
    // The old dialog's capture listener is gone, so the second Escape exits.
    pressKey({ key: "Escape" });
    expect(p.active()).toBe(false);
  });

  it("dismisses and returns focus on Escape or close even before enabling the overlay", () => {
    footer();
    const p = make();
    p.mountLauncher();
    const anchor = document.getElementById(LASER_ENTRY_ID)!;
    p.openSettings(anchor);
    const closer = document.querySelector<HTMLButtonElement>(`#${LASER_SETTINGS_ID} h4 button`)!;
    expect(document.activeElement).toBe(closer);
    expect(p.active()).toBe(false);
    const composing = pressKey({ key: "Escape", isComposing: true }, closer);
    expect(composing.defaultPrevented).toBe(false);
    expect(closer.isConnected).toBe(true);
    const escape = pressKey({ key: "Escape" }, closer);
    expect(escape.defaultPrevented).toBe(true);
    expect(closer.isConnected).toBe(false);
    expect(document.activeElement).toBe(anchor);
    p.openSettings(anchor);
    document.querySelector<HTMLButtonElement>(`#${LASER_SETTINGS_ID} h4 button`)!.click();
    expect(document.activeElement).toBe(anchor);
    // No stale capture listener after dismissal.
    expect(pressKey({ key: "Escape" }, anchor).defaultPrevented).toBe(false);
  });

  it("closes with the overlay", () => {
    const p = make();
    p.on();
    p.openSettings();
    p.off();
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
    expect(document.getElementById(LASER_HINT_ID)).toBeNull();
  });
});

describe("rail launcher", () => {
  function rail(): HTMLElement {
    const aside = document.createElement("aside");
    aside.className = "chat-workspace-rail chat-workspace-rail--collapsed";
    const browser = document.createElement("button");
    browser.id = "laolao-browser-workspace-entry";
    aside.append(browser);
    document.body.append(aside);
    return aside;
  }

  it("mounts once ahead of the browser entry with the wand icon and shares toggle and right-click", () => {
    const aside = rail();
    footer();
    const p = make();
    p.mountRail();
    p.mountRail();
    p.mountLauncher();
    const entries = document.querySelectorAll(`#${LASER_RAIL_ENTRY_ID}`);
    expect(entries.length).toBe(1);
    const btn = entries[0] as HTMLButtonElement;
    expect(btn.parentElement).toBe(aside);
    expect(btn.nextElementSibling?.id).toBe("laolao-browser-workspace-entry");
    expect(btn.className).toBe("pinkie-rail-quick");
    expect(btn.querySelector("svg")?.getAttribute("data-pinkie-ic")).toBe("wand");
    expect(btn.title).toBe("演示工具：左键开启，右键设置（ESC 退出）");
    expect(btn.getAttribute("aria-label")).toBe("演示工具：激光笔、画笔、荧光笔、聚光灯、放大镜");
    btn.click();
    expect(p.active()).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(document.getElementById(LASER_ENTRY_ID)?.getAttribute("aria-pressed")).toBe("true");
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    btn.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    expect(document.getElementById(LASER_SETTINGS_ID)).not.toBeNull();
    btn.click();
    expect(p.active()).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(document.getElementById(LASER_SETTINGS_ID)).toBeNull();
  });

  it("leaves in Metre or with the rail, and on dispose", () => {
    const aside = rail();
    const p = make();
    p.mountRail();
    expect(document.getElementById(LASER_RAIL_ENTRY_ID)).not.toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    p.mountRail();
    expect(document.getElementById(LASER_RAIL_ENTRY_ID)).toBeNull();
    document.documentElement.removeAttribute("data-laolao-mode");
    p.mountRail();
    p.dispose();
    pointer = null;
    expect(document.getElementById(LASER_RAIL_ENTRY_ID)).toBeNull();
    p.mountRail();
    aside.remove();
    p.mountRail();
    expect(document.getElementById(LASER_RAIL_ENTRY_ID)).toBeNull();
  });
});
