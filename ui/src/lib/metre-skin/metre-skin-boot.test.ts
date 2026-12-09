/* @vitest-environment jsdom */

// K6 metre-skin boot: native start-up + window.__pinkieMetreShowsText bridge.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreSkin, METRE_SHOWS_TEXT_GLOBAL } from "./metre-skin-boot.ts";
import { showsOwnText, type MetreSkinController } from "./metre-skin.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const slots = window as unknown as Record<string, unknown>;
const LEGACY_SKIN_GLOBAL = "__pinkieMetreSkin";
const LEGACY_WORDS_GLOBAL = "__pinkieMetreWords";
const root = document.documentElement;
let controller: MetreSkinController | null = null;

function boot(): MetreSkinController | null {
  controller = installMetreSkin(window);
  return controller;
}

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function addSheet(href: string): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
  return link;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  root.removeAttribute("data-laolao-mode");
  root.removeAttribute("data-laolao-splash-metre");
});

afterEach(() => {
  controller?.dispose();
  controller = null;
  for (const name of ["__pinkieMetreSkin", "__pinkieMetreWords", METRE_SHOWS_TEXT_GLOBAL]) {
    delete slots[name];
  }
  for (const link of document.head.querySelectorAll("link")) {
    link.remove();
  }
  document.body.innerHTML = "";
  document.title = "";
});

