// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  ATTRS,
  LABEL,
  MARK,
  THUMB,
  VIEWER_ALT,
  createMetreThumbs,
  type MetreThumbViewer,
  type MetreThumbs,
} from "./metre-thumbs.ts";

const live: MetreThumbs[] = [];

function make(
  viewer?: MetreThumbViewer | null,
  getViewer?: () => MetreThumbViewer | null | undefined,
): {
  api: MetreThumbs;
  viewerSpy: { open: ReturnType<typeof vi.fn> } | undefined;
  getViewerSpy: ReturnType<typeof vi.fn>;
} {
  const viewerSpy = viewer ? (viewer as { open: ReturnType<typeof vi.fn> }) : undefined;
  const getViewerSpy = vi.fn(getViewer ?? (() => viewer));
  const api = createMetreThumbs({ doc: document, win: window, getViewer: getViewerSpy });
  live.push(api);
  return { api, viewerSpy, getViewerSpy };
}

function resetDom(): void {
  for (const api of live) {
    api.detach();
  }
  live.length = 0;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
}

function setMetre(): void {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
}

function addPreview(): HTMLElement {
  const preview = document.createElement("div");
  preview.className = "chat-attachments-preview";
  document.body.append(preview);
  return preview;
}

function addThumb(
  options: { src?: string | null; cellClass?: string; container?: HTMLElement } = {},
): { cell: HTMLDivElement; img: HTMLImageElement; remove: HTMLButtonElement } {
  const container = options.container ?? addPreview();
  const cell = document.createElement("div");
  cell.className = options.cellClass ?? "chat-attachment-thumb";
  const img = document.createElement("img");
  if (options.src !== null) {
    img.setAttribute("src", options.src ?? "thumb.png");
  }
  const remove = document.createElement("button");
  remove.className = "chat-attachment-remove";
  remove.textContent = "x";
  cell.append(img, remove);
  container.append(cell);
  return { cell, img, remove };
}

function click(target: EventTarget, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function key(target: EventTarget, keyName: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: keyName,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

function fire(target: EventTarget, type: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function marked(img: HTMLImageElement): boolean {
  return img.dataset[MARK] === "1";
}

describe("constants", () => {
  it("exports THUMB verbatim", () => {
    expect(THUMB).toBe(
      ".chat-attachments-preview .chat-attachment-thumb:not(.chat-attachment-thumb--file)",
    );
  });

  it("exports LABEL verbatim", () => {
    expect(LABEL).toBe("点开放大");
  });

  it("exports MARK verbatim", () => {
    expect(MARK).toBe("pkMetreThumb");
  });

  it("exports ATTRS verbatim", () => {
    expect(ATTRS).toEqual(["tabindex", "role", "aria-label", "title"]);
  });

  it("exports VIEWER_ALT verbatim", () => {
    expect(VIEWER_ALT).toBe("输入框里的图片");
  });
});

describe("thumbOf", () => {
  it("returns null outside Metre mode", () => {
    resetDom();
    const { img } = addThumb();
    const { api } = make(null);
    expect(api.thumbOf(img)).toBeNull();
  });

  it("returns the cell, img and source for a normal thumbnail", () => {
    resetDom();
    setMetre();
    const { cell, img } = addThumb({ src: "thumb.png" });
    const { api } = make(null);
    const hit = api.thumbOf(img);
    expect(hit).not.toBeNull();
    expect(hit?.cell).toBe(cell);
    expect(hit?.img).toBe(img);
    expect(hit?.source).toBe(img.src);
    expect(hit?.source).toContain("thumb.png");
  });

  it("prefers currentSrc over src", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    Object.defineProperty(img, "currentSrc", {
      configurable: true,
      value: "https://cdn.example/full.png",
    });
    const { api } = make(null);
    expect(api.thumbOf(img)?.source).toBe("https://cdn.example/full.png");
  });

  it("ignores file attachments", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({
      src: "doc.pdf",
      cellClass: "chat-attachment-thumb chat-attachment-thumb--file",
    });
    const { api } = make(null);
    expect(api.thumbOf(img)).toBeNull();
  });

  it("ignores clicks on the remove button", () => {
    resetDom();
    setMetre();
    const { remove } = addThumb();
    const { api } = make(null);
    expect(api.thumbOf(remove)).toBeNull();
  });

  it("ignores images with an empty source", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: null });
    const { api } = make(null);
    expect(api.thumbOf(img)).toBeNull();
  });

  it("returns null for a null target", () => {
    resetDom();
    setMetre();
    const { api } = make(null);
    expect(api.thumbOf(null)).toBeNull();
  });

  it("resolves a hit when the target is the cell itself", () => {
    resetDom();
    setMetre();
    const { cell, img } = addThumb({ src: "thumb.png" });
    const { api } = make(null);
    expect(api.thumbOf(cell)?.img).toBe(img);
  });
});

describe("open", () => {
  it("opens the viewer with the source and alt text", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    const hit = api.thumbOf(img);
    expect(hit).not.toBeNull();
    if (!hit) {
      throw new Error("expected hit");
    }
    expect(api.open(hit)).toBe(true);
    expect(viewer.open).toHaveBeenCalledTimes(1);
    expect(viewer.open).toHaveBeenCalledWith(hit.source, VIEWER_ALT);
  });

  it("returns false when no viewer is available", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const { api } = make(null, () => null);
    const hit = api.thumbOf(img);
    if (!hit) {
      throw new Error("expected hit");
    }
    expect(api.open(hit)).toBe(false);
  });

  it("returns false when the viewer has no open method", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const { api } = make({} as MetreThumbViewer);
    const hit = api.thumbOf(img);
    if (!hit) {
      throw new Error("expected hit");
    }
    expect(api.open(hit)).toBe(false);
  });
});

