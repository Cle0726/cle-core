/* @vitest-environment jsdom */

// K6 metre-library boot: wiring + publishing contract replacing laolao-metre-library.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreLibrary, type PublishedMetreLibrary } from "./metre-library-boot.ts";
import type { MetreLibrary } from "./metre-library.ts";

let installed: MetreLibrary | null = null;

function makeTarget(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    document,
    location: window.location,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    dispatchEvent: window.dispatchEvent.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    requestAnimationFrame: (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: number) => window.clearTimeout(id),
    ...extra,
  };
}

function install(target: Record<string, unknown>): MetreLibrary | null {
  installed = installMetreLibrary(target as never);
  return installed;
}

/** Minimal library viewer: .pinkie-art-viewer > .pinkie-art-view > header > actions. */
function mountViewer(): HTMLElement {
  const viewer = document.createElement("div");
  viewer.className = "pinkie-art-viewer";
  const view = document.createElement("div");
  view.className = "pinkie-art-view";
  const head = document.createElement("header");
  const actions = document.createElement("div");
  head.append(actions);
  view.append(head);
  viewer.append(view);
  document.body.append(viewer);
  return actions;
}

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const SIDEBAR_KEY = "__laolaoSidebar";
const WORKBENCH_KEY = "__pinkieWorkbench";

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML = "";
});

afterEach(() => {
  installed?.dispose();
  installed = null;
  document.documentElement.removeAttribute("data-laolao-mode");
  document.body.innerHTML = "";
});

describe("installMetreLibrary", () => {
  it("publishes a frozen {openInBench, openPreview, closePanel, insideRoot} on Pinkie.metreLibrary", () => {
    const target = makeTarget();
    const api = install(target);
    expect(api).not.toBeNull();
    const published = (target.Pinkie as { metreLibrary: PublishedMetreLibrary }).metreLibrary;
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.keys(published).toSorted()).toEqual([
      "closePanel",
      "insideRoot",
      "openInBench",
      "openPreview",
    ]);
    expect(published.insideRoot("C:\\Proj\\a.md", "c:/proj")).toBe(true);
  });

  it("keeps an existing Pinkie namespace object and adds to it", () => {
    const pinkie = { other: 1 };
    install(makeTarget({ Pinkie: pinkie }));
    expect(Object.hasOwn(pinkie, "metreLibrary")).toBe(true);
  });

  it("is inert when a legacy injection already owns Pinkie.metreLibrary", async () => {
    const legacy = Object.freeze({});
    const show = vi.fn();
    const target = makeTarget({
      Pinkie: { metreLibrary: legacy },
      [WORKBENCH_KEY]: { state: { key: "", info: { root: "/proj" } }, show, open: vi.fn() },
    });
    expect(install(target)).toBeNull();
    expect((target.Pinkie as { metreLibrary: unknown }).metreLibrary).toBe(legacy);
    const actions = mountViewer();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", { detail: { item: { path: "/proj/a.md" }, actions } }),
    );
    await flush();
    expect(document.querySelector(".pk-mlib-strip")).toBeNull();
  });

  it("is inert without a document or with a non-object Pinkie", () => {
    expect(install(makeTarget({ document: undefined }))).toBeNull();
    expect(install(makeTarget({ Pinkie: 7 }))).toBeNull();
  });

  it("adds the 在工作台打开 strip using a workbench that appears after install", async () => {
    const target = makeTarget();
    install(target);
    const open = vi.fn();
    target[WORKBENCH_KEY] = {
      state: { key: "", info: { root: "/proj" } },
      show: () => true,
      open,
      rel: (p: string) => p.replace("/proj/", ""),
    };
    const actions = mountViewer();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", {
        detail: { item: { path: "/proj/notes.md" }, actions },
      }),
    );
    await flush();
    const key = document.querySelector<HTMLButtonElement>(".pk-mlib-open");
    expect(key?.textContent).toBe("在工作台打开");
    key?.click();
    await flush();
    expect(open).toHaveBeenCalledWith("notes.md", { pinned: true });
  });

  it("reads through __laolaoSidebar.gwRequest resolved at call time for the preview", async () => {
    const target = makeTarget();
    install(target);
    const gwRequest = vi.fn(async () => ({ kind: "text", content: "hello", truncated: false }));
    target[SIDEBAR_KEY] = { gwRequest };
    const published = (target.Pinkie as { metreLibrary: PublishedMetreLibrary }).metreLibrary;
    await expect(published.openPreview("/proj/a.md")).resolves.toBe("text");
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.fs.read",
      expect.objectContaining({ path: "/proj/a.md", maxBytes: 256 * 1024 }),
      30000,
    );
    expect(document.querySelector(".pk-mlib-preview__text")?.textContent).toBe("hello");
    published.closePanel();
    expect(document.querySelector(".pk-mlib-preview")).toBeNull();
  });

  it("does nothing outside Metre", async () => {
    const target = makeTarget({
      [WORKBENCH_KEY]: {
        state: { key: "", info: { root: "/proj" } },
        show: vi.fn(),
        open: vi.fn(),
      },
    });
    install(target);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    const actions = mountViewer();
    window.dispatchEvent(
      new CustomEvent("pinkie:art-viewer", { detail: { item: { path: "/proj/a.md" }, actions } }),
    );
    await flush();
    expect(document.querySelector(".pk-mlib-strip")).toBeNull();
  });
});
