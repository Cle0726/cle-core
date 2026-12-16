import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetreBrand, type MetreBrandApi } from "./metre-brand.ts";

let current: MetreBrandApi | undefined;

function mount() {
  const root = document.documentElement;
  root.setAttribute("data-laolao-mode", "metre");
  root.setAttribute("data-pinkie-reduce-motion", "");
  const opener = document.createElement("button");
  const outside = document.createElement("button");
  document.body.append(opener, outside);
  opener.focus();

  // Only exercise the static dialog and the existing capturing listener.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const noFrame = () => {
    throw new Error("unexpected drawing or frame");
  };
  const api = createMetreBrand({
    doc: document,
    win: window,
    now: noFrame,
    requestAnimationFrame: noFrame,
    cancelAnimationFrame: noFrame,
    setTimeout: () => 1,
    clearTimeout: () => {},
    observe: () => ({ disconnect() {} }),
  });
  current = api;
  api.start();
  api.open();
  const page = document.querySelector<HTMLElement>("#pk-metre-brand")!;
  const close = page.querySelector<HTMLButtonElement>(".pk-metre-brand__close")!;
  const go = page.querySelector<HTMLButtonElement>(".pk-metre-brand__go")!;
  expect(document.activeElement).toBe(page);
  return { api, page, opener, outside, close, go };
}

function keydown(key: string, init: KeyboardEventInit = {}, handled = false) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  if (handled) {
    event.preventDefault();
  }
  document.activeElement?.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  current?.dispose();
  current = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
});

