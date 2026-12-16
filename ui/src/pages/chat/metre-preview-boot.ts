/**
 * N11b metre-preview boot: native replacement for super-pinkie's
 * `ui/injections/laolao-metre-preview.js`.
 *
 * One preview per document (not per chat pane): the pure module paints every
 * `.chat-group.assistant` under the active `openclaw-chat-pane`, so several
 * panes must share a single instance. It claims `Pinkie.metrePreview` (the same
 * slot the legacy injection guards on with `if (ns.metrePreview) return;`) and
 * stays inert when the legacy injection already owns it. The decision waits for
 * DOMContentLoaded, by which time every deferred injection has already run.
 *
 * The "preview" click opens in the in-app browser workspace: the Mac
 * `webkit.messageHandlers.laolaoBrowserWorkspace` / Windows `pywebview.api`
 * bridges are read (never published) from the window and handed to the module.
 *
 * Source: ui/injections/laolao-metre-preview.js
 */
import { DOM_WATCH_API } from "../../lib/dom-watch/dom-watch-boot.ts";
import {
  createMetrePreview,
  type MacAppBrowserBridge,
  type MetrePreview,
  type MetrePreviewDeps,
  type WindowsBrowserApi,
} from "../../lib/metre-preview/index.ts";

/** The globals this boot reads; `window` in production, a stub in tests. */
export type MetrePreviewTarget = Window & {
  Pinkie?: Record<string, unknown>;
  webkit?: { messageHandlers?: { laolaoBrowserWorkspace?: MacAppBrowserBridge } };
  pywebview?: { api?: WindowsBrowserApi };
};

export type MetrePreviewBoot = {
  preview: MetrePreview;
  dispose: () => void;
};

export type MetrePreviewBootOptions = {
  domWatch?: MetrePreviewDeps["domWatch"];
};

/**
 * Windows bridge resolved at click time: `window.pywebview.api` is attached
 * after page start, so it is looked up on every call (never snapshotted) and
 * each method is checked with `typeof === "function"`. The module's order
 * (browser_workspace, open_external, fallback) is unchanged.
 */
function lazyWindowsApi(target: MetrePreviewTarget): WindowsBrowserApi {
  return {
    browser_workspace: (args) => {
      const api = target.pywebview?.api;
      if (api && typeof api.browser_workspace === "function") {
        api.browser_workspace(args);
      } else if (api && typeof api.open_external === "function") {
        api.open_external(args.url);
      } else {
        target.open(args.url, "_blank", "noopener");
      }
    },
    open_external: (url) => {
      const api = target.pywebview?.api;
      if (api && typeof api.open_external === "function") {
        api.open_external(url);
      } else {
        target.open(url, "_blank", "noopener");
      }
    },
  };
}

/** Read-only lookup of the in-app browser bridges (nothing is published). */
export function readBrowserBridges(target: MetrePreviewTarget): {
  macAppBrowser?: MacAppBrowserBridge;
  windowsApi?: WindowsBrowserApi;
} {
  const mac = target.webkit?.messageHandlers?.laolaoBrowserWorkspace;
  return {
    macAppBrowser: mac && typeof mac.postMessage === "function" ? mac : undefined,
    windowsApi: lazyWindowsApi(target),
  };
}

/**
 * Starts immediately. Returns null when `Pinkie.metrePreview` is already owned
 * (legacy injection, or an earlier native start).
 */
export function startMetrePreview(
  target: MetrePreviewTarget,
  options: MetrePreviewBootOptions = {},
): MetrePreviewBoot | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = existing ?? {};
  if (Object.hasOwn(pinkie, "metrePreview") && pinkie.metrePreview) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  const preview = createMetrePreview({
    doc: target.document,
    win: target,
    requestAnimationFrame: (cb) => target.requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => target.cancelAnimationFrame(id),
    ...readBrowserBridges(target),
    domWatch: options.domWatch ?? DOM_WATCH_API,
  });
  pinkie.metrePreview = preview;
  preview.start();
  return {
    preview,
    dispose: () => {
      preview.dispose();
      if (pinkie.metrePreview === preview) {
        delete pinkie.metrePreview;
      }
    },
  };
}

/** Boot entry: decides at DOMContentLoaded, after every deferred injection has run. */
export function installMetrePreview(
  target: MetrePreviewTarget = globalThis as unknown as MetrePreviewTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", () => void startMetrePreview(target), { once: true });
  } else {
    startMetrePreview(target);
  }
}