describe("arm / disarm", () => {
  it("marks thumbnail images and adds the accessible attributes", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.arm();
    expect(marked(img)).toBe(true);
    expect(img.getAttribute("tabindex")).toBe("0");
    expect(img.getAttribute("role")).toBe("button");
    expect(img.getAttribute("aria-label")).toBe(LABEL);
    expect(img.getAttribute("title")).toBe(LABEL);
  });

  it("is idempotent and leaves already-marked images alone", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.arm();
    img.setAttribute("aria-label", "custom");
    api.arm();
    expect(img.getAttribute("aria-label")).toBe("custom");
  });

  it("does nothing outside Metre mode", () => {
    resetDom();
    const { img } = addThumb();
    const { api } = make(null);
    api.arm();
    expect(marked(img)).toBe(false);
    expect(img.hasAttribute("tabindex")).toBe(false);
  });

  it("removes the added attributes and the dataset mark on disarm", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.arm();
    api.disarm();
    expect(marked(img)).toBe(false);
    for (const attr of ATTRS) {
      expect(img.hasAttribute(attr)).toBe(false);
    }
  });

  it("leaves unmarked images untouched on disarm", () => {
    resetDom();
    const { img } = addThumb();
    img.setAttribute("title", "native");
    const { api } = make(null);
    api.disarm();
    expect(img.getAttribute("title")).toBe("native");
  });
});

describe("factory", () => {
  it("returns a frozen object with the full surface", () => {
    resetDom();
    const { api } = make(null);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api).toSorted()).toEqual(
      ["arm", "attach", "detach", "disarm", "open", "thumbOf"].toSorted(),
    );
  });
});

describe("listeners", () => {
  it("opens on a plain left click and prevents default", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const event = click(img);
    expect(viewer.open).toHaveBeenCalledWith(img.src, VIEWER_ALT);
    expect(event.defaultPrevented).toBe(true);
  });

  it("stops propagation so later capture listeners never run", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const later = vi.fn();
    document.addEventListener("click", later, true);
    click(img);
    document.removeEventListener("click", later, true);
    expect(later).not.toHaveBeenCalled();
  });

  it("ignores clicks with modifier keys", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const event = click(img, { metaKey: true });
    expect(viewer.open).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("ignores non-primary mouse buttons", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    click(img, { button: 2 });
    expect(viewer.open).not.toHaveBeenCalled();
  });

  it("arms on Tab keydown", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.attach();
    key(document.body, "Tab");
    expect(marked(img)).toBe(true);
  });

  it.each(["Enter", " "])("leaves handled or composing %j to its owner", (keyName) => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "data:,synthetic" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    api.arm();
    img.focus();
    const later = vi.fn();
    img.addEventListener("keydown", later);
    for (const init of [{}, { isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent("keydown", {
        key: keyName,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      const handled = !Object.keys(init).length;
      if (handled) {
        event.preventDefault();
      }
      img.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(handled);
    }
    expect(viewer.open).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledTimes(3);
    expect(key(img, keyName).defaultPrevented).toBe(true);
    expect(viewer.open).toHaveBeenCalledTimes(1);
  });

  it("opens on Enter over a thumbnail", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const event = key(img, "Enter");
    expect(viewer.open).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("opens on Space over a thumbnail", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const event = key(img, " ");
    expect(viewer.open).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not hijack Space inside a textarea", () => {
    resetDom();
    setMetre();
    const { cell } = addThumb({ src: "thumb.png" });
    const textarea = document.createElement("textarea");
    cell.append(textarea);
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const event = key(textarea, " ");
    expect(viewer.open).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("does not hijack Enter inside an input", () => {
    resetDom();
    setMetre();
    const { cell } = addThumb({ src: "thumb.png" });
    const input = document.createElement("input");
    cell.append(input);
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    const event = key(input, "Enter");
    expect(viewer.open).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("does not hijack Enter inside contenteditable", () => {
    resetDom();
    setMetre();
    const { cell } = addThumb({ src: "thumb.png" });
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    cell.append(editable);
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    key(editable, "Enter");
    expect(viewer.open).not.toHaveBeenCalled();
  });

  it("arms on focusin", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.attach();
    fire(document.body, "focusin");
    expect(marked(img)).toBe(true);
  });

  it("arms on pointerover inside the preview", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.attach();
    fire(img, "pointerover");
    expect(marked(img)).toBe(true);
  });

  it("does not arm on pointerover outside the preview", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const outside = document.createElement("div");
    document.body.append(outside);
    const { api } = make(null);
    api.attach();
    fire(outside, "pointerover");
    expect(marked(img)).toBe(false);
  });

  it("arms when the mode changes into Metre", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.attach();
    fire(window, "laolao:modechange");
    expect(marked(img)).toBe(true);
  });

  it("disarms when the mode changes away from Metre", () => {
    resetDom();
    setMetre();
    const { img } = addThumb();
    const { api } = make(null);
    api.attach();
    api.arm();
    expect(marked(img)).toBe(true);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    fire(window, "laolao:modechange");
    expect(marked(img)).toBe(false);
    expect(img.hasAttribute("tabindex")).toBe(false);
  });

  it("stops reacting after detach", () => {
    resetDom();
    setMetre();
    const { img } = addThumb({ src: "thumb.png" });
    const viewer = { open: vi.fn() };
    const { api } = make(viewer);
    api.attach();
    api.detach();
    click(img);
    key(document.body, "Tab");
    fire(document.body, "focusin");
    fire(img, "pointerover");
    expect(viewer.open).not.toHaveBeenCalled();
    expect(marked(img)).toBe(false);
    api.arm();
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    fire(window, "laolao:modechange");
    expect(marked(img)).toBe(true);
  });
});
