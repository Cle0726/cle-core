/* @vitest-environment jsdom */

// K6-15 image-viewer boot: native replacement for laolao-image-viewer.js.
import { afterEach, describe, expect, it } from "vitest";
import { installImageViewer, type ImageViewerBoot } from "./image-viewer-boot.ts";

const LEGACY_KEY = "__laolaoImageViewer";
let boot: ImageViewerBoot | null = null;

function target(): Record<string, unknown> {
  return {
    document,
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 0;
    },
  };
}

function thumbnail(className: string, src = "https://x/a.png", alt = "图"): HTMLImageElement {
  const img = document.createElement("img");
  img.className = className;
  img.src = src;
  img.alt = alt;
  document.body.append(img);
  return img;
}

function click(el: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(event);
  return event;
}

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
});

describe("installImageViewer", () => {
  it("opens the overlay from a plain click on a thumbnail and swallows the stock handler", () => {
    boot = installImageViewer(target());
    let stock = 0;
    document.body.addEventListener("click", () => (stock += 1));
    const img = thumbnail("chat-message-image");
    const event = click(img);
    expect(event.defaultPrevented).toBe(true);
    expect(stock).toBe(0);
    const viewer = document.getElementById("laolao-image-viewer");
    expect(viewer?.getAttribute("role")).toBe("dialog");
    expect(viewer?.getAttribute("aria-modal")).toBe("true");
    expect(viewer?.getAttribute("aria-label")).toBe("碧琪的图片放大预览");
    expect(viewer?.classList.contains("is-open")).toBe(true);
    const shown = viewer?.querySelector("img");
    expect(shown?.src).toBe("https://x/a.png");
    expect(shown?.alt).toBe("图");
    expect(viewer?.querySelector("button")?.getAttribute("aria-label")).toBe("收起图片");
  });

  it("uses the default alt when the thumbnail has none", () => {
    boot = installImageViewer(target());
    click(thumbnail("chat-tool-card__preview-image", "https://x/b.png", ""));
    expect(document.querySelector("#laolao-image-viewer img")?.getAttribute("alt")).toBe(
      "碧琪带来的图片",
    );
  });

  it("matches .cm-image img thumbnails", () => {
    boot = installImageViewer(target());
    const wrap = document.createElement("div");
    wrap.className = "cm-image";
    const img = document.createElement("img");
    img.src = "https://x/c.png";
    wrap.append(img);
    document.body.append(wrap);
    click(img);
    expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
  });

  it("ignores modified, non-left clicks and non-thumbnails", () => {
    boot = installImageViewer(target());
    const img = thumbnail("chat-message-image");
    expect(click(img, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(click(img, { button: 1 }).defaultPrevented).toBe(false);
    const other = thumbnail("avatar");
    expect(click(other).defaultPrevented).toBe(false);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("closes with the button, the backdrop and Escape, but not on image clicks", () => {
    boot = installImageViewer(target());
    const open = (): HTMLElement => {
      boot?.bridge.open("https://x/d.png", "d");
      return document.getElementById("laolao-image-viewer") as HTMLElement;
    };
    let viewer = open();
    click(viewer.querySelector("img") as Element);
    expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
    click(viewer);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
    viewer = open();
    click(viewer.querySelector("button") as Element);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
    open();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("replaces a previous overlay when opening again", () => {
    boot = installImageViewer(target());
    boot?.bridge.open("https://x/1.png");
    boot?.bridge.open("https://x/2.png");
    expect(document.querySelectorAll("#laolao-image-viewer")).toHaveLength(1);
    expect(document.querySelector("#laolao-image-viewer img")?.getAttribute("src")).toBe(
      "https://x/2.png",
    );
  });

  it("publishes __laolaoImageViewer and Pinkie.imageViewer; open('') is a no-op", () => {
    const t = target();
    boot = installImageViewer(t);
    expect(t[LEGACY_KEY]).toBe(boot?.bridge);
    expect((t.Pinkie as { imageViewer: unknown }).imageViewer).toBe(boot?.bridge);
    boot?.bridge.open("");
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
    boot?.bridge.close();
  });

  it("is inert when a legacy injection already owns __laolaoImageViewer", () => {
    const t = target();
    const legacy = { open() {}, close() {} };
    t[LEGACY_KEY] = legacy;
    expect(installImageViewer(t)).toBeNull();
    expect(t[LEGACY_KEY]).toBe(legacy);
    click(thumbnail("chat-message-image"));
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("stops handling clicks after dispose", () => {
    boot = installImageViewer(target());
    boot?.dispose();
    expect(click(thumbnail("chat-message-image")).defaultPrevented).toBe(false);
    boot = null;
  });

  it("survives a legacy injection script re-assigning __laolaoImageViewer after native installs (C7 #432)", () => {
    const t = target();
    boot = installImageViewer(t);
    const legacyLateBridge = { open() {}, close() {} };
    expect(() => {
      (t as Record<string, unknown>)[LEGACY_KEY] = legacyLateBridge;
    }).not.toThrow();
    // Native installed first, so it keeps winning; the late write is silently swallowed.
    expect(t[LEGACY_KEY]).toBe(boot?.bridge);
  });
});
