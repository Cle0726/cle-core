/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { installSideLayout } from "./side-layout-boot.ts";

type FakeWin = EventTarget &
  Record<string, unknown> & {
    document: Document;
    requestAnimationFrame: (cb: () => void) => number;
    cancelAnimationFrame: (id: number) => void;
  };

function setup(readyState: DocumentReadyState = "complete") {
  const doc = document.implementation.createHTMLDocument("t");
  Object.defineProperty(doc, "readyState", { value: readyState, configurable: true });
  doc.body.innerHTML = `
    <aside class="sidebar"><nav class="sidebar-nav">
      <section class="nav-section nav-section--more"><button class="nav-section__label">更多</button></section>
    </nav></aside>`;
  const frames: Array<() => void> = [];
  let callback: (() => void) | null = null;
  const watch = vi.fn();
  const disconnect = vi.fn();
  const createObserver = vi.fn((cb: () => void) => {
    callback = cb;
    return { watch, disconnect };
  });
  const win = Object.assign(new EventTarget(), {
    document: doc,
    requestAnimationFrame: (cb: () => void) => frames.push(cb),
    cancelAnimationFrame: vi.fn(),
  }) as FakeWin;
  const giveDomWatch = () => {
    win.Pinkie = { domWatch: { createObserver } };
  };
  const label = () => doc.querySelector(".nav-section--more > .nav-section__label")!;
  const nav = () => doc.querySelector("aside.sidebar .sidebar-nav")!;
  const mutate = () => {
    callback?.();
    frames.splice(0).forEach((cb) => cb());
  };
  return { win, doc, watch, disconnect, createObserver, giveDomWatch, label, nav, mutate };
}

const asWin = (w: FakeWin) => w as unknown as Window;

describe("installSideLayout", () => {
  it("starts at once on a complete document: marks the native 更多 label and watches the nav", () => {
    const t = setup("complete");
    t.giveDomWatch();
    expect(installSideLayout(asWin(t.win))).not.toBeNull();
    expect(t.label().classList.contains("laolao-classic-more")).toBe(true);
    expect(t.label().getAttribute("type")).toBe("button");
    expect(t.watch).toHaveBeenCalledTimes(1);
    expect(t.watch).toHaveBeenCalledWith(t.nav(), { childList: true });
  });

  it("waits for DOMContentLoaded while loading, then starts once (load does not start it again)", () => {
    const t = setup("loading");
    t.giveDomWatch();
    installSideLayout(asWin(t.win));
    expect(t.label().classList.contains("laolao-classic-more")).toBe(false);
    expect(t.createObserver).not.toHaveBeenCalled();
    t.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(t.label().classList.contains("laolao-classic-more")).toBe(true);
    t.win.dispatchEvent(new Event("load"));
    expect(t.createObserver).toHaveBeenCalledTimes(1);
    expect(t.watch).toHaveBeenCalledTimes(1);
  });

  it("falls back to load when DOMContentLoaded already fired (interactive)", () => {
    const t = setup("interactive");
    t.giveDomWatch();
    installSideLayout(asWin(t.win));
    expect(t.createObserver).not.toHaveBeenCalled();
    t.win.dispatchEvent(new Event("load"));
    expect(t.createObserver).toHaveBeenCalledTimes(1);
    expect(t.label().classList.contains("laolao-classic-more")).toBe(true);
  });

  it("reads Pinkie.domWatch when it starts, not when it is installed", () => {
    const t = setup("loading");
    installSideLayout(asWin(t.win));
    t.giveDomWatch();
    t.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(t.createObserver).toHaveBeenCalledTimes(1);
    expect(t.watch).toHaveBeenCalledTimes(1);
  });

  it("re-syncs through the shared observer: drops stray copies appended under the nav", () => {
    const t = setup("complete");
    t.giveDomWatch();
    installSideLayout(asWin(t.win));
    const stray = t.doc.createElement("button");
    stray.className = "laolao-classic-more laolao-stray";
    t.nav().append(stray);
    t.mutate();
    expect(t.doc.querySelector(".laolao-stray")).toBeNull();
    expect(t.label().classList.contains("laolao-classic-more")).toBe(true);
  });

  it("installs once per window", () => {
    const t = setup("complete");
    t.giveDomWatch();
    expect(installSideLayout(asWin(t.win))).not.toBeNull();
    expect(installSideLayout(asWin(t.win))).toBeNull();
    expect(t.createObserver).toHaveBeenCalledTimes(1);
  });

  it("dispose before start never starts; dispose after start disconnects", () => {
    const early = setup("loading");
    early.giveDomWatch();
    installSideLayout(asWin(early.win))!.dispose();
    early.doc.dispatchEvent(new Event("DOMContentLoaded"));
    early.win.dispatchEvent(new Event("load"));
    expect(early.createObserver).not.toHaveBeenCalled();

    const late = setup("complete");
    late.giveDomWatch();
    installSideLayout(asWin(late.win))!.dispose();
    expect(late.disconnect).toHaveBeenCalledTimes(1);
  });

  it("adds no global", () => {
    const t = setup("complete");
    t.giveDomWatch();
    const before = Object.keys(t.win).toSorted();
    installSideLayout(asWin(t.win));
    expect(Object.keys(t.win).toSorted()).toEqual(before);
  });
});

describe("styles.css", () => {
  it("imports side-layout.css after the base layout sheets", () => {
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../../styles.css"),
      "utf8",
    );
    const at = (name: string) => css.indexOf(`@import "./styles/${name}";`);
    expect(at("side-layout.css")).toBeGreaterThan(at("layout.css"));
    expect(at("side-layout.css")).toBeGreaterThan(at("layout.mobile.css"));
    expect(at("layout.css")).toBeGreaterThanOrEqual(0);
  });
});
