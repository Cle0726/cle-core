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

  it("contains forward and reverse Tab on the close button and returns focus to the trigger", () => {
    boot = installImageViewer(target());
    const trigger = document.createElement("button");
    const image = thumbnail("chat-message-image");
    trigger.append(image);
    document.body.append(trigger);
    trigger.focus();
    click(image);
    const close = document.querySelector("#laolao-image-viewer button");
    expect(document.activeElement).toBe(close);
    for (const shiftKey of [false, true]) {
      const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      document.activeElement?.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(trigger);
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    trigger.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it("consumes Escape inside the viewer without leaking it to background shortcuts", () => {
    boot = installImageViewer(target());
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    boot?.bridge.open("https://x/view.png");
    let bubbles = 0;
    const listener = () => {
      bubbles += 1;
    };
    document.body.addEventListener("keydown", listener);
    try {
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      document.querySelector("#laolao-image-viewer button")?.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(bubbles).toBe(0);
      expect(document.getElementById("laolao-image-viewer")).toBeNull();
      expect(document.activeElement).toBe(opener);
    } finally {
      document.body.removeEventListener("keydown", listener);
    }
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "leaves the viewer open when Escape belongs to the IME (%o)",
    (composition) => {
      boot = installImageViewer(target());
      boot?.bridge.open("https://x/view.png");
      const close = document.querySelector("#laolao-image-viewer button");
      expect(document.activeElement).toBe(close);
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        ...composition,
      });
      close?.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
      expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
      expect(document.activeElement).toBe(close);
    },
  );

  it("closes on Escape without stealing an ordinary external text focus", () => {
    boot = installImageViewer(target());
    const trigger = document.createElement("button");
    const draft = document.createElement("textarea");
    document.body.append(trigger, draft);
    trigger.focus();
    boot?.bridge.open("https://x/view.png");
    draft.focus();
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    draft.dispatchEvent(escape);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
    expect(document.activeElement).toBe(draft);
    expect(escape.defaultPrevented).toBe(false);
  });

  it("yields Tab, Escape and focus restoration to a second modal with keyboard focus", () => {
    boot = installImageViewer(target());
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    boot?.bridge.open("https://x/lower.png");

    const upper = document.createElement("div");
    upper.setAttribute("role", "alertdialog");
    upper.setAttribute("aria-modal", "true");
    const action = document.createElement("button");
    upper.append(action);
    document.body.append(upper);
    action.focus();
    for (const key of ["Tab", "Escape"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      action.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(action);
      expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
    }
    boot?.bridge.close();
    expect(document.activeElement).toBe(action);
  });

  it("yields both Tab directions when the upper modal owns focus through a slot", () => {
    boot = installImageViewer(target());
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    boot?.bridge.open("https://x/lower.png");

    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<section role="dialog" aria-modal="true"><slot></slot></section>';
    const actions = document.createElement("div");
    const action = document.createElement("button");
    actions.append(action);
    host.append(actions);
    document.body.append(host);
    action.focus();
    for (const shiftKey of [false, true]) {
      const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      action.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(action);
    }
    boot?.bridge.close();
    expect(document.activeElement).toBe(action);
  });

  it("does not intercept forward or reverse Tab from ordinary external controls", () => {
    boot = installImageViewer(target());
    const opener = document.createElement("button");
    const background = document.createElement("textarea");
    document.body.append(opener, background);
    opener.focus();
    boot?.bridge.open("https://x/view.png");
    background.focus();
    for (const shiftKey of [false, true]) {
      const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      background.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(background);
      expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
    }
    boot?.bridge.close();
    expect(document.activeElement).toBe(background);
  });

  it("returns to a bare chat image without permanently changing its tab order", () => {
    boot = installImageViewer(target());
    const image = thumbnail("chat-message-image");
    click(image);
    boot?.bridge.open("https://x/replacement.png");
    click(document.querySelector("#laolao-image-viewer button") as Element);
    expect(document.activeElement).toBe(image);
    expect(image.tabIndex).toBe(-1);
    image.blur();
    expect(image.hasAttribute("tabindex")).toBe(false);
  });

  it("preserves a bridge opener and safely closes when that opener disappears", () => {
    boot = installImageViewer(target());
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    boot?.bridge.open("https://x/1.png");
    boot?.bridge.open("https://x/2.png");
    boot?.bridge.close();
    expect(document.activeElement).toBe(trigger);
    boot?.bridge.open("https://x/3.png");
    trigger.remove();
    boot?.dispose();
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
    expect(document.activeElement).toBe(document.body);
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
