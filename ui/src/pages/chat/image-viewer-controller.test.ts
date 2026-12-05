import { describe, expect, it } from "vitest";
import { createImageViewerController, type ImageViewerIntent } from "./image-viewer-controller.ts";

function harness() {
  const intents: ImageViewerIntent[] = [];
  const controller = createImageViewerController({ dispatch: (intent) => intents.push(intent) });
  return { controller, intents };
}

describe("K6-15d image-viewer controller", () => {
  it("emits an open intent with source, alt and id", () => {
    const { controller, intents } = harness();
    controller.open("data:image/png;base64,abc", "截图");
    expect(intents).toEqual([
      { type: "open", source: "data:image/png;base64,abc", alt: "截图", id: "laolao-image-viewer" },
    ]);
    expect(controller.isOpen()).toBe(true);
  });

  it("ignores an empty source", () => {
    const { controller, intents } = harness();
    controller.open("");
    expect(intents).toEqual([]);
    expect(controller.isOpen()).toBe(false);
  });

  it("opens from a plain left click on a thumbnail, closing any previous overlay", () => {
    const { controller, intents } = harness();
    const handled = controller.handleThumbnailClick({
      event: { button: 0 },
      isThumbnail: true,
      image: { currentSrc: "new.png", src: "old.png", alt: "新图" },
    });
    expect(handled).toBe(true);
    expect(intents.map((intent) => intent.type)).toEqual(["open"]);
    expect(intents[0].source).toBe("new.png");
    expect(intents[0].alt).toBe("新图");
    controller.handleThumbnailClick({
      event: { button: 0 },
      isThumbnail: true,
      image: { src: "second.png" },
    });
    expect(intents.map((intent) => intent.type)).toEqual(["open", "close", "open"]);
  });

  it("ignores modified clicks, non-thumbnails and missing sources", () => {
    const { controller, intents } = harness();
    expect(
      controller.handleThumbnailClick({
        event: { button: 0, ctrlKey: true },
        isThumbnail: true,
        image: { src: "x.png" },
      }),
    ).toBe(false);
    expect(
      controller.handleThumbnailClick({
        event: { button: 0 },
        isThumbnail: false,
        image: { src: "x.png" },
      }),
    ).toBe(false);
    expect(
      controller.handleThumbnailClick({ event: { button: 0 }, isThumbnail: true, image: {} }),
    ).toBe(false);
    expect(intents).toEqual([]);
  });

  it("closes on backdrop click and Escape only", () => {
    const { controller, intents } = harness();
    controller.open("x.png");
    controller.handleBackdropClick(false);
    expect(controller.isOpen()).toBe(true);
    controller.handleEscape("Enter");
    expect(controller.isOpen()).toBe(true);
    controller.handleBackdropClick(true);
    expect(controller.isOpen()).toBe(false);
    controller.open("y.png");
    controller.handleEscape("Escape");
    expect(controller.isOpen()).toBe(false);
    expect(intents.filter((intent) => intent.type === "close")).toHaveLength(2);
  });

  it("close is idempotent", () => {
    const { controller, intents } = harness();
    controller.close();
    controller.close();
    expect(intents).toEqual([]);
  });
});
