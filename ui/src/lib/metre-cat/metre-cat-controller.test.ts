/* @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreCat } from "./metre-cat-boot.ts";
import { createMetreCat, type MetreCatController } from "./metre-cat-controller.ts";

const LEGACY_KEY = "__pinkieMetreCat";

let ctl: MetreCatController | null = null;
let clock = 1_000_000;

function fakeContext(): CanvasRenderingContext2D {
  return {
    fillStyle: "",
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

function mountComposer(): HTMLElement {
  const host = document.createElement("div");
  host.className = "agent-chat__composer-combobox";
  document.body.append(host);
  return host;
}

function make(): MetreCatController {
  ctl = createMetreCat({
    doc: document,
    win: window,
    now: () => clock,
    random: () => 0.5,
    setTimeout: (handler, timeout) => window.setTimeout(handler, timeout),
    clearTimeout: (id) => window.clearTimeout(id),
  });
  return ctl;
}

function runView(detail: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent("pinkie:run-view", { detail }));
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  document.body.innerHTML = "";
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => fakeContext());
});

afterEach(() => {
  ctl?.dispose();
  ctl = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("createMetreCat", () => {
  it("perches a canvas on the composer in Metre mode", () => {
    const host = mountComposer();
    make().start();
    vi.advanceTimersByTime(10);
    const perch = host.querySelector(".pk-metre-perch");
    expect(perch).not.toBeNull();
    expect(perch?.getAttribute("aria-hidden")).toBe("true");
    const cat = perch?.querySelector<HTMLCanvasElement>("canvas.pk-metre-cat");
    expect(cat).not.toBeNull();
    expect(cat?.width).toBe(32);
    expect(cat?.height).toBe(32);
    expect(cat?.dataset.state).toBe("idle");
  });

  it("does not mount outside Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    const host = mountComposer();
    make().start();
    vi.advanceTimersByTime(10);
    expect(host.querySelector(".pk-metre-perch")).toBeNull();
  });

  it("follows pinkie:run-view into the matching state", () => {
    const host = mountComposer();
    const cat = make();
    cat.start();
    vi.advanceTimersByTime(10);
    runView({
      kind: "steps",
      live: { active: true, state: "working", toolName: "web_search" },
    });
    vi.advanceTimersByTime(10);
    expect(cat.state()).toBe("search");
    expect(host.querySelector<HTMLElement>(".pk-metre-cat")?.dataset.state).toBe("search");
    runView({ kind: "done", live: { active: false } });
    vi.advanceTimersByTime(10);
    expect(cat.state()).toBe("done");
  });

  it("ignores run-view events outside Metre mode", () => {
    mountComposer();
    const cat = make();
    cat.start();
    vi.advanceTimersByTime(10);
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    runView({ kind: "steps", live: { active: true, state: "working", toolName: "bash" } });
    vi.advanceTimersByTime(10);
    expect(cat.state()).toBe("idle");
  });

  it("re-parents the perch when the composer is re-rendered", () => {
    const first = mountComposer();
    make().start();
    vi.advanceTimersByTime(10);
    expect(first.querySelector(".pk-metre-perch")).not.toBeNull();
    first.remove();
    const second = mountComposer();
    runView({ kind: "idle", live: { active: false } });
    vi.advanceTimersByTime(300);
    expect(second.querySelector(".pk-metre-perch")).not.toBeNull();
  });

  it("draws only the first frame and schedules no loop under reduced motion", () => {
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    mountComposer();
    const cat = make();
    cat.start();
    vi.advanceTimersByTime(10);
    runView({ kind: "steps", live: { active: true, state: "working", toolName: "bash" } });
    vi.advanceTimersByTime(10);
    expect(vi.getTimerCount()).toBe(0);
    expect(cat.state()).toBe("exec");
  });

  it("sleeps after 10 minutes idle", () => {
    mountComposer();
    const cat = make();
    cat.start();
    vi.advanceTimersByTime(10);
    clock += 10 * 60_000 + 1;
    window.dispatchEvent(new Event("pinkie:night"));
    vi.advanceTimersByTime(10);
    expect(cat.state()).toBe("sleep");
  });

  it("repaints when the night attribute flips", () => {
    mountComposer();
    const cat = make();
    cat.start();
    vi.advanceTimersByTime(10);
    const draws = vi.mocked(HTMLCanvasElement.prototype.getContext).mock.calls.length;
    document.documentElement.setAttribute("data-pinkie-night", "");
    window.dispatchEvent(new Event("pinkie:night"));
    vi.advanceTimersByTime(10);
    expect(vi.mocked(HTMLCanvasElement.prototype.getContext).mock.calls.length).toBeGreaterThan(
      draws,
    );
  });

  it("stops and removes the perch on dispose", () => {
    const host = mountComposer();
    const cat = make();
    cat.start();
    vi.advanceTimersByTime(10);
    cat.dispose();
    expect(host.querySelector(".pk-metre-perch")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    runView({ kind: "steps", live: { active: true, state: "working", toolName: "bash" } });
    vi.advanceTimersByTime(300);
    expect(host.querySelector(".pk-metre-perch")).toBeNull();
  });

  it("adds no window.__ globals", () => {
    const before = Object.keys(window).filter((key) => key.startsWith("__"));
    mountComposer();
    make().start();
    vi.advanceTimersByTime(300);
    const after = Object.keys(window).filter((key) => key.startsWith("__"));
    expect(after).toEqual(before);
  });
});

describe("installMetreCat", () => {
  it("returns null without a document", () => {
    expect(installMetreCat({} as never)).toBeNull();
  });

  it("yields to the legacy injection", () => {
    const target = Object.create(window) as Record<string, unknown>;
    target.document = document;
    target[LEGACY_KEY] = {};
    expect(installMetreCat(target as never)).toBeNull();
  });

  it("installs on a live window", () => {
    const host = mountComposer();
    ctl = installMetreCat(window as never);
    expect(ctl).not.toBeNull();
    vi.advanceTimersByTime(10);
    expect(host.querySelector(".pk-metre-perch")).not.toBeNull();
  });
});
