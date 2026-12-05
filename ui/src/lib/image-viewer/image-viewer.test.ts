import { describe, expect, it } from "vitest";
import {
  createImageViewer,
  findPreviewImage,
  imageSourceOf,
  shouldInterceptClick,
} from "./image-viewer.ts";

function makeMouseEvent(init: MouseEventInit = {}): MouseEvent {
  return new MouseEvent("click", { button: 0, ...init });
}

function dispatchClick(el: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(event);
  return event;
}

function makeViewer() {
  return createImageViewer({
    doc: document,
    raf: (callback) => {
      callback();
      return 0;
    },
  });
}

describe("imageSourceOf", () => {
  it("prefers currentSrc over src", () => {
    const img = document.createElement("img");
    img.src = "https://example.com/a.png";
    Object.defineProperty(img, "currentSrc", { value: "https://example.com/resolved.png" });
    expect(imageSourceOf(img)).toBe("https://example.com/resolved.png");
  });

  it("falls back to src when currentSrc is empty", () => {
    const img = document.createElement("img");
    img.src = "https://example.com/a.png";
    expect(imageSourceOf(img)).toBe("https://example.com/a.png");
  });

  it("returns null when both are empty", () => {
    const img = document.createElement("img");
    expect(imageSourceOf(img)).toBeNull();
  });
});

describe("shouldInterceptClick", () => {
  it("intercepts a plain left click", () => {
    expect(shouldInterceptClick(makeMouseEvent())).toBe(true);
  });

  it("ignores non-left clicks", () => {
    expect(shouldInterceptClick(makeMouseEvent({ button: 1 }))).toBe(false);
  });

  it("ignores clicks with metaKey held", () => {
    expect(shouldInterceptClick(makeMouseEvent({ metaKey: true }))).toBe(false);
  });

  it("ignores clicks with ctrlKey held", () => {
    expect(shouldInterceptClick(makeMouseEvent({ ctrlKey: true }))).toBe(false);
  });

  it("ignores clicks with shiftKey held", () => {
    expect(shouldInterceptClick(makeMouseEvent({ shiftKey: true }))).toBe(false);
  });

  it("ignores clicks with altKey held", () => {
    expect(shouldInterceptClick(makeMouseEvent({ altKey: true }))).toBe(false);
  });
});

describe("findPreviewImage", () => {
  it("finds a direct .chat-message-image match", () => {
    const img = document.createElement("img");
    img.className = "chat-message-image";
    document.body.append(img);
    expect(findPreviewImage(img)).toBe(img);
    img.remove();
  });

  it("finds a .cm-image img descendant from a nested click target", () => {
    const wrapper = document.createElement("div");
    wrapper.className = "cm-image";
    const img = document.createElement("img");
    const span = document.createElement("span");
    img.append(span);
    wrapper.append(img);
    document.body.append(wrapper);
    expect(findPreviewImage(span)).toBe(img);
    wrapper.remove();
  });

  it("returns null when nothing matches", () => {
    const div = document.createElement("div");
    document.body.append(div);
    expect(findPreviewImage(div)).toBeNull();
    div.remove();
  });

  it("returns null for a non-Element target", () => {
    expect(findPreviewImage(null)).toBeNull();
  });
});

describe("createImageViewer / open", () => {
  it("does nothing for an empty source", () => {
    const viewer = makeViewer();
    viewer.open("");
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("builds the overlay with the exact structure, classes and copy", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png", "一张图");

    const overlay = document.getElementById("laolao-image-viewer");
    expect(overlay).not.toBeNull();
    // raf is synchronous in this test (see makeViewer), so is-open is already
    // applied by the time open() returns — unlike the real rAF timing.
    expect(overlay!.classList.contains("laolao-image-viewer")).toBe(true);
    expect(overlay!.classList.contains("is-open")).toBe(true);
    expect(overlay!.getAttribute("role")).toBe("dialog");
    expect(overlay!.getAttribute("aria-modal")).toBe("true");
    expect(overlay!.getAttribute("aria-label")).toBe("碧琪的图片放大预览");

    const button = overlay!.querySelector("button")!;
    expect(button.className).toBe("laolao-image-viewer__close");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-label")).toBe("收起图片");
    expect(button.getAttribute("title")).toBe("收起图片");
    expect(button.textContent).toBe("×");

    const image = overlay!.querySelector("img")!;
    expect(image.className).toBe("laolao-image-viewer__image");
    expect(image.src).toBe("https://example.com/a.png");
    expect(image.alt).toBe("一张图");

    viewer.dispose();
  });

  it("falls back to the default alt text when none is given", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    const image = document.querySelector("#laolao-image-viewer img") as HTMLImageElement;
    expect(image.alt).toBe("碧琪带来的图片");
    viewer.dispose();
  });

  it("replaces any already-open overlay", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    viewer.open("https://example.com/b.png");
    expect(document.querySelectorAll("#laolao-image-viewer").length).toBe(1);
    const image = document.querySelector("#laolao-image-viewer img") as HTMLImageElement;
    expect(image.src).toBe("https://example.com/b.png");
    viewer.dispose();
  });
});

