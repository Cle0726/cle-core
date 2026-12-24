import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createProcessCardController,
  type ProcessCardController,
} from "../process-card-controller.ts";
import "./process-status-pill.ts";
import type { ProcessStatusPill, ProcessStatusPillView } from "./process-status-pill.ts";

const mounted: HTMLElement[] = [];
const controllers: ProcessCardController[] = [];

afterEach(() => {
  for (const host of mounted.splice(0)) {
    host.remove();
  }
  for (const controller of controllers.splice(0)) {
    controller.dispose();
  }
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// LitElement only performs its first update once `connectedCallback` fires,
// which jsdom only calls once the element is attached to `document`. A
// detached host (never appended) would leave `updateComplete` unresolved
// forever, so every mount here is appended to `document.body` and cleaned
// up in `afterEach`.
async function mount(template: unknown): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(host);
  render(template, host);
  const el = host.querySelector<ProcessStatusPill>("laolao-process-status");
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

describe("native completion sticker confetti", () => {
  it("emits a single burst after 140ms using live tuning, then cancels the owned effect on detach", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { context, frames } = mockConfettiCanvas();
    const num = vi.fn((_key: string, fallback: number) => fallback);
    const pixelRatio = vi.fn(() => 2);
    vi.stubGlobal("PinkieTuning", { num, pixelRatio });
    const { controller, key, view } = completeRun();
    const host = await mount(
      html`<laolao-process-status data-pinkie-status=${key} .view=${view}></laolao-process-status>`,
    );
    expect(document.querySelector(".pinkie-confetti")).toBeNull();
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
    const pill = host.querySelector<ProcessStatusPill>("laolao-process-status")!;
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
      html`<laolao-process-status
        data-pinkie-status=${reason === "historical-card" ? "old" : key}
        .view=${view}
      ></laolao-process-status>`,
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
