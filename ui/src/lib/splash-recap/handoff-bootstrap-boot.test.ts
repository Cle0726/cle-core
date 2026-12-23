import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installHandoffBootstrap } from "./handoff-bootstrap-boot.ts";

// Safe under `isolate: false`: every global touched here is saved in
// beforeEach and restored in afterEach; sessionStorage is never cleared.

const HANDOFF_KEY = "laolao:mode-handoff";
const MOTION_KEY = "PinkieMotion";
const ASSET_KEY = "__pinkieAsset";

type TestWindow = Window & Record<string, unknown>;

const w = window as unknown as TestWindow;

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`missing ${what}`);
  }
  return value;
}

function mountSplash(attrs: Record<string, string> = {}): HTMLElement {
  const splash = document.createElement("div");
  splash.id = "laolao-splash";
  splash.className = "laolao-splash";
  for (const [name, value] of Object.entries(attrs)) {
    splash.setAttribute(name, value);
  }
  splash.innerHTML = [
    '<p class="laolao-splash__eyebrow">碧琪正在醒来</p>',
    '<h1 class="laolao-splash__title">Pinkie</h1>',
    '<p id="laolao-splash-message" class="laolao-splash__waiting">请稍候…</p>',
    '<div role="progressbar" aria-valuenow="0"><span id="laolao-splash-fill"></span></div>',
    '<span id="laolao-splash-percentage">0%</span>',
  ].join("");
  document.body.append(splash);
  return splash;
}

function part(splash: HTMLElement, name: string): HTMLElement {
  return must(splash.querySelector<HTMLElement>(`.laolao-splash__${name}`), name);
}

function textOf(el: HTMLElement): string[] {
  return [(el.textContent ?? "").trim(), el.getAttribute("aria-label") ?? ""];
}

function dunderKeys(): string[] {
  return Object.keys(window)
    .filter((key) => key.startsWith("__"))
    .toSorted();
}

function findCustomProperty(root: HTMLElement, prop: string): string {
  for (const el of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    const value = el.style.getPropertyValue(prop).trim();
    if (value !== "") {
      return value;
    }
  }
  return "";
}

function collectProgressValues(root: HTMLElement): number[] {
  const values: number[] = [];
  for (const el of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
    const now = el.getAttribute("aria-valuenow");
    if (now !== null && Number.isFinite(Number(now))) {
      values.push(Number(now));
    }
    for (let i = 0; i < el.style.length; i += 1) {
      const prop = el.style.item(i);
      const isProgressProp =
        prop === "width" ||
        (prop.startsWith("--") && prop.includes("progress") && !prop.includes("image"));
      if (!isProgressProp) {
        continue;
      }
      const n = Number.parseFloat(el.style.getPropertyValue(prop));
      if (Number.isFinite(n)) {
        values.push(n <= 1 ? n * 100 : n);
      }
    }
  }
  return values;
}

function mockMatchMedia(reduce: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }),
  });
}

