/**
 * K6-15d: pure helpers for the image lightbox (`laolao-image-viewer.js`, 58 lines).
 *
 * No DOM mutation, no observers, no window globals. The host owns the overlay
 * element and applies the returned intents.
 */

/** The overlay element id, kept identical to the injection. */
export const IMAGE_VIEWER_ID = "laolao-image-viewer";

/** Selector for thumbnails that open the lightbox (verbatim from the injection). */
export const IMAGE_VIEWER_TRIGGER_SELECTOR =
  ".chat-message-image, .chat-tool-card__preview-image, .cm-image img";

/** Alt text when the host image has none (verbatim from the injection). */
export const IMAGE_VIEWER_DEFAULT_ALT = "碧琪带来的图片";

export interface ViewerPointerLike {
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface ViewerImageLike {
  currentSrc?: string;
  src?: string;
  alt?: string;
}

/**
 * Mirrors the injection's capture-phase guard: only an unmodified left click
 * opens the viewer.
 */
export function isPlainLeftClick(event: ViewerPointerLike): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Mirrors `image.currentSrc || image.src`. */
export function viewerSource(image: ViewerImageLike): string {
  return image.currentSrc || image.src || "";
}

/** Mirrors `alt || "碧琪带来的图片"`. */
export function viewerAlt(image: ViewerImageLike): string {
  return image.alt || IMAGE_VIEWER_DEFAULT_ALT;
}

/** The overlay is only dismissed by clicking its own backdrop, not the image or close button. */
export function isBackdropClick(targetIsViewer: boolean): boolean {
  return targetIsViewer;
}

/** A viewer open request needs both preventDefault and stopImmediatePropagation. */
export const IMAGE_VIEWER_CLICK_CONTRACT = Object.freeze({
  preventDefault: true,
  stopImmediatePropagation: true,
});
