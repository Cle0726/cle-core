import { describe, expect, it } from "vitest";
import {
  IMAGE_VIEWER_CLICK_CONTRACT,
  IMAGE_VIEWER_DEFAULT_ALT,
  IMAGE_VIEWER_ID,
  IMAGE_VIEWER_TRIGGER_SELECTOR,
  isBackdropClick,
  isPlainLeftClick,
  viewerAlt,
  viewerSource,
} from "./image-viewer.ts";

describe("K6-15d image-viewer pure helpers", () => {
  it("keeps the injection's id, selector and default alt", () => {
    expect(IMAGE_VIEWER_ID).toBe("laolao-image-viewer");
    expect(IMAGE_VIEWER_TRIGGER_SELECTOR).toBe(
      ".chat-message-image, .chat-tool-card__preview-image, .cm-image img",
    );
    expect(IMAGE_VIEWER_DEFAULT_ALT).toBe("碧琪带来的图片");
  });

  it("only accepts an unmodified left click", () => {
    expect(isPlainLeftClick({ button: 0 })).toBe(true);
    expect(isPlainLeftClick({ button: 1 })).toBe(false);
    expect(isPlainLeftClick({ button: 0, metaKey: true })).toBe(false);
    expect(isPlainLeftClick({ button: 0, ctrlKey: true })).toBe(false);
    expect(isPlainLeftClick({ button: 0, shiftKey: true })).toBe(false);
    expect(isPlainLeftClick({ button: 0, altKey: true })).toBe(false);
  });

  it("prefers currentSrc over src", () => {
    expect(viewerSource({ currentSrc: "a.png", src: "b.png" })).toBe("a.png");
    expect(viewerSource({ src: "b.png" })).toBe("b.png");
    expect(viewerSource({})).toBe("");
  });

  it("falls back to the default alt text", () => {
    expect(viewerAlt({ alt: "截图" })).toBe("截图");
    expect(viewerAlt({})).toBe("碧琪带来的图片");
  });

  it("closes only on backdrop clicks", () => {
    expect(isBackdropClick(true)).toBe(true);
    expect(isBackdropClick(false)).toBe(false);
    expect(IMAGE_VIEWER_CLICK_CONTRACT).toEqual({
      preventDefault: true,
      stopImmediatePropagation: true,
    });
  });
});
