// @vitest-environment jsdom
// K6-26 metre-thumbs boot: native replacement for laolao-metre-thumbs.js.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMetreThumbs,
  startMetreThumbs,
  type MetreThumbsBoot,
  type MetreThumbsTarget,
} from "./metre-thumbs-boot.ts";
import { LABEL, THUMB, VIEWER_ALT } from "./metre-thumbs.ts";

const SRC = "data:image/png;base64,iVBORw0KGgo=";
const target = window as unknown as MetreThumbsTarget;
const VIEWER_KEY = "__laolaoImageViewer";
let boot: MetreThumbsBoot | null = null;

function viewer() {
  const open = vi.fn();
  target[VIEWER_KEY] = { open, close: vi.fn() };
  return open;
}

function composerStrip(): { img: HTMLImageElement; remove: HTMLButtonElement } {
  const preview = document.createElement("div");
  preview.className = "chat-attachments-preview";
  const cell = document.createElement("div");
  cell.className = "chat-attachment-thumb";
  const img = document.createElement("img");
  img.src = SRC;
  img.alt = "Attachment preview";
  const remove = document.createElement("button");
  remove.className = "chat-attachment-remove";
  remove.type = "button";
  cell.append(img, remove);
  preview.append(cell);
  document.body.append(preview);
  return { img, remove };
}

const click = (node: Element) => {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  node.dispatchEvent(event);
  return event;
};
const key = (node: Element, value: string) => {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true });
  node.dispatchEvent(event);
  return event;
};
const setMode = (mode: string | null) => {
  if (mode === null) {
    document.documentElement.removeAttribute("data-laolao-mode");
  } else {
    document.documentElement.setAttribute("data-laolao-mode", mode);
  }
  window.dispatchEvent(new Event("laolao:modechange"));
};

afterEach(() => {
  boot?.dispose();
  boot = null;
  delete target.Pinkie;
  delete target[VIEWER_KEY];
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("metre-thumbs boot", () => {
  it("publishes the legacy-shaped Pinkie.metreThumbs bridge without new window.__ globals", () => {
    const before = Object.keys(window).filter((name) => name.startsWith("__"));
    boot = startMetreThumbs(target);
    expect(boot).not.toBeNull();
    const pinkie = target.Pinkie as Record<string, unknown>;
    const slot = Object.getOwnPropertyDescriptor(pinkie, "metreThumbs");
    expect(typeof slot?.get).toBe("function");
    const bridge = pinkie.metreThumbs as Record<string, unknown>;
    expect(Object.keys(bridge).toSorted()).toEqual(["THUMB", "arm", "thumbOf"]);
    expect(bridge.THUMB).toBe(THUMB);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(window).filter((name) => name.startsWith("__"))).toEqual(before);
  });

  it("opens the shared lightbox when a composer image thumbnail is clicked in Metre", () => {
    const open = viewer();
    boot = startMetreThumbs(target);
    setMode("metre");
    const { img } = composerStrip();
    const event = click(img);
    expect(open).toHaveBeenCalledWith(SRC, VIEWER_ALT);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves the remove button and other modes alone", () => {
    const open = viewer();
    boot = startMetreThumbs(target);
    const { img, remove } = composerStrip();
    setMode("project");
    expect(click(img).defaultPrevented).toBe(false);
    setMode("metre");
    expect(click(remove).defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("arms thumbnails for Tab, opens on Enter, and disarms when leaving Metre", () => {
    const open = viewer();
    boot = startMetreThumbs(target);
    setMode("metre");
    const { img } = composerStrip();
    key(document.body, "Tab");
    expect(img.getAttribute("tabindex")).toBe("0");
    expect(img.getAttribute("role")).toBe("button");
    expect(img.getAttribute("aria-label")).toBe(LABEL);
    expect(key(img, "Enter").defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith(SRC, VIEWER_ALT);
    setMode("project");
    expect(img.hasAttribute("tabindex")).toBe(false);
    expect(img.hasAttribute("role")).toBe(false);
    expect(img.dataset.pkMetreThumb).toBeUndefined();
  });

  it("stays inert when the legacy injection already owns Pinkie.metreThumbs", () => {
    const legacy = Object.freeze({ thumbOf: () => null, arm: () => {}, THUMB });
    target.Pinkie = { metreThumbs: legacy };
    const open = viewer();
    expect(startMetreThumbs(target)).toBeNull();
    expect((target.Pinkie as Record<string, unknown>).metreThumbs).toBe(legacy);
    setMode("metre");
    const { img } = composerStrip();
    expect(click(img).defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("ignores a late legacy write instead of throwing", () => {
    boot = startMetreThumbs(target);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(() => {
      pinkie.metreThumbs = Object.freeze({});
    }).not.toThrow();
    expect(pinkie.metreThumbs).toBe(boot!.bridge);
  });

  it("decides at DOMContentLoaded, after deferred legacy scripts have run", () => {
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    try {
      installMetreThumbs(target);
      expect(target.Pinkie).toBeUndefined();
      const legacy = Object.freeze({ thumbOf: () => null, arm: () => {}, THUMB });
      target.Pinkie = { metreThumbs: legacy };
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect((target.Pinkie as Record<string, unknown>).metreThumbs).toBe(legacy);
    } finally {
      delete (document as unknown as Record<string, unknown>).readyState;
    }
  });

  it("detaches on dispose", () => {
    const open = viewer();
    boot = startMetreThumbs(target);
    boot!.dispose();
    boot = null;
    expect(Object.hasOwn(target.Pinkie as object, "metreThumbs")).toBe(false);
    setMode("metre");
    const { img } = composerStrip();
    click(img);
    expect(open).not.toHaveBeenCalled();
  });
});
