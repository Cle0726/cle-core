/**
 * K6-15 image-viewer boot: native replacement for super-pinkie
 * `ui/injections/laolao-image-viewer.js`.
 *
 * Owns the lightbox overlay DOM that the pure {@link createImageViewerController}
 * only describes as intents: builds/removes `#laolao-image-viewer`, wires the
 * close button, backdrop click and Escape key, and installs one capture-phase
 * document click listener that keeps thumbnail previews inside the app instead
 * of letting the stock handler ask WebKit for a new browser window.
 *
 * Reading bridge kept for not-yet-migrated callers (`laolao-tool-images`,
 * `laolao-metre-thumbs`, `laolao-material-preview`): `window.__laolaoImageViewer
 * = { open, close }`, plus `window.Pinkie.imageViewer`. Inert when a legacy
 * injection already owns `__laolaoImageViewer`.
 */
import {
  createImageViewerController,
  type ImageViewerController,
  type ImageViewerIntent,
} from "./image-viewer-controller.ts";
import {
  IMAGE_VIEWER_DEFAULT_ALT,
  IMAGE_VIEWER_ID,
  IMAGE_VIEWER_TRIGGER_SELECTOR,
} from "./image-viewer.ts";

export type ImageViewerBridge = {
  open: (source: string, alt?: string) => void;
  close: () => void;
};

type ViewerTarget = Record<string, unknown> & {
  document?: Document;
  requestAnimationFrame?: (callback: () => void) => number;
};

export type ImageViewerBoot = {
  bridge: ImageViewerBridge;
  controller: ImageViewerController;
  dispose: () => void;
};

/**
 * Installs the lightbox. Returns null when a legacy `__laolaoImageViewer`
 * already exists or there is no document/body to host the overlay.
 */
export function installImageViewer(
  target: ViewerTarget = globalThis as unknown as ViewerTarget,
): ImageViewerBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, "__laolaoImageViewer")) {
    return null;
  }
  let removeKeyListener: (() => void) | null = null;

  const removeOverlay = (): void => {
    doc.getElementById(IMAGE_VIEWER_ID)?.remove();
    removeKeyListener?.();
    removeKeyListener = null;
  };

  const apply = (intent: ImageViewerIntent): void => {
    if (intent.type === "close") {
      removeOverlay();
      return;
    }
    if (intent.type !== "open" || !intent.source) {
      return;
    }
    removeOverlay();
    const viewer = doc.createElement("div");
    viewer.id = IMAGE_VIEWER_ID;
    viewer.className = "laolao-image-viewer";
    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "碧琪的图片放大预览");
    const closeButton = doc.createElement("button");
    closeButton.className = "laolao-image-viewer__close";
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "收起图片");
    closeButton.title = "收起图片";
    closeButton.textContent = "×";
    const image = doc.createElement("img");
    image.className = "laolao-image-viewer__image";
    image.src = intent.source;
    image.alt = intent.alt || IMAGE_VIEWER_DEFAULT_ALT;
    viewer.append(closeButton, image);

    closeButton.addEventListener("click", () => controller.close());
    viewer.addEventListener("click", (event) => {
      controller.handleBackdropClick(event.target === viewer);
    });
    const onKeyDown = (event: KeyboardEvent): void => controller.handleEscape(event.key);
    doc.addEventListener("keydown", onKeyDown, true);
    removeKeyListener = () => doc.removeEventListener("keydown", onKeyDown, true);

    doc.body.append(viewer);
    const raf = target.requestAnimationFrame ?? ((callback: () => void) => setTimeout(callback, 0));
    raf(() => viewer.classList.add("is-open"));
  };

  const controller = createImageViewerController({ dispatch: apply });

  const onClick = (event: MouseEvent): void => {
    const element = event.target instanceof Element ? event.target : null;
    const image = element?.closest(IMAGE_VIEWER_TRIGGER_SELECTOR) as HTMLImageElement | null;
    if (!image) {
      return;
    }
    const handled = controller.handleThumbnailClick({ event, isThumbnail: true, image });
    if (handled) {
      // OpenClaw's stock handler asks WebKit to create a new browser window.
      // Catch it first and keep the preview inside this app instead.
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  doc.addEventListener("click", onClick, true);

  const bridge: ImageViewerBridge = {
    open: (source, alt) => controller.open(source, alt),
    close: () => controller.close(),
  };
  // A plain `writable: false` data property would throw a strict-mode
  // TypeError if a still-loaded legacy injection script
  // (`laolao-image-viewer.js`) later does a bare `window.__laolaoImageViewer
  // = ...` assignment -- that cross-script re-assignment is the real C7
  // crash this accessor form fixes (144 cascading test failures, #432). A
  // no-op setter keeps that late write silent instead: native, having
  // installed first, wins -- symmetric to the `Object.hasOwn` check above
  // that backs off when legacy arrives first.
  Object.defineProperty(target, "__laolaoImageViewer", {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: true,
  });
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie === null ||
    existingPinkie === undefined ||
    typeof existingPinkie === "object"
  ) {
    const pinkie = (existingPinkie as Record<string, unknown> | null) ?? {};
    if (pinkie !== existingPinkie) {
      target.Pinkie = pinkie;
    }
    if (!Object.hasOwn(pinkie, "imageViewer")) {
      Object.defineProperty(pinkie, "imageViewer", {
        value: bridge,
        enumerable: true,
        configurable: true,
      });
    }
  }

  return {
    bridge,
    controller,
    dispose: () => {
      doc.removeEventListener("click", onClick, true);
      removeOverlay();
    },
  };
}
