import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProcessCardController,
  type ProcessCardController,
} from "../process-card-controller.ts";
import { ProcessStatusPill, type ProcessStatusPillView } from "./process-status-pill.ts";

const mounted: HTMLElement[] = [];
const controllers: ProcessCardController[] = [];
let originalReducedMotion: string | null = null;

beforeEach(() => {
  originalReducedMotion = document.documentElement.getAttribute("data-pinkie-reduce-motion");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
});

afterEach(() => {
  for (const host of mounted.splice(0)) {
    host.remove();
  }
  for (const controller of controllers.splice(0)) {
    controller.dispose();
  }
  if (originalReducedMotion === null) {
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  } else {
    document.documentElement.setAttribute("data-pinkie-reduce-motion", originalReducedMotion);
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// LitElement only performs its first update once `connectedCallback` fires,
// which jsdom only calls once the element is attached to `document`. A
// detached host (never appended) would leave `updateComplete` unresolved
// forever, so every mount here is appended to `document.body` and cleaned
// up in `afterEach`.
async function mount(template: unknown, tag = "laolao-process-status"): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(host);
  render(template, host);
  const el = host.querySelector<ProcessStatusPill>(tag);
  await el?.updateComplete;
  return host;
}

describe("laolao-process-status", () => {
  it("renders nothing when view is null", async () => {
    const host = await mount(html`<laolao-process-status .view=${null}></laolao-process-status>`);
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
  });

  it("renders nothing when state is empty", async () => {
    const view: ProcessStatusPillView = { state: "", phrase: "", time: "" };
    const host = await mount(html`<laolao-process-status .view=${view}></laolao-process-status>`);
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
  });

  it("renders the sticker, phrase and elapsed time for a live state", async () => {
    const view: ProcessStatusPillView = {
      state: "working",
      phrase: "碧琪在抛气球干活…",
      time: "3s",
    };
    const host = await mount(html`<laolao-process-status .view=${view}></laolao-process-status>`);
    const pill = host.querySelector(".pinkie-status-pill");
    expect(pill?.getAttribute("data-state")).toBe("working");
    expect(pill?.querySelector(".pinkie-status__face img")?.getAttribute("src")).toBe(
      "/laolao-pinkie-status-working.png",
    );
    expect(pill?.querySelector(".pinkie-status__phrase")?.textContent).toBe("碧琪在抛气球干活…");
    expect(pill?.querySelector(".pinkie-status__time")?.textContent).toBe("3s");
  });

  it("shimmers the phrase while busy, not once done or stopped", async () => {
    const busy: ProcessStatusPillView = { state: "thinking", phrase: "...", time: "" };
    const busyHost = await mount(
      html`<laolao-process-status .view=${busy}></laolao-process-status>`,
    );
    expect(busyHost.querySelector(".pinkie-status__phrase")?.classList.contains("is-shimmer")).toBe(
      true,
    );

    const done: ProcessStatusPillView = { state: "done", phrase: "完成啦！", time: "" };
    const doneHost = await mount(
      html`<laolao-process-status .view=${done}></laolao-process-status>`,
    );
    expect(doneHost.querySelector(".pinkie-status__phrase")?.classList.contains("is-shimmer")).toBe(
      false,
    );

    const oops: ProcessStatusPillView = { state: "oops", phrase: "oops", time: "" };
    const oopsHost = await mount(
      html`<laolao-process-status .view=${oops}></laolao-process-status>`,
    );
    expect(oopsHost.querySelector(".pinkie-status__phrase")?.classList.contains("is-shimmer")).toBe(
      false,
    );
  });
});

describe("legacy status sticker and pill transitions", () => {
  function view(state: ProcessStatusPillView["state"]): ProcessStatusPillView {
    return { state, phrase: state, time: "3s" };
  }

  async function fixture() {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    const host = await mount(html`<laolao-process-status
      data-pinkie-status="run-a"
      .view=${view("thinking")}
    ></laolao-process-status>`);
    const el = host.querySelector<ProcessStatusPill>("laolao-process-status")!;
    const update = async (state: ProcessStatusPillView["state"]) => {
      el.view = view(state);
      await el.updateComplete;
    };
    const frames = async () => {
      vi.advanceTimersToNextFrame();
      await el.updateComplete;
    };
    return { host, el, update, frames };
  }

  it("retains the exact outgoing sticker for 380ms and enters the fresh sticker on the next frame", async () => {
    const { host, el, update, frames } = await fixture();
    const thinking = host.querySelector<HTMLImageElement>("img.is-current")!;
    expect(thinking.classList.contains("is-in")).toBe(true);
    await frames();
    expect(thinking.classList.contains("is-in")).toBe(false);

    await update("working");
    const working = host.querySelector<HTMLImageElement>("img.is-current")!;
    expect(working).not.toBe(thinking);
    expect(working.classList.contains("is-in")).toBe(true);
    expect(host.querySelector("img.is-out")).toBe(thinking);
    expect(thinking.getAttribute("src")).toBe("/laolao-pinkie-status-thinking.png");
    expect(working.getAttribute("src")).toBe("/laolao-pinkie-status-working.png");
    vi.advanceTimersByTime(379);
    await el.updateComplete;
    expect(thinking.isConnected).toBe(true);
    expect(working.classList.contains("is-in")).toBe(false);
    vi.advanceTimersByTime(1);
    await el.updateComplete;
    expect(thinking.isConnected).toBe(false);
    expect(host.querySelectorAll("img")).toHaveLength(1);

    // Elapsed time alone does not animate or replace the current sticker.
    el.view = { ...view("working"), time: "4s" };
    await el.updateComplete;
    expect(host.querySelector("img.is-current")).toBe(working);
    expect(host.querySelector("img.is-out")).toBeNull();
  });

  it("keeps the fading pill and its content for exactly 450ms, then removes it", async () => {
    const { host, el } = await fixture();
    const pill = host.querySelector(".pinkie-status-pill")!;
    const preserve = vi.fn((_pane: unknown, remove: () => Promise<boolean>) => remove());
    vi.stubGlobal("__pinkieChatViewport", { preserve });
    el.view = null;
    await el.updateComplete;
    expect(host.querySelector(".pinkie-status-pill.is-gone")).toBe(pill);
    expect(pill.querySelector(".pinkie-status__phrase")?.textContent).toBe("thinking");
    expect(pill.querySelector(".pinkie-status__time")?.textContent).toBe("3s");
    vi.advanceTimersByTime(449);
    await el.updateComplete;
    expect(pill.isConnected).toBe(true);
    expect(preserve).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await el.updateComplete;
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
    expect(preserve).toHaveBeenCalledTimes(1);
    expect(preserve).toHaveBeenCalledWith(null, expect.any(Function));
  });

  it("handles rapid repeated states and cancels stale exits on reappearance or card reuse", async () => {
    const { host, el, update } = await fixture();
    await update("working");
    vi.advanceTimersByTime(100);
    await update("thinking");
    expect(host.querySelectorAll("img.is-out")).toHaveLength(2);
    expect(host.querySelectorAll("img.is-current")).toHaveLength(1);
    const current = host.querySelector("img.is-current");
    vi.advanceTimersByTime(280);
    await el.updateComplete;
    expect(host.querySelectorAll("img.is-out")).toHaveLength(1);
    vi.advanceTimersByTime(100);
    await el.updateComplete;
    expect(host.querySelectorAll("img.is-out")).toHaveLength(0);
    expect(host.querySelector("img.is-current")).toBe(current);

    await update("");
    const fading = host.querySelector(".pinkie-status-pill.is-gone");
    expect(fading).not.toBeNull();
    vi.advanceTimersByTime(200);
    await update("writing");
    expect(host.querySelector(".pinkie-status-pill.is-gone")).toBeNull();
    expect(host.querySelector(".pinkie-status-pill")).not.toBe(fading);
    expect(host.querySelector("img.is-current")?.getAttribute("src")).toBe(
      "/laolao-pinkie-status-writing.png",
    );
    vi.advanceTimersByTime(250);
    await el.updateComplete;
    expect(host.querySelector(".pinkie-status-pill")).not.toBeNull();

    await update("");
    el.dataset.pinkieStatus = "run-b";
    await update("");
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
    await update("asking");
    vi.advanceTimersByTime(500);
    await el.updateComplete;
    expect(host.querySelector("img.is-current")?.getAttribute("src")).toBe(
      "/laolao-pinkie-status-asking.png",
    );
  });

  it("fences a deferred viewport remove callback after a fresh status has arrived", async () => {
    const { host, el, update } = await fixture();
    let deferred: (() => Promise<boolean>) | undefined;
    vi.stubGlobal("__pinkieChatViewport", {
      preserve: (_pane: unknown, remove: () => Promise<boolean>) => {
        deferred = remove;
      },
    });
    await update("");
    vi.advanceTimersByTime(450);
    expect(deferred).toBeTypeOf("function");
    await update("asking");
    const current = host.querySelector("img.is-current");
    await deferred?.();
    await el.updateComplete;
    expect(host.querySelector(".pinkie-status-pill")?.getAttribute("data-state")).toBe("asking");
    expect(host.querySelector("img.is-current")).toBe(current);
  });

  it("cleans up both transition timers and the incoming frame when disconnected", async () => {
    const { host, el, update } = await fixture();
    await update("working");
    el.view = null;
    await el.updateComplete;
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    host.remove();
    expect(vi.getTimerCount()).toBe(0);
  });
});

function completeRun(options: { active?: boolean; reduced?: boolean; legacy?: boolean } = {}) {
  const session = "agent:main:confetti";
  const key = `pinkie:process:${session}:run:completion`;
  const controller = createProcessCardController({
    getSessionKey: () => session,
    resolveCardKey: () => key,
    isActive: () => options.active !== false,
    reducedMotion: () => options.reduced === true,
    isLegacyProcessCardActive: () => options.legacy === true,
    storage: null,
  });
  controller.start();
  controllers.push(controller);
  for (const phase of ["start", "end"]) {
    controller.handleGatewayEvent(
      "agent",
      {
        sessionKey: session,
        runId: "completion",
        stream: "lifecycle",
        data: { phase },
      },
      { forceNative: true },
    );
  }
  const snapshot = controller.getSnapshot(key);
  expect(snapshot.statusState).toBe("done");
  return {
    controller,
    key,
    view: { state: snapshot.statusState, phrase: snapshot.statusPhrase, time: snapshot.statusTime },
  };
}

function mockConfettiCanvas() {
  const context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
  return { context, frames };
}

// The non-isolated Vitest worker can retain the production custom element
// after a preceding test has reset the module cache. Use an unmodified
// subclass of the class imported alongside our controller so the rendered
// pill and synthetic run share the same module-local ownership registry.
const CONFETTI_FIXTURE_TAG = "test-process-status-pill";
if (!customElements.get(CONFETTI_FIXTURE_TAG)) {
  customElements.define(CONFETTI_FIXTURE_TAG, class extends ProcessStatusPill {});
}

describe("native completion sticker confetti", () => {
  beforeEach(() => {
    // The scenario starts with its own native owner and motion enabled. Leave
    // the explicit legacy, controller-reduced and app-preference tests to
    // exercise those cases rather than inheriting another file's setting.
    vi.stubGlobal("__pinkieMotion", { reduce: false });
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false })),
    );
    vi.stubGlobal("__laolaoProcessCard", undefined);
    vi.stubGlobal("__pinkieProcessKeep", undefined);
  });
  it("emits a single burst after 140ms using live tuning, then cancels the owned effect on detach", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { context, frames } = mockConfettiCanvas();
    const num = vi.fn((_key: string, fallback: number) => fallback);
    const pixelRatio = vi.fn(() => 2);
    vi.stubGlobal("PinkieTuning", { num, pixelRatio });
    const { controller, key, view } = completeRun();
    const host = await mount(
      html`<test-process-status-pill
        data-pinkie-status=${key}
        .view=${view}
      ></test-process-status-pill>`,
      CONFETTI_FIXTURE_TAG,
    );
    expect(document.querySelector(".pinkie-confetti")).toBeNull();
    // The incoming sticker owns the first animation frame; the 140ms
    // confetti delay and particle count are still asserted independently.
    const sticker = host.querySelector("img.is-in")!;
    expect(sticker).not.toBeNull();
    frames.shift()?.(0);
    await host.querySelector<ProcessStatusPill>(CONFETTI_FIXTURE_TAG)?.updateComplete;
    expect(sticker.classList.contains("is-in")).toBe(false);
    num.mockReturnValue(0.5);
    vi.advanceTimersByTime(139);
    expect(document.querySelector(".pinkie-confetti")).toBeNull();
    vi.advanceTimersByTime(1);
    const canvas = document.querySelector<HTMLCanvasElement>(".pinkie-confetti");
    expect(canvas).not.toBeNull();
    expect(canvas?.width).toBe(window.innerWidth * 2);
    expect(pixelRatio).toHaveBeenCalledWith(Infinity);
    expect(num).toHaveBeenCalledWith("effects.particles", 1);
    frames.shift()?.(0);
    expect(context.fillRect).toHaveBeenCalledTimes(11);
    // Late final refreshes doneAt, but the same run cannot celebrate twice.
    controller.handleGatewayEvent("chat", { sessionKey: "agent:main:confetti", state: "final" });
    const pill = host.querySelector<ProcessStatusPill>(CONFETTI_FIXTURE_TAG)!;
    pill.view = { ...view };
    await pill.updateComplete;
    vi.advanceTimersByTime(140);
    expect(document.querySelectorAll(".pinkie-confetti")).toHaveLength(1);
    expect(num.mock.calls.filter(([tuningKey]) => tuningKey === "effects.particles")).toHaveLength(
      1,
    );
    host.remove();
    expect(document.querySelector(".pinkie-confetti")).toBeNull();
  });

  it.each([
    "owner-switch",
    "detach",
    "legacy",
    "inactive",
    "reduced",
    "app-preference",
    "historical-card",
  ])("suppresses pending celebration for %s", async (reason) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mockConfettiCanvas();
    const { controller, key, view } = completeRun({
      active: reason !== "inactive",
      reduced: reason === "reduced",
      legacy: reason === "legacy",
    });
    const host = await mount(
      html`<test-process-status-pill
        data-pinkie-status=${reason === "historical-card" ? "old" : key}
        .view=${view}
      ></test-process-status-pill>`,
      CONFETTI_FIXTURE_TAG,
    );
    if (reason === "owner-switch") {
      controller.handleSessionSelected("agent:main:other");
    }
    if (reason === "detach") {
      host.remove();
    }
    if (reason === "app-preference") {
      document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    }
    vi.advanceTimersByTime(140);
    expect(document.querySelector(".pinkie-confetti")).toBeNull();
  });
});
