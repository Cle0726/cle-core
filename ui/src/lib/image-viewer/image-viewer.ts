/**
 * image-viewer: typed rewrite of the legacy global-scope image preview
 * script (tmp-src/image-viewer.js). Pure helpers (`imageSourceOf`,
 * `shouldInterceptClick`, `findPreviewImage`) plus an explicit DI
 * controller `createImageViewer`.
 *
 * Importing this module has zero side effects: nothing touches `window` or
 * `document`, and nothing is registered, until the controller's `attach()`
 * is called.
 */

const VIEWER_ID = "laolao-image-viewer";
const PREVIEW_IMAGE_SELECTOR = ".chat-message-image, .chat-tool-card__preview-image, .cm-image img";

/**
 * `currentSrc` reflects the resolved URL for responsive images and wins
 * when set; falls back to `src`. An empty result resolves to `null`.
 */
export function imageSourceOf(img: HTMLImageElement): string | null {
  const source = img.currentSrc || img.src;
  return source || null;
}

/**
 * Only a plain left click should be intercepted — any modifier means the
 * browser's own handling (new tab, etc.) should win instead.
 */
export function shouldInterceptClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Finds the nearest previewable image for a click target, or `null`. */
export function findPreviewImage(target: EventTarget | null): HTMLImageElement | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const match = target.closest(PREVIEW_IMAGE_SELECTOR);
  return match instanceof HTMLImageElement ? match : null;
}

export interface ImageViewerDeps {
  doc: Document;
  /** Defaults to `doc.defaultView.requestAnimationFrame`. */
  raf?: (callback: () => void) => number;
}

export interface ImageViewerController {
  open(source: string, alt?: string | null): void;
  close(): void;
  attach(): void;
  dispose(): void;
}

function defaultRaf(doc: Document): (callback: () => void) => number {
  const view = doc.defaultView;
  if (view) {
    return (callback: () => void) => view.requestAnimationFrame(callback);
  }
  return (callback: () => void) => {
    callback();
    return 0;
  };
}

/**
 * Explicit DI controller: construction alone (this factory call) has no
 * side effects — nothing is attached until `attach()` is called, and
 * `dispose()` removes everything `attach()` added plus closes any open
 * viewer.
 */
export function createImageViewer(deps: ImageViewerDeps): ImageViewerController {
  const doc = deps.doc;
  const raf = deps.raf ?? defaultRaf(doc);

  let removeKeyListener: (() => void) | null = null;
  let clickListener: ((event: MouseEvent) => void) | null = null;

  function close(): void {
    doc.getElementById(VIEWER_ID)?.remove();
    removeKeyListener?.();
    removeKeyListener = null;
  }

  function open(source: string, alt?: string | null): void {
    if (!source) {
      return;
    }
    close();

    const viewer = doc.createElement("div");
    viewer.id = VIEWER_ID;
    viewer.className = "laolao-image-viewer";
    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "碧琪的图片放大预览");
    viewer.innerHTML =
      '<button class="laolao-image-viewer__close" type="button" aria-label="收起图片" title="收起图片">×</button><img class="laolao-image-viewer__image" alt="" />';

    const image = viewer.querySelector("img") as HTMLImageElement;
    image.src = source;
    image.alt = alt || "碧琪带来的图片";
    viewer.querySelector("button")?.addEventListener("click", close);
    viewer.addEventListener("click", (event) => {
      if (event.target === viewer) {
        close();
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };
    doc.addEventListener("keydown", onKeyDown, true);
    removeKeyListener = () => doc.removeEventListener("keydown", onKeyDown, true);

    doc.body.append(viewer);
    raf(() => viewer.classList.add("is-open"));
  }

  function attach(): void {
    if (clickListener) {
      return;
    }
    clickListener = (event: MouseEvent) => {
      if (!shouldInterceptClick(event)) {
        return;
      }
      const image = findPreviewImage(event.target);
      if (!image) {
        return;
      }
      const source = imageSourceOf(image);
      if (!source) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      open(source, image.alt);
    };
    doc.addEventListener("click", clickListener, true);
  }

  function dispose(): void {
    if (clickListener) {
      doc.removeEventListener("click", clickListener, true);
      clickListener = null;
    }
    close();
  }

  return { open, close, attach, dispose };
}
