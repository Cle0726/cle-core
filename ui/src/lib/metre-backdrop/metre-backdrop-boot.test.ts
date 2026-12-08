// @vitest-environment jsdom
// K6 metre-backdrop boot: native replacement for laolao-metre-backdrop.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreBackdrop,
  startMetreBackdrop,
  type MetreBackdropBoot,
  type MetreBackdropTarget,
} from "./metre-backdrop-boot.ts";

const LEGACY_OWNER = "__pinkieMetreBackdrop";
const BOARD_DATA = "__pinkieMetreBoardData";
const target = window as unknown as MetreBackdropTarget;
let boot: MetreBackdropBoot | null = null;

function makeCtx(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  return {
    canvas,
    imageSmoothingEnabled: false,
    createImageData: (w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }),
    putImageData: () => undefined,
    setTransform: () => undefined,
    clearRect: () => undefined,
    drawImage: () => undefined,
  } as unknown as CanvasRenderingContext2D;
}
HTMLCanvasElement.prototype.getContext = function getContext(
  this: HTMLCanvasElement,
  kind: string,
): unknown {
  return kind === "2d" ? makeCtx(this) : null;
} as typeof HTMLCanvasElement.prototype.getContext;

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

function chatPage(): HTMLElement {
  const main = document.createElement("main");
  main.className = "content content--chat";
  main.getBoundingClientRect = () => rect(0, 400, 800, 400);
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  input.getBoundingClientRect = () => rect(200, 700, 400, 60);
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  main.append(thread, input);
  document.body.append(main);
  return main;
}
const setMetre = (on: boolean) => {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
};
const canvas = () => document.querySelector(".pk-metre-backdrop");

beforeEach(() => {
  document.body.innerHTML = "";
  setMetre(false);
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  delete target.Pinkie;
  delete target[LEGACY_OWNER];
  delete target[BOARD_DATA];
  document.body.innerHTML = "";
  setMetre(false);
  document.documentElement.removeAttribute("data-pk-metre-backdrop");
});

describe("metre-backdrop boot", () => {
  it("mounts the band in Metre and publishes Pinkie.metreBackdrop without window.__ globals", () => {
    const before = Object.keys(window).filter((name) => name.startsWith("__"));
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    expect(boot).not.toBeNull();
    expect(canvas()).not.toBeNull();
    expect(document.body.firstElementChild).toBe(canvas());
    expect(canvas()!.getAttribute("aria-hidden")).toBe("true");
    expect(document.documentElement.hasAttribute("data-pk-metre-backdrop")).toBe(true);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(typeof Object.getOwnPropertyDescriptor(pinkie, "metreBackdrop")?.get).toBe("function");
    const bridge = pinkie.metreBackdrop as Record<string, unknown>;
    expect(Object.keys(bridge).toSorted()).toEqual([
      "lamps",
      "mounted",
      "preview",
      "step",
      "sync",
      "tap",
    ]);
    expect(bridge.mounted).toBe(true);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(window).filter((name) => name.startsWith("__"))).toEqual(before);
  });

  it("stays off outside Metre", () => {
    chatPage();
    boot = startMetreBackdrop(target);
    expect(canvas()).toBeNull();
    expect(boot!.bridge.mounted).toBe(false);
  });

  it("lights the stand lamps from the board-data injection's sessions (read-only)", () => {
    const data = { data: { sessions: [{ status: "running" }, { status: "done" }, "error"] } };
    target[BOARD_DATA] = data;
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    expect(boot!.bridge.lamps).toEqual(["run", "done", "fail"]);
    boot!.bridge.preview(["wait"]);
    expect(boot!.bridge.lamps).toEqual(["wait"]);
    boot!.bridge.preview(null);
    expect(boot!.bridge.lamps).toEqual(["run", "done", "fail"]);
    expect(target[BOARD_DATA]).toBe(data);
  });

  it("follows root mode changes through the shared dom-watch observer", async () => {
    vi.useFakeTimers();
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    expect(canvas()).not.toBeNull();
    setMetre(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).toBeNull();
    expect(document.documentElement.hasAttribute("data-pk-metre-backdrop")).toBe(false);
    setMetre(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).not.toBeNull();
  });

  it("remounts when the chat page comes back, but ignores the chat stream", async () => {
    vi.useFakeTimers();
    const main = chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    main.remove();
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).toBeNull();
    const back = chatPage();
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).not.toBeNull();
    // Messages streaming into .chat-thread must not re-queue the band.
    const mounted = canvas();
    back.querySelector(".chat-thread")!.append(document.createElement("p"));
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).toBe(mounted);
  });

  it("announces a tap on the band as pinkie:metre-tap for the composer cat", () => {
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    const heard: Array<{ x: number; y: number }> = [];
    const onTap = (event: Event) => heard.push((event as CustomEvent).detail);
    window.addEventListener("pinkie:metre-tap", onTap);
    try {
      // jsdom lays nothing out: give the band the chat page's box, as metre-backdrop.test.ts does.
      (canvas() as HTMLCanvasElement).getBoundingClientRect = () => rect(0, 400, 800, 400);
      expect(boot!.bridge.tap(300, 760)).toBe(true);
      expect(heard).toEqual([{ x: 300, y: 760 }]);
    } finally {
      window.removeEventListener("pinkie:metre-tap", onTap);
    }
  });

  it("stays inert when the legacy injection owns __pinkieMetreBackdrop", () => {
    target[LEGACY_OWNER] = Object.freeze({ mounted: false });
    chatPage();
    setMetre(true);
    expect(startMetreBackdrop(target)).toBeNull();
    expect(canvas()).toBeNull();
    expect(target.Pinkie).toBeUndefined();
  });

  it("ignores a late Pinkie.metreBackdrop write instead of throwing", () => {
    boot = startMetreBackdrop(target);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(() => {
      pinkie.metreBackdrop = {};
    }).not.toThrow();
    expect(pinkie.metreBackdrop).toBe(boot!.bridge);
  });

  it("decides at DOMContentLoaded, after deferred legacy scripts have run", () => {
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    try {
      chatPage();
      setMetre(true);
      installMetreBackdrop(target);
      expect(canvas()).toBeNull();
      target[LEGACY_OWNER] = Object.freeze({ mounted: true });
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(canvas()).toBeNull();
      expect(target.Pinkie).toBeUndefined();
    } finally {
      delete (document as unknown as Record<string, unknown>).readyState;
    }
  });

  it("removes the band and the bridge on dispose", () => {
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    boot!.dispose();
    boot = null;
    expect(canvas()).toBeNull();
    expect(Object.hasOwn(target.Pinkie as object, "metreBackdrop")).toBe(false);
  });
});