describe("About Metre keyboard boundary", () => {
  it("cycles in both directions, including Shift+Tab from the initial dialog focus", () => {
    const { close, go } = mount();
    for (const [shiftKey, to] of [
      [true, go],
      [false, close],
      [false, go],
      [true, close],
      [true, go],
    ] as const) {
      expect(keydown("Tab", { shiftKey })).toBe(true);
      expect(document.activeElement).toBe(to);
    }
  });

  it("lets the browser reveal each focused action inside the scrollable dialog", () => {
    const { close, go } = mount();
    const first = vi.spyOn(close, "focus");
    const last = vi.spyOn(go, "focus");
    keydown("Tab");
    keydown("Tab");
    expect(document.activeElement).toBe(go);
    keydown("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(close);
    expect(first).toHaveBeenCalledTimes(2);
    expect(last).toHaveBeenCalledTimes(1);
    for (const [options] of [...first.mock.calls, ...last.mock.calls]) {
      expect(options?.preventScroll).not.toBe(true);
    }
  });

  it("reveals a single already-focused action after resize without scrolling its host", () => {
    const { close, go, page } = mount();
    go.focus();
    close.disabled = true;
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 568, 320));
    vi.spyOn(go, "getBoundingClientRect").mockReturnValue(new DOMRect(180, 336, 80, 34));
    const focus = vi.spyOn(go, "focus");
    const outsideScroll = document.documentElement.scrollTop;
    keydown("Tab");
    expect(page.scrollTop).toBeGreaterThanOrEqual(50);
    expect(document.documentElement.scrollTop).toBe(outsideScroll);
    expect(document.activeElement).toBe(go);
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not request scrolling when focus falls back to the panel itself", () => {
    const { close, go, page } = mount();
    close.disabled = true;
    go.hidden = true;
    const fallback = vi.spyOn(page, "focus");
    keydown("Tab");
    expect(fallback).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(page);
  });

  it("does not take focus back from a different control that already handled Tab", () => {
    const { outside, close } = mount();
    const first = vi.spyOn(close, "focus");
    window.addEventListener(
      "keydown",
      (event) => {
        event.preventDefault();
        outside.focus();
      },
      { capture: true, once: true },
    );
    keydown("Tab");
    expect(first).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outside);
  });

  it("restores the opener once on normal Escape and ignores Tab after closing", () => {
    const { api, opener, close } = mount();
    close.focus();
    const bubble = vi.fn();
    close.addEventListener("keydown", bubble);
    const restore = vi.spyOn(opener, "focus");
    keydown("Escape");
    expect(bubble).not.toHaveBeenCalled();
    expect(api.isOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(keydown("Tab")).toBe(false);
    keydown("Escape");
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it.each(["Escape", "Tab"])("respects already claimed %s", (key) => {
    const { api, page } = mount();
    keydown(key, {}, true);
    expect(api.isOpen).toBe(true);
    expect(document.activeElement).toBe(page);
  });

  for (const key of ["Escape", "Tab"]) {
    it.each([{ isComposing: true }, { keyCode: 229 }])(
      `leaves composing ${key} alone: %o`,
      (init) => {
        const { api, page } = mount();
        expect(keydown(key, init)).toBe(false);
        expect(api.isOpen).toBe(true);
        expect(document.activeElement).toBe(page);
      },
    );
  }

  it("keeps browser shortcuts and other keys intact", () => {
    const { page } = mount();
    for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      expect(keydown("Tab", init)).toBe(false);
    }
    expect(keydown("ArrowLeft")).toBe(false);
    expect(document.activeElement).toBe(page);
  });

  it.each([
    "disabled",
    "hidden",
    "inert",
    "aria-hidden",
    "negative tabindex",
    "display",
    "visibility",
    "opacity",
  ])("skips an unavailable stop (%s) and sees it again when restored", (reason) => {
    const { close, go } = mount();
    const parent = go.parentElement!;
    switch (reason) {
      case "disabled":
        go.disabled = true;
        break;
      case "hidden":
        parent.hidden = true;
        break;
      case "inert":
        parent.setAttribute("inert", "");
        break;
      case "aria-hidden":
        parent.setAttribute("aria-hidden", "true");
        break;
      case "negative tabindex":
        go.tabIndex = -1;
        break;
      case "display":
        parent.style.display = "none";
        break;
      case "visibility":
        parent.style.visibility = "hidden";
        break;
      case "opacity":
        parent.style.opacity = "0";
        break;
    }
    close.focus();
    expect(keydown("Tab")).toBe(true);
    expect(document.activeElement).toBe(close);
    go.disabled = false;
    go.removeAttribute("tabindex");
    parent.hidden = false;
    parent.removeAttribute("inert");
    parent.removeAttribute("aria-hidden");
    parent.removeAttribute("style");
    keydown("Tab");
    expect(document.activeElement).toBe(go);
  });

  it("keeps focus on the dialog without stops and re-evaluates new ones on each key", () => {
    const { close, page, go } = mount();
    close.disabled = true;
    go.hidden = true;
    expect(keydown("Tab", { shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(page);
    const extra = document.createElement("button");
    page.append(extra);
    keydown("Tab");
    expect(document.activeElement).toBe(extra);
    extra.remove();
    close.disabled = false;
    keydown("Tab");
    expect(document.activeElement).toBe(close);
  });

  it("leaves outside focus and another dialog's keys alone", () => {
    const { page, api, outside } = mount();
    const other = document.createElement("div");
    other.setAttribute("role", "dialog");
    other.tabIndex = -1;
    page.append(other);
    for (const target of [outside, other]) {
      target.focus();
      expect(keydown("Tab")).toBe(false);
      keydown("Escape");
      expect(api.isOpen).toBe(true);
      expect(document.activeElement).toBe(target);
    }
  });

  it.each(["inert", "mode", "detached", "display"])(
    "does not claim keys for a stale dialog (%s)",
    (state) => {
      const { page, api } = mount();
      if (state === "inert") {
        page.setAttribute("inert", "");
      } else if (state === "mode") {
        document.documentElement.setAttribute("data-laolao-mode", "chat");
      } else if (state === "detached") {
        page.remove();
      } else {
        page.style.display = "none";
      }
      expect(keydown("Tab")).toBe(false);
      keydown("Escape");
      expect(api.isOpen).toBe(true);
    },
  );

  it("does not retain a listener across dispose", () => {
    const { api, opener } = mount();
    api.dispose();
    expect(document.activeElement).toBe(opener);
    expect(keydown("Tab")).toBe(false);
  });
});
