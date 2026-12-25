// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startSideLayoutWatcher, syncMoreButton } from "./side-layout.ts";
import type { SideLayoutWindow } from "./side-layout.ts";

const CSS_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../styles/boot/859-side-layout.css",
);

const readCss = (): string => readFileSync(CSS_PATH, "utf8");

const renderNav = (innerHtml: string): void => {
  document.body.innerHTML = `<aside class="sidebar"><nav class="sidebar-nav">${innerHtml}</nav></aside>`;
};

const moreSection = (labelClass = "nav-section__label"): string =>
  `<div class="nav-section nav-section--more"><button class="${labelClass}">More</button></div>`;

describe("side-layout.css", () => {
  it("does not require relational selectors for the native rail", () => {
    expect(readCss()).not.toMatch(/:has\(/);
  });

  it("has zero !important declarations", () => {
    expect(readCss()).not.toContain("!important");
  });

  it("has zero light-dark() color functions", () => {
    expect(readCss()).not.toContain("light-dark(");
  });

  it("still scopes rules under the classic shell attribute", () => {
    expect(readCss()).toContain('html[data-laolao-classic-shell="1"]');
  });

  it("keeps the rail quick-toggle button styling", () => {
    expect(readCss()).toContain(".chat-workspace-rail > .pinkie-rail-quick");
  });
});

describe("syncMoreButton", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("does nothing when the sidebar nav is missing", () => {
    expect(() => syncMoreButton(document)).not.toThrow();
  });

  it("marks the native more label as the classic button", () => {
    renderNav(moreSection());
    syncMoreButton(document);
    const label = document.querySelector(".nav-section__label");
    expect(label?.classList.contains("laolao-classic-more")).toBe(true);
    expect(label?.getAttribute("type")).toBe("button");
  });

  it("returns early when the native more label is absent", () => {
    renderNav('<div class="nav-section nav-section--more"></div>');
    expect(() => syncMoreButton(document)).not.toThrow();
    expect(document.querySelector(".laolao-classic-more")).toBeNull();
  });

  it("removes stray classic-more nodes appended directly under the nav", () => {
    renderNav('<button class="laolao-classic-more laolao-stray">stray</button>' + moreSection());
    syncMoreButton(document);
    expect(document.querySelector(".laolao-stray")).toBeNull();
  });

  it("keeps classic-more nodes that live inside the native more section", () => {
    renderNav(moreSection("nav-section__label laolao-classic-more"));
    syncMoreButton(document);
    expect(document.querySelector(".nav-section__label")).not.toBeNull();
  });
});

describe("startSideLayoutWatcher", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  function startObservedNav() {
    renderNav(moreSection());
    const nav = document.querySelector(".sidebar-nav")!;
    const disconnect = vi.fn();
    const createObserver = vi.fn((notify: () => void) => {
      const observer = new MutationObserver(notify);
      return {
        watch: observer.observe.bind(observer),
        disconnect() {
          disconnect();
          observer.disconnect();
        },
      };
    });
    const host = Object.assign(new EventTarget(), {
      document,
      Pinkie: { domWatch: { createObserver } },
      requestAnimationFrame: vi.fn((_run: () => void) => 17),
      cancelAnimationFrame: vi.fn(),
    });
    const handle = startSideLayoutWatcher(host);
    const hide = (persisted: boolean) =>
      host.dispatchEvent(new PageTransitionEvent("pagehide", { persisted }));
    return { host, nav, hide, handle, createObserver, disconnect };
  }

  it("keeps a single watcher across repeated page-cache restores until a real exit", async () => {
    const { host, nav, hide, handle, createObserver, disconnect } = startObservedNav();
    for (const round of [1, 2]) {
      hide(true);
      host.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      expect(disconnect).not.toHaveBeenCalled();
      nav.innerHTML = moreSection() + '<button class="laolao-classic-more stray"></button>';
      await Promise.resolve();
      expect(host.requestAnimationFrame).toHaveBeenCalledTimes(round);
      host.requestAnimationFrame.mock.calls[round - 1]![0]();
      expect(nav.querySelector(".stray")).toBeNull();
      expect(nav.querySelector(".nav-section__label")?.getAttribute("type")).toBe("button");
    }
    expect(createObserver).toHaveBeenCalledTimes(1);
    hide(false);
    expect(disconnect).toHaveBeenCalledTimes(1);
    handle.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it.each(["pagehide", "dispose"])("releases a pending frame just once on %s", async (reason) => {
    const { host, nav, hide, handle, disconnect } = startObservedNav();
    const removeListener = vi.spyOn(host, "removeEventListener");
    nav.innerHTML = moreSection();
    await Promise.resolve();
    expect(host.requestAnimationFrame).toHaveBeenCalledTimes(1);
    if (reason === "pagehide") {
      hide(false);
    } else {
      handle.dispose();
    }
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(host.cancelAnimationFrame).toHaveBeenCalledWith(17);
    hide(false);
    handle.dispose();
    nav.innerHTML = moreSection();
    await Promise.resolve();
    expect(host.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(host.cancelAnimationFrame).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("cleans a delayed stray in a newly mounted night sidebar within 1500ms", async () => {
    vi.useFakeTimers();
    document.documentElement.dataset.pinkieNight = "";
    const watcher = startSideLayoutWatcher(window);
    try {
      await vi.advanceTimersByTimeAsync(100);
      renderNav(moreSection() + '<button class="laolao-classic-more stray"></button>');
      await vi.advanceTimersByTimeAsync(1500);
      expect(document.querySelector(".stray")).toBeNull();
      expect(
        document.querySelector(".nav-section__label")?.classList.contains("laolao-classic-more"),
      ).toBe(true);
      renderNav(moreSection() + '<button class="laolao-classic-more stray"></button>');
      await vi.advanceTimersByTimeAsync(1500);
      expect(document.querySelector(".stray")).toBeNull();
      watcher.dispose();
      renderNav(moreSection() + '<button class="laolao-classic-more stray"></button>');
      await vi.advanceTimersByTimeAsync(1500);
      expect(document.querySelector(".stray")).not.toBeNull();
    } finally {
      watcher.dispose();
      delete document.documentElement.dataset.pinkieNight;
      vi.useRealTimers();
    }
  });

  it("syncs immediately and disposes cleanly without a Pinkie host", () => {
    renderNav(moreSection());
    const handle = startSideLayoutWatcher(window);
    const label = document.querySelector(".nav-section__label");
    expect(label?.classList.contains("laolao-classic-more")).toBe(true);
    expect(() => handle.dispose()).not.toThrow();
  });

  it("watches the nav through a provided Pinkie observer host", () => {
    renderNav(moreSection());
    const watch = vi.fn();
    const disconnect = vi.fn();
    const host: SideLayoutWindow = {
      document,
      Pinkie: {
        domWatch: {
          createObserver: () => ({ watch, disconnect }),
        },
      },
      requestAnimationFrame: (callback) => {
        callback();
        return 1;
      },
      cancelAnimationFrame: () => undefined,
      addEventListener: () => undefined,
    };

    const handle = startSideLayoutWatcher(host);
    expect(watch).toHaveBeenCalledTimes(1);
    handle.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