describe("createImageViewer / close interactions", () => {
  it("closes on close-button click", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    const button = document.querySelector("#laolao-image-viewer button")!;
    dispatchClick(button);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("closes when the overlay backdrop itself is clicked", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    const overlay = document.getElementById("laolao-image-viewer")!;
    dispatchClick(overlay);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("does not close when the inner image is clicked", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    const image = document.querySelector("#laolao-image-viewer img")!;
    dispatchClick(image);
    expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
    viewer.dispose();
  });

  it("closes on Escape", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.getElementById("laolao-image-viewer")).toBeNull();
  });

  it("ignores non-Escape keys", () => {
    const viewer = makeViewer();
    viewer.open("https://example.com/a.png");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(document.getElementById("laolao-image-viewer")).not.toBeNull();
    viewer.dispose();
  });
});

describe("createImageViewer / attach", () => {
  it("opens the viewer for a plain click on a previewable image", () => {
    const viewer = makeViewer();
    viewer.attach();
    const img = document.createElement("img");
    img.className = "chat-message-image";
    img.src = "https://example.com/a.png";
    img.alt = "caption";
    document.body.append(img);

    const event = dispatchClick(img);
    expect(event.defaultPrevented).toBe(true);
    const overlayImage = document.querySelector("#laolao-image-viewer img") as HTMLImageElement;
    expect(overlayImage.src).toBe("https://example.com/a.png");
    expect(overlayImage.alt).toBe("caption");

    viewer.dispose();
    img.remove();
  });

  it("does not act on a click outside any previewable image", () => {
    const viewer = makeViewer();
    viewer.attach();
    const div = document.createElement("div");
    document.body.append(div);

    const event = dispatchClick(div);
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();

    viewer.dispose();
    div.remove();
  });

  it("does not act on a modified click on a previewable image", () => {
    const viewer = makeViewer();
    viewer.attach();
    const img = document.createElement("img");
    img.className = "chat-message-image";
    img.src = "https://example.com/a.png";
    document.body.append(img);

    const event = dispatchClick(img, { metaKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();

    viewer.dispose();
    img.remove();
  });

  it("calling attach twice registers only one listener", () => {
    const viewer = makeViewer();
    viewer.attach();
    viewer.attach();
    const img = document.createElement("img");
    img.className = "chat-message-image";
    img.src = "https://example.com/a.png";
    document.body.append(img);

    dispatchClick(img);
    expect(document.querySelectorAll("#laolao-image-viewer").length).toBe(1);

    viewer.dispose();
    img.remove();
  });
});

describe("createImageViewer / dispose", () => {
  it("stops reacting to clicks and removes any open overlay", () => {
    const viewer = makeViewer();
    viewer.attach();
    const img = document.createElement("img");
    img.className = "chat-message-image";
    img.src = "https://example.com/a.png";
    document.body.append(img);

    viewer.open("https://example.com/a.png");
    expect(document.getElementById("laolao-image-viewer")).not.toBeNull();

    viewer.dispose();
    expect(document.getElementById("laolao-image-viewer")).toBeNull();

    const event = dispatchClick(img);
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById("laolao-image-viewer")).toBeNull();

    img.remove();
  });

  it("is safe to call multiple times", () => {
    const viewer = makeViewer();
    viewer.attach();
    expect(() => {
      viewer.dispose();
      viewer.dispose();
    }).not.toThrow();
  });
});
