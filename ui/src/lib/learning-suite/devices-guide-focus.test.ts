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
});