describe("installMetreSkin", () => {
  it("starts the controller and bridges __pinkieMetreShowsText as an accessor", () => {
    expect(boot()).not.toBeNull();
    const slot = Object.getOwnPropertyDescriptor(window, METRE_SHOWS_TEXT_GLOBAL);
    expect(typeof slot?.get).toBe("function");
    expect(slots[METRE_SHOWS_TEXT_GLOBAL]).toBe(showsOwnText);
    slots[METRE_SHOWS_TEXT_GLOBAL] = () => false;
    expect(slots[METRE_SHOWS_TEXT_GLOBAL]).toBe(showsOwnText);
  });

  it("adds no other window global", () => {
    const before = new Set(Object.getOwnPropertyNames(window));
    boot();
    const added = Object.getOwnPropertyNames(window).filter((name) => !before.has(name));
    expect(added.toSorted()).toEqual([LEGACY_SKIN_GLOBAL, METRE_SHOWS_TEXT_GLOBAL].toSorted());
    // The legacy guard name is held (accessor, no-op setter) so a late injection stays inert.
    const skin = Object.getOwnPropertyDescriptor(window, LEGACY_SKIN_GLOBAL);
    expect(typeof skin?.get).toBe("function");
    slots[LEGACY_SKIN_GLOBAL] = { on: true };
    expect(slots[LEGACY_SKIN_GLOBAL]).toEqual({ native: true });
    expect(Object.hasOwn(window, "__pinkieMetreWords")).toBe(false);
  });

  it("answers the sidebar's call the way the legacy showsItsText did", () => {
    boot();
    const showsText = slots[METRE_SHOWS_TEXT_GLOBAL] as (el: Element) => boolean;
    const label = document.createElement("a");
    label.textContent = "会话标题";
    document.body.append(label);
    expect(showsText(label)).toBe(true);
    const empty = document.createElement("a");
    document.body.append(empty);
    expect(showsText(empty)).toBe(false);
    label.style.overflowX = "hidden";
    Object.defineProperty(label, "scrollWidth", { configurable: true, value: 200 });
    Object.defineProperty(label, "clientWidth", { configurable: true, value: 100 });
    expect(showsText(label)).toBe(false);
  });

  it("is inert when the legacy injection already ran", () => {
    const legacyShowsText = () => true;
    slots[LEGACY_SKIN_GLOBAL] = { on: true };
    slots[METRE_SHOWS_TEXT_GLOBAL] = legacyShowsText;
    root.setAttribute("data-laolao-mode", "metre");
    const link = addSheet("/laolao-redesign.css?v=1");
    expect(boot()).toBeNull();
    expect(slots[METRE_SHOWS_TEXT_GLOBAL]).toBe(legacyShowsText);
    expect(link.disabled).toBeFalsy();
  });

  it("is inert when only the legacy word rewriter global exists", () => {
    slots[LEGACY_WORDS_GLOBAL] = { word: (text: string) => text };
    expect(boot()).toBeNull();
    expect(Object.hasOwn(window, METRE_SHOWS_TEXT_GLOBAL)).toBe(false);
  });

  it("observes through Pinkie.domWatch when it is published", () => {
    const watched: Node[] = [];
    const createObserver = vi.fn(() => ({
      watch: (node: Node) => {
        watched.push(node);
      },
      disconnect: vi.fn(),
    }));
    const watch = vi.fn(() => ({ disconnect: vi.fn() }));
    slots.Pinkie = { domWatch: { createObserver, watch } };
    try {
      const settings = document.createElement("div");
      settings.id = "laolao-user-settings";
      document.body.append(settings);
      root.setAttribute("data-laolao-mode", "metre");
      boot();
      expect(watch).toHaveBeenCalledTimes(1);
      expect(watched).toContain(settings);
    } finally {
      delete slots.Pinkie;
    }
  });

  it("falls back to the native dom-watch module before Pinkie.domWatch is published", async () => {
    root.setAttribute("data-laolao-mode", "metre");
    boot();
    const settings = document.createElement("div");
    settings.id = "laolao-user-settings";
    const text = document.createElement("p");
    text.textContent = "碧琪工作台";
    settings.append(text);
    document.body.append(settings);
    // domWatch.watch flushes on the next animation frame.
    await vi.waitFor(() => expect(text.textContent).toBe("工作台"));
  });

  it("is inert on a repeated boot", () => {
    expect(boot()).not.toBeNull();
    expect(installMetreSkin(window)).toBeNull();
  });

  it("returns null without a DOM", () => {
    expect(installMetreSkin({} as Window)).toBeNull();
  });

  it("disables decorative stylesheets in Metre mode and restores them on leave", async () => {
    const decor = addSheet("/laolao-redesign.css?v=1");
    const skin = addSheet("/laolao-metre-skin.css?v=1");
    root.setAttribute("data-laolao-mode", "metre");
    boot();
    expect(decor.disabled).toBe(true);
    expect(skin.disabled).toBeFalsy();
    root.setAttribute("data-laolao-mode", "chat");
    await flush();
    expect(decor.disabled).toBeFalsy();
  });

  it("disables a decorative stylesheet added to <head> after boot", async () => {
    root.setAttribute("data-laolao-mode", "metre");
    boot();
    const late = addSheet("/laolao-night.css?v=1");
    await flush();
    expect(late.disabled).toBe(true);
  });

  it("marks the startup splash from the last saved mode", () => {
    localStorage.setItem("laolao:active-mode", "metre");
    boot();
    expect(root.hasAttribute("data-laolao-splash-metre")).toBe(true);
  });

  it("leaves the splash alone for other modes", () => {
    localStorage.setItem("laolao:active-mode", "chat");
    boot();
    expect(root.hasAttribute("data-laolao-splash-metre")).toBe(false);
  });

  it("rewrites 碧琪 wording inside shared UI and restores it on leave", async () => {
    const settings = document.createElement("div");
    settings.id = "laolao-user-settings";
    const text = document.createElement("p");
    text.textContent = "碧琪工作台";
    settings.append(text);
    document.body.append(settings);
    root.setAttribute("data-laolao-mode", "metre");
    boot();
    expect(text.textContent).toBe("工作台");
    root.setAttribute("data-laolao-mode", "chat");
    await flush();
    expect(text.textContent).toBe("碧琪工作台");
  });

  it("stops reacting to mode changes after dispose", async () => {
    boot();
    controller?.dispose();
    const decor = addSheet("/laolao-redesign.css?v=1");
    root.setAttribute("data-laolao-mode", "metre");
    await flush();
    expect(decor.disabled).toBeFalsy();
  });

  it("is wired into main.ts right after the night and motion-preference boots", () => {
    const main = readFileSync(path.join(here, "../../main.ts"), "utf8");
    expect(main).toContain('from "./lib/metre-skin/metre-skin-boot.ts"');
    const night = main.indexOf("\ninstallNightMode();");
    const skin = main.indexOf("\ninstallMetreSkin();");
    expect(night).toBeGreaterThan(0);
    expect(skin).toBeGreaterThan(night);
    // Motion preference answers prefers-reduced-motion before any other boot reads it.
    expect(main.slice(night, skin).match(/\ninstall\w+\(\);/g)).toEqual([
      "\ninstallNightMode();",
      "\ninstallMotionPreference();",
    ]);
  });
});
