/**
 * K6-15d: image lightbox state machine.
 *
 * `laolao-image-viewer.js` used direct DOM construction plus a capture-phase
 * document click listener. This controller owns only open/close state and
 * emits plain intents; the host creates/removes the overlay element and wires
 * its own click/keyboard listeners. No DOM mutation, no observers, no globals.
 */
import {
  IMAGE_VIEWER_ID,
  isPlainLeftClick,
  isBackdropClick,
  viewerAlt,
  viewerSource,
  type ViewerImageLike,
  type ViewerPointerLike,
} from "./image-viewer.ts";

export interface ImageViewerIntent {
  type: "open" | "close" | "mark-open";
  source?: string;
  alt?: string;
  id?: string;
}

export interface ImageViewerControllerOptions {
  /** Receives an intent; the host applies it to its own DOM. */
  dispatch: (intent: ImageViewerIntent) => void;
}

export interface ImageViewerClickInput {
  event: ViewerPointerLike;
  /** True when the click target matches the injection's thumbnail selector. */
  isThumbnail: boolean;
  image: ViewerImageLike;
  /** Optional: true when the host itself already called preventDefault. */
  alreadyPrevented?: boolean;
}

export interface ImageViewerController {
  open(source: string, alt?: string): void;
  close(): void;
  handleThumbnailClick(input: ImageViewerClickInput): boolean;
  handleBackdropClick(targetIsViewer: boolean): void;
  handleEscape(key: string): void;
  isOpen(): boolean;
}

export function createImageViewerController(
  options: ImageViewerControllerOptions,
): ImageViewerController {
  let openId: string | null = null;
  const open = (source: string, alt?: string): void => {
    if (!source) {
      return;
    }
    // The injection closes any previous overlay before opening a new one.
    if (openId) {
      options.dispatch({ type: "close", id: IMAGE_VIEWER_ID });
    }
    openId = IMAGE_VIEWER_ID;
    options.dispatch({ type: "open", source, alt, id: IMAGE_VIEWER_ID });
  };
  return {
    open,
    close: () => {
      if (!openId) {
        return;
      }
      openId = null;
      options.dispatch({ type: "close", id: IMAGE_VIEWER_ID });
    },
    handleThumbnailClick: (input) => {
      const { event, image } = input;
      if (!isPlainLeftClick(event) || !input.isThumbnail || !viewerSource(image)) {
        return false;
      }
      open(viewerSource(image), viewerAlt(image));
      return true;
    },
    handleBackdropClick: (targetIsViewer) => {
      if (isBackdropClick(targetIsViewer)) {
        options.dispatch({ type: "close", id: IMAGE_VIEWER_ID });
        openId = null;
      }
    },
    handleEscape: (key) => {
      if (key === "Escape") {
        options.dispatch({ type: "close", id: IMAGE_VIEWER_ID });
        openId = null;
      }
    },
    isOpen: () => openId !== null,
  };
}
