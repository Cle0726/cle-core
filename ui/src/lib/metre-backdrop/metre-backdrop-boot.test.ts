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
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    return kind === "2d" ? makeCtx(this) : null;
  } as typeof HTMLCanvasElement.prototype.getContext);
  document.body.innerHTML = "";
  setMetre(false);
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete target.Pinkie;
  delete target[LEGACY_OWNER];
  delete target[BOARD_DATA];
  document.body.innerHTML = "";
  setMetre(false);
  document.documentElement.removeAttribute("data-pk-metre-backdrop");
});

describe("metre-backdrop boot", () => {
  it("mounts and publishes both exact established ownership aliases without new uncontracted globals", () => {
    const before = new Set(Object.keys(window).filter((name) => name.startsWith("__")));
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
      "breathing",
      "lamps",
      "mounted",
      "preview",
      "running",
      "step",
      "sync",
      "tap",
    ]);
    expect(bridge.mounted).toBe(true);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(target[LEGACY_OWNER]).toBe(bridge);
    expect(
      Object.keys(window).filter((name) => name.startsWith("__") && !before.has(name)),
    ).toEqual([LEGACY_OWNER]);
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

  it.each(["loading", "interactive"] as const)(
    "decides at DOMContentLoaded from %s, after deferred legacy scripts have run",
    (readyState) => {
      Object.defineProperty(document, "readyState", { value: readyState, configurable: true });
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
    },
  );

  it("removes the band and the bridge on dispose", () => {
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    boot!.dispose();
    boot = null;
    expect(canvas()).toBeNull();
    expect(Object.hasOwn(target.Pinkie as object, "metreBackdrop")).toBe(false);
    expect(Object.hasOwn(target, LEGACY_OWNER)).toBe(false);
  });

  it("aliases live timer-state getters and respects reduced motion without changing modes", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    expect(boot?.bridge.running).toBe(false);
    expect(boot?.bridge.breathing).toBe(true);
    boot?.bridge.preview(["run"]);
    boot?.bridge.sync();
    expect(boot?.bridge.running).toBe(true);
    expect(boot?.bridge.breathing).toBe(false);
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    try {
      boot?.bridge.sync();
      expect(boot?.bridge.running).toBe(false);
      expect(boot?.bridge.breathing).toBe(false);
    } finally {
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    }
  });

  it("watches class-only native route transitions and restores the same chat main", async () => {
    vi.useFakeTimers();
    const main = chatPage();
    setMetre(true);
    boot = startMetreBackdrop(target);
    expect(canvas()).not.toBeNull();
    main.className = "content content--settings";
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).toBeNull();
    main.className = "content content--chat";
    await vi.advanceTimersByTimeAsync(200);
    expect(canvas()).not.toBeNull();
  });

  it("complete-document boot publishes existing guard before a late legacy script could claim it", () => {
    // Complete is safe for immediate native install. A dynamically loaded
    // legacy script sees the same established truthy guard and returns.
    Object.defineProperty(document, "readyState", { value: "complete", configurable: true });
    try {
      boot = installMetreBackdrop(target);
      expect(boot).not.toBeNull();
      expect(target[LEGACY_OWNER]).toBe(boot?.bridge);
      let lateCreates = 0;
      if (!target[LEGACY_OWNER]) {
        lateCreates++;
      }
      expect(lateCreates).toBe(0);
    } finally {
      delete (document as unknown as Record<string, unknown>).readyState;
    }
  });
});
