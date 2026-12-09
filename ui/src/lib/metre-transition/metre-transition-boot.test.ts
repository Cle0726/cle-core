/* @vitest-environment jsdom */

// K6 metre-transition boot: window.PinkieMetreTransition publishing and the
// play / leave contract laolao-mode-switcher relies on, through the bridge.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreTransition } from "./metre-transition-boot.ts";
import { OPEN } from "./metre-transition.ts";

const KEY = "PinkieMetreTransition";

/** A 2D context that accepts every call and assignment (jsdom has no canvas). */
function fakeContext(): CanvasRenderingContext2D {
  const noop = () => undefined;
  return new Proxy({} as Record<string, unknown>, {
    get: (store, prop) => {
      if (prop in store) {
        return store[prop as string];
      }
      if (prop === "createLinearGradient") {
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

function withCanvas() {
  return vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(fakeContext() as never);
}

/** The pinkie:metre-sweep listener a test added, removed in afterEach even if the test fails. */
let onSweep: ((event: Event) => void) | null = null;

afterEach(() => {
  if (onSweep) {
    window.removeEventListener("pinkie:metre-sweep", onSweep);
    onSweep = null;
  }
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>)[KEY];
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
});

describe("installMetreTransition", () => {
  it("publishes a frozen, read-only window.PinkieMetreTransition with play and leave", () => {
    const api = installMetreTransition();
    const target = window as unknown as Record<string, unknown>;
    expect(target[KEY]).toBe(api);
    expect(Object.keys(api ?? {}).toSorted()).toEqual(["leave", "play"]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(window, KEY)?.writable).toBe(false);
    // Nothing is mounted until the switcher asks for a cover.
    expect(document.querySelector(".pk-metre-transition")).toBeNull();
  });

  it("is inert when a legacy PinkieMetreTransition already exists or there is no document", () => {
    const legacy = { play: () => null, leave: () => null };
    const target: Record<string, unknown> = { document, [KEY]: legacy };
    expect(installMetreTransition(target as never)).toBeNull();
    expect(target[KEY]).toBe(legacy);
    expect(installMetreTransition({})).toBeNull();
  });

  it("play() covers the page, then finish() fires pinkie:metre-sweep and removes the cover", async () => {
    withCanvas();
    const api = installMetreTransition();
    const sweeps: number[] = [];
    onSweep = (event) => {
      sweeps.push((event as CustomEvent<{ ms: number }>).detail.ms);
    };
    window.addEventListener("pinkie:metre-sweep", onSweep);
    const run = api?.play();
    expect(run).not.toBeNull();
    const overlay = document.querySelector(".pk-metre-transition");
    expect(overlay).toBe(run?.overlay);
    expect(overlay?.getAttribute("role")).toBe("status");
    expect(overlay?.getAttribute("aria-label")).toBe("正在切换到 Metre");
    expect(overlay?.querySelector("canvas")).not.toBeNull();
    await run?.covered;
    expect(document.body.contains(overlay)).toBe(true);
    await run?.finish();
    expect(sweeps).toEqual([OPEN]);
    expect(document.querySelector(".pk-metre-transition")).toBeNull();
  }, 10_000);

  it("leave() returns the hand-off for the next mode and release() removes the cover", async () => {
    withCanvas();
    const api = installMetreTransition();
    const run = api?.leave("pinkie");
    expect(run?.overlay.getAttribute("aria-label")).toBe("正在离开 Metre");
    expect(run?.handoff.intro).toBe(100);
    // Release the second cover right away: left running it would reach GONE and
    // arm leave()'s 15s safety timer, which outlives this file under isolate: false.
    const other = api?.leave("unrestricted");
    expect(other?.handoff.intro).toBe(0);
    other?.release();
    expect(document.body.contains(other?.overlay ?? null)).toBe(false);
    await run?.handoff.hold;
    run?.release();
    expect(document.body.contains(run?.overlay ?? null)).toBe(false);
  }, 10_000);

  it("declines under reduced motion so the switcher swaps in place", () => {
    withCanvas();
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    const api = installMetreTransition();
    expect(api?.play()).toBeNull();
    expect(api?.leave()).toBeNull();
    expect(document.querySelector(".pk-metre-transition")).toBeNull();
  });
});
