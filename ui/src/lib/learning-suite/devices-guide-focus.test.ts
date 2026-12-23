import { afterEach, describe, expect, it, vi } from "vitest";
import { createDevices, type DeviceHost, type DeviceView } from "./devices-view.ts";

function mountGuide(shadow = false) {
  const element = document.createElement("article");
  const body = document.createElement("div");
  const outside = document.createElement("button");
  document.body.append(element, outside);
  (shadow ? element.attachShadow({ mode: "open" }) : element).append(body);

  const image = {
    url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
    alt: "图一",
    caption: "",
  };
  const view: DeviceView = {
    element,
    body,
    data: {
      visual: {
        id: "guide",
        kind: "illustrated_guide",
        definition: {
          cards: [{ id: "one", title: "示例", body: "图解", diagram: "", image }],
          sizes: [],
          table: null,
        },
        state: { size: 0, selected: "" },
      },
    },
    visible: true,
    expanded: true,
    disposed: false,
    generation: 0,
    ref: { sessionKey: "fixture" },
    draw: vi.fn(),
    enqueue: vi.fn(),
    say: vi.fn(),
    flush: async () => true,
  };
  const host: DeviceHost = {
    button(text, onClick, cls) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.className = cls ?? "";
      button.addEventListener("click", onClick);
      return button;
    },
    preserve: (_, fn) => fn(),
    uid: () => "fixture",
    call: vi.fn(),
  };
  createDevices({
    document,
    requestAnimationFrame: vi.fn(),
    cancelAnimationFrame: vi.fn(),
    createResizeObserver: () => null,
  }).render(view, host);

  const zoom = body.querySelector<HTMLButtonElement>(".pld-image-button")!;
  const fail = () => {
    zoom.querySelector("img")!.dispatchEvent(new Event("error"));
    return body.querySelector<HTMLButtonElement>(".pld-image-error button")!;
  };
  return { zoom, fail, outside, active: () => (element.shadowRoot ?? document).activeElement };
}

function openLightbox(zoom: HTMLButtonElement) {
  // jsdom does not implement showModal. Keep the stub on this dialog only.
  const dialog = document.createElement("dialog");
  dialog.showModal = () => {
    dialog.open = true;
  };
  const create = vi.spyOn(document, "createElement").mockReturnValueOnce(dialog);
  try {
    zoom.click();
  } finally {
    create.mockRestore();
  }
  return dialog;
}

describe("illustrated guide image focus", () => {
  afterEach(() => document.body.replaceChildren());

  it("moves focus from a failed image to its retry button, including in a shadow root", () => {
    const { zoom, fail, active } = mountGuide(true);
    zoom.focus();
    const retry = fail();
    expect(zoom.hidden).toBe(true);
    expect(active()).toBe(retry);
  });

  it("returns focus to zoom on each retry and keeps the fresh image usable", () => {
    const { zoom, fail, active } = mountGuide();
    for (let attempt = 0; attempt < 2; attempt++) {
      const previous = zoom.querySelector("img")!;
      const retry = fail();
      retry.focus();
      retry.click();
      expect(retry.isConnected).toBe(false);
      expect(zoom.hidden).toBe(false);
      expect(active()).toBe(zoom);
      expect(zoom.querySelector("img")).not.toBe(previous);
    }
    zoom.querySelector("img")!.dispatchEvent(new Event("load"));
    expect(active()).toBe(zoom);
    expect(zoom.getAttribute("aria-label")).toBe("放大：图一");
  });

  it("returns to retry if the thumbnail fails while the lightbox has focus", () => {
    const { zoom, fail, active } = mountGuide(true);
    zoom.focus();
    const dialog = openLightbox(zoom);
    const retry = fail();
    expect(document.activeElement).toBe(dialog.querySelector("button"));
    dialog.dispatchEvent(new Event("close"));
    expect(active()).toBe(retry);
  });

  it("does not steal focus moved before the lightbox close event", () => {
    const { zoom, fail, outside } = mountGuide();
    zoom.focus();
    const dialog = openLightbox(zoom);
    fail();
    outside.focus();
    dialog.dispatchEvent(new Event("close"));
    expect(document.activeElement).toBe(outside);
  });

  it("does not take focus from another control on error or unfocused retry", () => {
    const { outside, fail } = mountGuide();
    outside.focus();
    const retry = fail();
    expect(document.activeElement).toBe(outside);
    retry.click();
    expect(document.activeElement).toBe(outside);
    fail();
    expect(document.activeElement).toBe(outside);
  });

  it("dismisses lightbox only on a full backdrop pointerdown+click or close button, never on inner padding or drags", () => {
    const { zoom, fail, active } = mountGuide(true);
    zoom.focus();
    const dialog = openLightbox(zoom);
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 100,
      top: 100,
      left: 100,
      right: 300,
      bottom: 300,
      width: 200,
      height: 200,
      toJSON: () => ({}),
    } as DOMRect);
    const closeSpy = vi.fn(() => {
      dialog.open = false;
      dialog.dispatchEvent(new Event("close"));
    });
    dialog.close = closeSpy;

    const fire = (type: "pointerdown" | "click", clientX: number, clientY: number) =>
      dialog.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));

    // Inner padding click (target === dialog, coordinates inside rect) keeps dialog open.
    fire("pointerdown", 108, 108);
    fire("click", 108, 108);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);

    // Drag starting inside and releasing outside keeps dialog open.
    fire("pointerdown", 150, 150);
    fire("click", 50, 50);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);

    // Drag starting outside and releasing inside keeps dialog open.
    fire("pointerdown", 50, 50);
    fire("click", 150, 150);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);

    // True backdrop press + click closes and removes the dialog.
    fire("pointerdown", 50, 50);
    fire("click", 50, 50);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(dialog.isConnected).toBe(false);

    // Close button still closes via dialog.close() and preserves failed-thumbnail focus restore.
    zoom.focus();
    const second = openLightbox(zoom);
    const secondClose = vi.fn(() => {
      second.open = false;
      second.dispatchEvent(new Event("close"));
    });
    second.close = secondClose;
    const retry = fail();
    second.querySelector<HTMLButtonElement>("button")!.click();
    expect(secondClose).toHaveBeenCalledTimes(1);
    expect(second.isConnected).toBe(false);
    expect(active()).toBe(retry);
  });
});
