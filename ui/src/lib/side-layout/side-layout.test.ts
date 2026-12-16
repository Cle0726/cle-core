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
