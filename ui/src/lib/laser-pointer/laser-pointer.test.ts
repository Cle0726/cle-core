/* @vitest-environment jsdom */

// K6 laser-pointer (first half): overlay lifecycle, global listeners bound only
// while active, pen / highlighter strokes with undo / redo, keys, Shift+wheel,
// the left toolbar and the sidebar footer launcher.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LASER_SETTINGS_KEY } from "../laser-settings.ts";
import {
  LASER_CANVAS_ID,
  LASER_ENTRY_ID,
  LASER_ON_CLASS,
  LASER_TOOLBAR_ID,
  createLaserPointer,
  type LaserPointer,
} from "./laser-pointer.ts";

const GLOBAL_TYPES = ["resize", "pointermove", "pointerdown", "pointerup", "keydown", "wheel"];

let pointer: LaserPointer | null = null;
let frames: FrameRequestCallback[] = [];
let clock = 0;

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
      return vi.fn();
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
    ).toEqual(["激光笔（1）", "画笔（2）", "荧光笔（3）"]);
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
    expect(rootAdd.mock.calls.map((c) => c[0])).toEqual(["pointerleave"]);
    p.off();
    for (const [type, listener] of add.mock.calls) {
      expect(remove).toHaveBeenCalledWith(type, listener);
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
    p.setTool("spot");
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
  it("switches tools with 1-3, undoes with Cmd/Ctrl+Z, clears with C, leaves on Escape", () => {
    const p = make();
    p.on();
    pressKey({ key: "2" });
    expect(p.tool()).toBe("pen");
    pressKey({ key: "4" });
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
    vi.useFakeTimers();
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
    btn.click();
    expect(p.active()).toBe(false);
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
