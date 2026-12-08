import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreBrand,
  type MetreBrandBoot,
  type MetreBrandTarget,
} from "./metre-brand-boot.ts";

const KEY = "__pinkieMetreBrand";
const boots: MetreBrandBoot[] = [];

function makeTarget(extra: Partial<MetreBrandTarget> = {}): MetreBrandTarget {
  return {
    document,
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    MutationObserver: window.MutationObserver,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: (element) => window.getComputedStyle(element),
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener),
    setTimeout: (handler, ms) => window.setTimeout(handler, ms),
    clearTimeout: (handle) => window.clearTimeout(handle),
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
    ...extra,
  };
}

function install(target: MetreBrandTarget): MetreBrandBoot | null {
  const boot = installMetreBrand(target);
  if (boot) {
    boots.push(boot);
  }
  return boot;
}

function shellWithPrompt(nested = false): HTMLElement {
  const shell = document.createElement("div");
  shell.className = "shell";
  const prompt = document.createElement("div");
  prompt.className = "pk-metre-prompt";
  if (nested) {
    const inner = document.createElement("div");
    inner.append(prompt);
    shell.append(inner);
  } else {
    shell.append(prompt);
  }
  document.body.append(shell);
  return prompt;
}

const marks = () => document.querySelectorAll(".pk-metre-home-mark").length;
const setMetre = (on: boolean) => {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.innerHTML = "";
  setMetre(false);
});

afterEach(() => {
  while (boots.length > 0) {
    boots.pop()?.dispose();
  }
  document.body.innerHTML = "";
  setMetre(false);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("installMetreBrand(): bridge", () => {
  it("returns null without a document", () => {
    expect(install(makeTarget({ document: undefined }))).toBeNull();
  });

  it("backs off when the legacy injection already owns __pinkieMetreBrand", () => {
    const legacy = { mark: () => "" };
    const target = makeTarget({ [KEY]: legacy });
    shellWithPrompt();
    setMetre(true);
    expect(install(target)).toBeNull();
    vi.advanceTimersByTime(200);
    expect(target[KEY]).toBe(legacy);
    expect(marks()).toBe(0);
  });

  it("publishes the injection's { mark, isOpen, open, close } shape as an accessor", () => {
    const target = makeTarget();
    const boot = install(target)!;
    const slot = Object.getOwnPropertyDescriptor(target, KEY);
    expect(typeof slot?.get).toBe("function");
    expect(target[KEY]).toBe(boot.bridge);
    expect(Object.keys(boot.bridge)).toEqual(["mark", "isOpen", "open", "close"]);
    expect(Object.isFrozen(boot.bridge)).toBe(true);
    expect(boot.bridge.isOpen).toBe(false);
    const svg = boot.bridge.mark({ title: "" });
    expect(svg).toContain('class="pk-metre-logo"');
    expect(svg).toContain('aria-hidden="true"');
  });

  it("ignores a late bare assignment from a still-loaded injection without throwing", () => {
    const target = makeTarget();
    const boot = install(target)!;
    expect(() => {
      target[KEY] = { mark: () => "legacy" };
    }).not.toThrow();
    expect(target[KEY]).toBe(boot.bridge);
  });

  it("open() refuses outside Metre mode, as the injection did", () => {
    const boot = install(makeTarget())!;
    expect(boot.bridge.open()).toBe(false);
    expect(boot.bridge.isOpen).toBe(false);
  });
});

describe("installMetreBrand(): home mark", () => {
  it("prepends one mark to .pk-metre-prompt in Metre mode", () => {
    const prompt = shellWithPrompt();
    setMetre(true);
    install(makeTarget());
    vi.advanceTimersByTime(150);
    expect(marks()).toBe(1);
    const btn = prompt.firstElementChild as HTMLButtonElement;
    expect(btn.classList.contains("pk-metre-home-mark")).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("关于 Metre");
  });

  it("draws nothing outside Metre mode", () => {
    shellWithPrompt();
    install(makeTarget());
    vi.advanceTimersByTime(200);
    expect(marks()).toBe(0);
  });

  it("watches .shell with subtree and the root attributes without subtree", () => {
    const spy = vi.spyOn(window.MutationObserver.prototype, "observe");
    shellWithPrompt();
    install(makeTarget());
    const shell = document.querySelector(".shell");
    const calls = spy.mock.calls.map(([node, options]) => ({ node, options }));
    expect(calls).toContainEqual({ node: shell, options: { childList: true, subtree: true } });
    expect(calls).toContainEqual({
      node: document.documentElement,
      options: {
        attributes: true,
        attributeFilter: ["data-laolao-mode", "data-laolao-startup-home"],
      },
    });
  });

  it("draws the mark when a nested prompt appears inside .shell later", async () => {
    const shell = document.createElement("div");
    shell.className = "shell";
    const inner = document.createElement("div");
    shell.append(inner);
    document.body.append(shell);
    setMetre(true);
    install(makeTarget());
    await vi.advanceTimersByTimeAsync(200);
    expect(marks()).toBe(0);
    const prompt = document.createElement("div");
    prompt.className = "pk-metre-prompt";
    inner.append(prompt);
    await vi.advanceTimersByTimeAsync(200);
    expect(marks()).toBe(1);
  });

  it("draws the mark once the root switches into Metre mode", async () => {
    shellWithPrompt(true);
    install(makeTarget());
    await vi.advanceTimersByTimeAsync(200);
    expect(marks()).toBe(0);
    setMetre(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(marks()).toBe(1);
  });

  it("clicking the mark opens the page; Escape closes it", () => {
    shellWithPrompt();
    setMetre(true);
    const boot = install(makeTarget())!;
    vi.advanceTimersByTime(150);
    (document.querySelector(".pk-metre-home-mark") as HTMLButtonElement).click();
    expect(boot.bridge.isOpen).toBe(true);
    const page = document.querySelector<HTMLElement>(".pk-metre-brand");
    expect(page?.hidden).toBe(false);
    expect(page?.getAttribute("aria-label")).toBe("关于 Metre");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(boot.bridge.isOpen).toBe(false);
    expect(page?.hidden).toBe(true);
  });
});

describe("installMetreBrand(): timing and dispose", () => {
  it("waits for DOMContentLoaded while the document is still loading", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    shellWithPrompt();
    setMetre(true);
    install(makeTarget());
    vi.advanceTimersByTime(200);
    expect(marks()).toBe(0);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    vi.advanceTimersByTime(150);
    expect(marks()).toBe(1);
  });

  it("dispose() before DOMContentLoaded never starts", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    shellWithPrompt();
    setMetre(true);
    const target = makeTarget();
    install(target)!.dispose();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    vi.advanceTimersByTime(200);
    expect(marks()).toBe(0);
    expect(Object.hasOwn(target, KEY)).toBe(false);
  });

  it("dispose() closes the page, stops watching and frees the slot", async () => {
    shellWithPrompt();
    setMetre(true);
    const target = makeTarget();
    const boot = install(target)!;
    vi.advanceTimersByTime(150);
    expect(boot.bridge.open()).toBe(true);
    boot.dispose();
    expect(boot.bridge.isOpen).toBe(false);
    expect(Object.hasOwn(target, KEY)).toBe(false);
    document.querySelector(".pk-metre-home-mark")?.remove();
    setMetre(false);
    setMetre(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(marks()).toBe(0);
    // A second dispose is harmless.
    expect(() => boot.dispose()).not.toThrow();
  });
});
