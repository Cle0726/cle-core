import { createObserver } from "../dom-watch/dom-watch.ts";
import metreCss from "../../styles/skin-metre.css?inline";

const STYLE_SELECTOR = 'style[data-cle-skin="metre"]';
const LEGACY_BASENAME = "laolao-metre-skin.css";

export type MetreSkinStylesController = {
  sync: () => void;
  dispose: () => void;
};

const installed = new WeakMap<Document, MetreSkinStylesController>();

function stylesheetPath(link: HTMLLinkElement): string {
  const href = link.getAttribute("href");
  if (!href) {
    return "";
  }
  try {
    return new URL(href, link.ownerDocument.baseURI).pathname;
  } catch {
    return "";
  }
}

function hasActiveLegacyStylesheet(doc: Document, win: Window): boolean {
  return Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')).some(
    (link) => {
      if (
        stylesheetPath(link).split("/").at(-1) !== LEGACY_BASENAME ||
        link.disabled ||
        link.sheet?.disabled ||
        link.hasAttribute("data-pinkie-parked")
      ) {
        return false;
      }
      const media = link.media.trim();
      if (!media) {
        return true;
      }
      if (media.toLowerCase() === "not all") {
        return false;
      }
      return typeof win.matchMedia !== "function" || win.matchMedia(media).matches;
    },
  );
}

/** Native CSS is a fallback, not a second copy of an active Product stylesheet.
 * Keep the link's own controller as the sole owner of disabled/parked state.
 */
export function installMetreSkinStyles(
  target: Window = globalThis as unknown as Window,
): MetreSkinStylesController | null {
  const doc = target.document;
  if (!doc?.head || !doc.documentElement) {
    return null;
  }
  const previous = installed.get(doc);
  if (previous) {
    previous.sync();
    return previous;
  }

  const style = doc.querySelector<HTMLStyleElement>(STYLE_SELECTOR) ?? doc.createElement("style");
  style.setAttribute("data-cle-skin", "metre");
  style.textContent = metreCss;
  let disposed = false;
  let parkTimer: number | undefined;

  // Keep the sheet in cascade order, but don't match thousands of Metre
  // selectors against every streamed chat fragment in unrelated modes.
  const syncMedia = () => {
    const mode = doc.documentElement.dataset.laolaoMode;
    const pending = doc.documentElement.dataset.laolaoModePending;
    if (!mode || mode === "metre" || pending === "metre") {
      target.clearTimeout(parkTimer);
      parkTimer = undefined;
      if (style.media) {
        style.removeAttribute("media");
      }
    } else if (!style.isConnected) {
      style.media = "not all";
    } else if (!style.media && parkTimer === undefined) {
      // Let outgoing board and flying-note animations finish first.
      parkTimer = target.setTimeout(() => {
        parkTimer = undefined;
        const current = doc.documentElement.dataset.laolaoMode;
        const currentPending = doc.documentElement.dataset.laolaoModePending;
        if (!disposed && current && current !== "metre" && currentPending !== "metre") {
          style.media = "not all";
        }
      }, 2000);
    }
  };
  const sync = (): void => {
    if (disposed) {
      return;
    }
    if (hasActiveLegacyStylesheet(doc, target)) {
      style.remove();
      return;
    }
    syncMedia();
    const nativeEntry = Array.from(
      doc.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'),
    ).find((link) => /\/assets\/index(?:-[\w-]+)?\.css$/.test(stylesheetPath(link)));
    // Keep the original bundled CSS position between Product's prelude and
    // its later stylesheets. The static native platform sheet's font rules
    // cannot outrank the more specific Metre rules.
    if (nativeEntry) {
      if (nativeEntry.nextSibling !== style) {
        doc.head.insertBefore(style, nativeEntry.nextSibling);
      }
    } else if (!style.isConnected) {
      doc.head.append(style);
    }
  };

  const win = target as Window & typeof globalThis;
  const env = { doc, MutationObserverCtor: win.MutationObserver };
  // Never observe document.body / chat-thread streaming mutations: only watch
  // <head> for stylesheet changes and <html> attributes for mode switches.
  const headObserver =
    typeof win.MutationObserver === "function"
      ? createObserver((records) => {
          if (
            records.some((record) => {
              if (record.type === "attributes") {
                return record.target.nodeName === "LINK";
              }
              return (
                record.target === doc.head ||
                [...record.addedNodes, ...record.removedNodes].some(
                  (node) => node === style || node.nodeName === "LINK",
                )
              );
            })
          ) {
            sync();
          }
        }, env)
      : null;
  headObserver?.observe(doc.head, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href", "rel", "disabled", "media", "data-pinkie-parked"],
  });
  const rootObserver =
    typeof win.MutationObserver === "function" ? createObserver(() => sync(), env) : null;
  rootObserver?.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: ["data-laolao-mode", "data-laolao-mode-pending"],
  });
  target.addEventListener("laolao:modechange", sync);
  target.addEventListener("pageshow", sync);
  target.addEventListener("resize", sync);
  // A link can finish loading after the boot's synchronous owner check.
  const onLinkLoad = (event: Event): void => {
    if ((event.target as Node | null)?.nodeName === "LINK") {
      sync();
    }
  };
  doc.addEventListener("load", onLinkLoad, true);

  const controller: MetreSkinStylesController = {
    sync,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      target.clearTimeout(parkTimer);
      headObserver?.disconnect();
      rootObserver?.disconnect();
      target.removeEventListener("laolao:modechange", sync);
      target.removeEventListener("pageshow", sync);
      target.removeEventListener("resize", sync);
      doc.removeEventListener("load", onLinkLoad, true);
      style.remove();
      installed.delete(doc);
    },
  };
  installed.set(doc, controller);
  sync();
  return controller;
}
