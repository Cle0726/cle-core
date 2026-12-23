/* @vitest-environment jsdom */

// K6 metre-stagefx boot: window.PinkieMetreStage publishing and the four-moment
// contract laolao-metre-home.js / laolao-metre-backdrop.js call, through the bridge.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreStageFx } from "./metre-stagefx-boot.ts";

const KEY = "PinkieMetreStage";
const root = document.documentElement;

/** A 2D context that accepts every call and assignment (jsdom has no canvas). */
function fakeContext(): CanvasRenderingContext2D {
  const noop = () => undefined;
  return new Proxy({} as Record<string, unknown>, {
    get: (store, prop) => {
      if (prop in store) {
        return store[prop as string];
      }
      if (prop === "createLinearGradient" || prop === "createRadialGradient") {
        return () => ({ addColorStop: noop });
      }
      return noop;
    },
    set: (store, prop, value) => {
      store[prop as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

/** Gives canvases a working context, visible document, Web Animations stub, and frame clock. */
function withCanvas() {
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  if (typeof HTMLElement.prototype.animate !== "function") {
    HTMLElement.prototype.animate = vi.fn(() => ({}) as Animation);
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => fakeContext() as never,
  );
  vi.stubGlobal(
    "requestAnimationFrame",
    (callback: () => void) => setTimeout(callback, 16) as unknown as number,
  );
}

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>)[KEY];
  document.body.innerHTML = "";
  root.removeAttribute("data-laolao-mode");
  root.removeAttribute("data-pinkie-reduce-motion");
});

describe("installMetreStageFx", () => {
  it("publishes a frozen, read-only window.PinkieMetreStage with the stage API including finishLine", () => {
    const stage = installMetreStageFx();
    expect((window as unknown as Record<string, unknown>)[KEY]).toBe(stage);
    expect(Object.keys(stage ?? {}).toSorted()).toEqual([
      "finishLine",
      "lights",
      "lowStaff",
      "melody",
      "turn",
    ]);
    expect(Object.isFrozen(stage)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(window, KEY)?.writable).toBe(false);
    // Nothing is mounted until a caller asks for a moment.
    expect(document.body.children).toHaveLength(0);
  });

  it("is inert when a legacy PinkieMetreStage already exists or there is no document", () => {
    const legacy = { turn: async () => {}, lights: async () => {}, melody() {}, lowStaff() {} };
    const target: Record<string, unknown> = { document, [KEY]: legacy };
    expect(installMetreStageFx(target as never)).toBeNull();
    expect(target[KEY]).toBe(legacy);
    expect(installMetreStageFx({})).toBeNull();
  });

  it("lowStaff adds one aria-hidden staff after the canvas, follows its box, and removes it", () => {
    const stage = installMetreStageFx();
    const band = document.createElement("div");
    const canvas = document.createElement("canvas");
    canvas.style.left = "12px";
    canvas.style.width = "640px";
    band.append(canvas);
    document.body.append(band);

    stage?.lowStaff(canvas, true);
    stage?.lowStaff(canvas, true);
    const staves = band.querySelectorAll(":scope > .pk-metre-lowstaff");
    expect(staves).toHaveLength(1);
    const staff = staves[0] as HTMLElement;
    expect(canvas.nextElementSibling).toBe(staff);
    expect(staff.getAttribute("aria-hidden")).toBe("true");
    expect(staff.style.left).toBe("12px");
    expect(staff.style.width).toBe("640px");

    stage?.lowStaff(canvas, false);
    expect(band.querySelector(".pk-metre-lowstaff")).toBeNull();
  });

  it("lowStaff stays on under reduced motion (it is static)", () => {
    root.setAttribute("data-pinkie-reduce-motion", "");
    const stage = installMetreStageFx();
    const band = document.createElement("div");
    const canvas = document.createElement("canvas");
    band.append(canvas);
    document.body.append(band);
    stage?.lowStaff(canvas, true);
    expect(band.querySelector(".pk-metre-lowstaff")).not.toBeNull();
  });

  it("turn lays a page over the given rect in Metre, then removes it when the page has turned", async () => {
    withCanvas();
    root.setAttribute("data-laolao-mode", "metre");
    const stage = installMetreStageFx();
    const done = stage?.turn({ left: 10, top: 20, width: 800, height: 600 });
    const page = document.querySelector<HTMLElement>("canvas.pk-metre-turn");
    expect(page).not.toBeNull();
    expect(page?.getAttribute("aria-hidden")).toBe("true");
    expect(page?.style.left).toBe("10px");
    expect(page?.style.width).toBe("800px");
    await done;
    expect(document.querySelector(".pk-metre-turn")).toBeNull();
  }, 10_000);

  it("turn does nothing outside Metre, under data-pinkie-reduce-motion, or while the Metre cover is up", async () => {
    withCanvas();
    const stage = installMetreStageFx();
    const rect = { left: 0, top: 0, width: 800, height: 600 };
    // The page is mounted before turn's first await, so check right after the call.
    const attempt = async () => {
      const done = stage?.turn(rect);
      const mounted = document.querySelector(".pk-metre-turn") !== null;
      await done;
      return mounted;
    };

    expect(await attempt()).toBe(false);

    root.setAttribute("data-laolao-mode", "metre");
    root.setAttribute("data-pinkie-reduce-motion", "");
    expect(await attempt()).toBe(false);

    root.removeAttribute("data-pinkie-reduce-motion");
    const cover = document.createElement("section");
    cover.className = "pk-metre-transition";
    document.body.append(cover);
    expect(await attempt()).toBe(false);
  }, 10_000);

  it("lights and melody do nothing under data-pinkie-reduce-motion", async () => {
    withCanvas();
    root.setAttribute("data-laolao-mode", "metre");
    root.setAttribute("data-pinkie-reduce-motion", "");
    const stage = installMetreStageFx();
    const backdrop = document.createElement("canvas");
    backdrop.className = "pk-metre-backdrop";
    backdrop.width = 320;
    backdrop.height = 200;
    document.body.append(backdrop);
    const line = document.createElement("p");
    for (const ch of "把事交给我") {
      const span = document.createElement("span");
      span.className = "pk-metre-ch";
      span.textContent = ch;
      line.append(span);
    }
    document.body.append(line);

    // Both mount their layer synchronously, so check right after each call.
    const lit = stage?.lights();
    expect(document.querySelector(".pk-metre-lights")).toBeNull();
    await lit?.catch(() => {});
    stage?.melody(line);
    expect(document.querySelector(".pk-metre-fly")).toBeNull();
  });

  it("melody overlays a moving copy of the line in Metre (positive control)", () => {
    withCanvas();
    root.setAttribute("data-laolao-mode", "metre");
    const stage = installMetreStageFx();
    const line = document.createElement("p");
    for (const ch of "把事交给我") {
      const span = document.createElement("span");
      span.className = "pk-metre-ch";
      span.textContent = ch;
      line.append(span);
    }
    document.body.append(line);
    stage?.melody(line);
    const layer = document.querySelector(".pk-metre-fly");
    expect(layer).not.toBeNull();
    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    expect(line.textContent).toBe("把事交给我");
    expect(line.style.visibility).toBe("hidden");

    stage?.finishLine();
    expect(document.querySelector(".pk-metre-fly")).toBeNull();
    expect(line.style.visibility).toBe("");
  });
});