describe("installHandoffBootstrap", () => {
  let savedHandoff: string | null = null;
  let savedMatchMedia: PropertyDescriptor | undefined;
  const savedGlobals = new Map<string, { had: boolean; value: unknown }>();

  beforeEach(() => {
    savedHandoff = sessionStorage.getItem(HANDOFF_KEY);
    sessionStorage.removeItem(HANDOFF_KEY);
    savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
    for (const key of [MOTION_KEY, ASSET_KEY]) {
      savedGlobals.set(key, { had: key in w, value: w[key] });
      Reflect.deleteProperty(w, key);
    }
    mockMatchMedia(false);
  });

  afterEach(() => {
    if (savedHandoff === null) {
      sessionStorage.removeItem(HANDOFF_KEY);
    } else {
      sessionStorage.setItem(HANDOFF_KEY, savedHandoff);
    }
    if (savedMatchMedia) {
      Object.defineProperty(window, "matchMedia", savedMatchMedia);
    } else {
      Reflect.deleteProperty(window, "matchMedia");
    }
    for (const [key, saved] of savedGlobals) {
      if (saved.had) {
        w[key] = saved.value;
      } else {
        Reflect.deleteProperty(w, key);
      }
    }
    savedGlobals.clear();
    for (const el of document.querySelectorAll("#laolao-splash")) {
      el.remove();
    }
  });

  it("splits the title into per-letter spans, adds no window.__* globals, and is idempotent", () => {
    const splash = mountSplash();
    const before = dunderKeys();

    const result = installHandoffBootstrap({ win: w, doc: document });

    expect(result.skipped).toBe(false);
    const title = part(splash, "title");
    const spans = [...title.querySelectorAll<HTMLElement>("span")];
    expect(spans).toHaveLength("Pinkie".length);
    expect(spans.map((span) => span.textContent)).toEqual([..."Pinkie"]);
    expect(spans.map((span) => span.style.getPropertyValue("--i").trim())).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(title.getAttribute("aria-label")).toBe("Pinkie");
    expect(dunderKeys()).toEqual(before);

    installHandoffBootstrap({ win: w, doc: document });

    expect(title.querySelectorAll("span")).toHaveLength("Pinkie".length);
    expect(title.querySelectorAll("span span")).toHaveLength(0);
    expect(title.getAttribute("aria-label")).toBe("Pinkie");
    expect(dunderKeys()).toEqual(before);
  });

  it("stays inert when #laolao-splash is already bootstrapped (legacy coexistence)", () => {
    const splash = mountSplash({ "data-handoff-bootstrapped": "1" });
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ mode: "chat", progress: 50 }));

    const result = installHandoffBootstrap({ win: w, doc: document });

    expect(result.skipped).toBe(true);
    expect(part(splash, "title").querySelectorAll("span")).toHaveLength(0);
    expect(part(splash, "title").textContent).toBe("Pinkie");
    expect(splash.classList.contains("is-mode-progress")).toBe(false);
    expect(part(splash, "eyebrow").textContent).toBe("碧琪正在醒来");
  });

  it("restores a chat handoff using PinkieMotion.progress and __pinkieAsset", () => {
    const splash = mountSplash();
    const progress = vi.fn(() => 80);
    const asset = vi.fn((path: string) => `/resolved/${path}`);
    w[MOTION_KEY] = { progress };
    w["__pinkieAsset"] = asset;
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ mode: "chat", progress: 50 }));

    const result = installHandoffBootstrap({ win: w, doc: document });

    expect(result.skipped).toBe(false);
    expect(result.handoffAttempted).toBe(true);
    expect(splash.getAttribute("data-handoff-bootstrapped")).toBe("1");
    expect(splash.classList.contains("is-mode-progress")).toBe(true);
    expect(splash.classList.contains("is-mode-progress--chat")).toBe(true);
    expect(part(splash, "eyebrow").textContent?.trim()).toBe("碧琪的模式切换");
    expect(textOf(part(splash, "title"))).toContain("唠嗑模式");
    expect(progress).toHaveBeenCalled();
    expect(asset).toHaveBeenCalled();
    expect(findCustomProperty(splash, "--laolao-mode-progress-image")).toContain("/resolved/");
  });

  it("restores a plain metre handoff with the built-in progress fallback", () => {
    const splash = mountSplash();
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ mode: "metre", progress: 12 }));
    expect(MOTION_KEY in w).toBe(false);

    expect(() => installHandoffBootstrap({ win: w, doc: document })).not.toThrow();

    expect(splash.getAttribute("data-handoff-bootstrapped")).toBe("1");
    expect(splash.classList.contains("is-mode-progress")).toBe(true);
    expect(splash.classList.contains("is-mode-progress--metre")).toBe(true);
    expect(part(splash, "eyebrow").textContent?.trim()).toBe("切换模式");
    expect(textOf(part(splash, "title"))).toContain("Metre");
    expect(
      must(
        splash.querySelector<HTMLElement>("#laolao-splash-message"),
        "#laolao-splash-message",
      ).textContent?.trim(),
    ).toBe("正在打开…");
    expect(findCustomProperty(splash, "--laolao-mode-progress-image")).toBe("");

    const fill = must(splash.querySelector<HTMLElement>("#laolao-splash-fill"), "fill");
    // Splash CSS already uses a full-width element scaled around its left edge.
    // The fallback must use the same convention as the later PinkieMotion painter.
    expect(fill.style.width).toBe("");
    expect(fill.style.transform).toBe("scaleX(0.68)");
    const values = collectProgressValues(splash);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(68);
      expect(value).toBeLessThanOrEqual(96);
    }
  });

  it("does not split the title when prefers-reduced-motion is reduce", () => {
    mockMatchMedia(true);
    const splash = mountSplash();

    const result = installHandoffBootstrap({ win: w, doc: document });

    expect(result.skipped).toBe(false);
    const title = part(splash, "title");
    expect(title.querySelectorAll("span")).toHaveLength(0);
    expect(title.textContent).toBe("Pinkie");
  });

  it("handles a missing #laolao-splash and invalid handoff JSON without throwing", () => {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ mode: "chat", progress: 50 }));
    expect(document.querySelector("#laolao-splash")).toBeNull();
    expect(() => installHandoffBootstrap({ win: w, doc: document })).not.toThrow();

    const splash = mountSplash();
    sessionStorage.setItem(HANDOFF_KEY, "{not valid json");
    expect(() => installHandoffBootstrap({ win: w, doc: document })).not.toThrow();
    expect(splash.classList.contains("is-mode-progress")).toBe(false);
    expect(splash.getAttribute("data-handoff-bootstrapped")).not.toBe("1");
  });
});
