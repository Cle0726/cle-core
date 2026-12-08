/**
 * N11b metre-preview runtime controller.
 *
 * Thin host for `lib/metre-preview`: builds the pure module's dependency bag
 * from the document/window the chat pane lives in, and ties its lifecycle to
 * the pane. The pure module owns all decisions and DOM painting; nothing is
 * reimplemented here.
 */

import { DOM_WATCH_API } from "../../lib/dom-watch/dom-watch-boot.ts";
import {
  createMetrePreview,
  type MacAppBrowserBridge,
  type MetrePreview,
  type MetrePreviewDeps,
  type WindowsBrowserApi,
} from "../../lib/metre-preview/index.ts";

export type MetrePreviewControllerOptions = {
  doc?: Document;
  win?: Window;
  macAppBrowser?: MacAppBrowserBridge;
  windowsApi?: WindowsBrowserApi;
  domWatch?: MetrePreviewDeps["domWatch"];
};

export type MetrePreviewControllerApi = {
  start: () => void;
  repaint: () => void;
  dispose: () => void;
  preview: MetrePreview;
};

export function createMetrePreviewController(
  options: MetrePreviewControllerOptions = {},
): MetrePreviewControllerApi {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const preview = createMetrePreview({
    doc,
    win,
    requestAnimationFrame: (cb) => win.requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => win.cancelAnimationFrame(id),
    macAppBrowser: options.macAppBrowser,
    windowsApi: options.windowsApi,
    domWatch: options.domWatch ?? DOM_WATCH_API,
  });
  return {
    start: () => preview.start(),
    repaint: () => {
      if (doc.documentElement.getAttribute("data-laolao-mode") === "metre") {
        preview.paint();
      }
    },
    dispose: () => preview.dispose(),
    preview,
  };
}
