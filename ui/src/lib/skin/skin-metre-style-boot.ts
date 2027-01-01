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
    if (!mode || mode === "metre") {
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
        if (!disposed && current && current !== "metre") {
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
    // Keep the original bundled CSS position between Product's prelude and
    // its later stylesheets. The static native platform sheet's font rules
    // cannot outrank the more specific Metre rules.
    const nativeEntry = Array.from(
      doc.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'),
    ).find((link) => /\/assets\/index(?:-[\w-]+)?\.css$/.test(stylesheetPath(link)));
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
  const observer =
    typeof win.MutationObserver === "function"
      ? createObserver((records) => {
          if (
            records.some((record) => {
              if (record.type === "attributes") {
                return record.target === doc.documentElement || record.target.nodeName === "LINK";
              }
              if (record.target === doc.head) {
                return true;
              }
              return [...record.addedNodes, ...record.removedNodes].some((node) => {
                if (node === style || node.nodeName === "LINK") {
                  return true;
                }
                return (
                  node.nodeType === 1 &&
                  Boolean((node as Element).querySelector('link[rel~="stylesheet"]'))
                );
              });
            })
          ) {
            sync();
          }
        }, env)
      : null;
  observer?.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href", "rel", "disabled", "media", "data-pinkie-parked", "data-laolao-mode"],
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
      observer?.disconnect();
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
