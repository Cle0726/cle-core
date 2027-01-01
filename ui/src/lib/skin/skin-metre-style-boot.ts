import { createObserver } from "../dom-watch/dom-watch.ts";
import metreCss from "../../styles/skin-metre.css?inline";

const STYLE_SELECTOR = 'style[data-cle-skin="metre"]';
const LEGACY_BASENAME = "laolao-metre-skin.css";

type ParkedBucket = "metre" | "learning";

const METRE_SELECTOR_RE =
  /\[data-laolao-mode=["']metre["']\]|\.(?:pk-metre-|pk-mb-|pk-ml-|pk-eng-|pk-bs-|pk-mread\b|pk-stash\b|pk-mout\b)/;
const LEARNING_SELECTOR_RE =
  /\[data-laolao-mode=["']learning["']\]|#pinkie-study-desk\b|\.(?:pinkie-library\b|pinkie-reader\b|pk-drill\b|pk-done\b|pk-stick\b|pk-award\b|pk-awards\b|pk-study-|pkg-|pkb-|lesson-bar\b|pk-tonight\b|study-desk|study-game)/;

function splitSelectorList(selectorText: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i];
    if (quote) {
      if (ch === "\\" && i + 1 < selectorText.length) {
        i += 1;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      parts.push(selectorText.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = selectorText.slice(start).trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
}

function stripNegations(selectorPart: string): string {
  // Remove `:not(...)` sub-expressions so selectors like
  // `:where(html:not([data-laolao-mode="metre"])) .laolao-mode-button__fx-star`
  // are never misclassified as Metre-only or Learning-only rules.
  let out = "";
  let i = 0;
  while (i < selectorPart.length) {
    if (
      selectorPart.charCodeAt(i) === 58 /* : */ &&
      selectorPart.slice(i, i + 5).toLowerCase() === ":not("
    ) {
      let depth = 1;
      let quote = "";
      i += 5;
      while (i < selectorPart.length && depth > 0) {
        const ch = selectorPart[i];
        if (quote) {
          if (ch === "\\" && i + 1 < selectorPart.length) {
            i += 2;
            continue;
          }
          if (ch === quote) {
            quote = "";
          }
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "(") {
          depth += 1;
        } else if (ch === ")") {
          depth -= 1;
        }
        i += 1;
      }
      continue;
    }
    out += selectorPart[i];
    i += 1;
  }
  return out;
}

function classifySelectorText(selectorText: string): ParkedBucket | null {
  const parts = splitSelectorList(selectorText);
  if (!parts.length) {
    return null;
  }
  let bucket: ParkedBucket | null = null;
  for (const part of parts) {
    const positive = stripNegations(part);
    const isMetre = METRE_SELECTOR_RE.test(positive);
    const isLearning = LEARNING_SELECTOR_RE.test(positive);
    // Skip ambiguous selectors that match both or neither mode.
    if (isMetre === isLearning) {
      return null;
    }
    const next: ParkedBucket = isMetre ? "metre" : "learning";
    if (bucket && bucket !== next) {
      return null;
    }
    bucket = next;
  }
  return bucket;
}

function classifyCssRule(rule: CSSRule): ParkedBucket | null {
  const styleRule = rule as CSSStyleRule;
  if (typeof styleRule.selectorText === "string") {
    return classifySelectorText(styleRule.selectorText);
  }
  const grouping = rule as CSSGroupingRule & { media?: MediaList };
  if (grouping.media && grouping.cssRules && grouping.cssRules.length > 0) {
    let bucket: ParkedBucket | null = null;
    for (const child of Array.from(grouping.cssRules)) {
      const childBucket = classifyCssRule(child);
      if (!childBucket || (bucket && bucket !== childBucket)) {
        return null;
      }
      bucket = childBucket;
    }
    return bucket;
  }
  return null;
}

const partitionedSheets = new WeakSet<CSSStyleSheet>();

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
  const bucketStyles = new Map<ParkedBucket, HTMLStyleElement>();
  const bucketTimers = new Map<ParkedBucket, number>();
  let disposed = false;
  let parkTimer: number | undefined;

  const isBucketWanted = (bucket: ParkedBucket): boolean => {
    const mode = doc.documentElement.dataset.laolaoMode;
    const pending = doc.documentElement.dataset.laolaoModePending;
    if (!mode || mode === bucket || pending === bucket) {
      return true;
    }
    if (
      bucket === "learning" &&
      Boolean(doc.querySelector("#pinkie-study-desk, .pinkie-library, .pinkie-reader"))
    ) {
      return true;
    }
    return false;
  };

  const syncBucketMedia = (bucket: ParkedBucket, el: HTMLStyleElement): void => {
    const existingTimer = bucketTimers.get(bucket);
    if (isBucketWanted(bucket)) {
      if (existingTimer !== undefined) {
        target.clearTimeout(existingTimer);
        bucketTimers.delete(bucket);
      }
      if (el.media) {
        el.removeAttribute("media");
      }
      return;
    }
    if (!el.isConnected) {
      el.media = "not all";
    } else if (!el.media && existingTimer === undefined) {
      const timerId = target.setTimeout(() => {
        bucketTimers.delete(bucket);
        if (!disposed && !isBucketWanted(bucket)) {
          el.media = "not all";
        }
      }, 2000);
      bucketTimers.set(bucket, timerId);
    }
  };

  const partitionBundledSheet = (nativeEntry: HTMLLinkElement | undefined): void => {
    const sheet = nativeEntry?.sheet;
    if (!sheet || partitionedSheets.has(sheet)) {
      return;
    }
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return;
    }
    if (!rules || rules.length === 0) {
      return;
    }
    partitionedSheets.add(sheet);
    const extracted: Record<ParkedBucket, string[]> = { metre: [], learning: [] };
    const deleteIndices: number[] = [];
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      const bucket = classifyCssRule(rule);
      if (bucket) {
        extracted[bucket].push(rule.cssText);
        deleteIndices.push(i);
      }
    }
    if (!deleteIndices.length) {
      return;
    }
    // Delete from the tail so earlier indices stay valid.
    for (let i = deleteIndices.length - 1; i >= 0; i -= 1) {
      try {
        sheet.deleteRule(deleteIndices[i]);
      } catch {
        // Leave undeletable rules intact.
      }
    }
    for (const bucket of ["metre", "learning"] as const) {
      if (!extracted[bucket].length) {
        continue;
      }
      const selector = `style[data-cle-skin-parked="${bucket}"]`;
      const el = doc.querySelector<HTMLStyleElement>(selector) ?? doc.createElement("style");
      el.setAttribute("data-cle-skin-parked", bucket);
      el.textContent = extracted[bucket].join("\n");
      bucketStyles.set(bucket, el);
      syncBucketMedia(bucket, el);
      // Place immediately after the bundled CSS link (and before skin-metre.css)
      // so cascade priority matches the original bundled sheet.
      if (nativeEntry && el.parentNode !== doc.head) {
        doc.head.insertBefore(el, nativeEntry.nextSibling);
      }
    }
  };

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
    for (const [bucket, el] of bucketStyles) {
      syncBucketMedia(bucket, el);
    }
  };
  const sync = (): void => {
    if (disposed) {
      return;
    }
    const nativeEntry = Array.from(
      doc.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'),
    ).find((link) => /\/assets\/index(?:-[\w-]+)?\.css$/.test(stylesheetPath(link)));
    partitionBundledSheet(nativeEntry);
    for (const [bucket, el] of bucketStyles) {
      syncBucketMedia(bucket, el);
    }
    if (hasActiveLegacyStylesheet(doc, target)) {
      style.remove();
      return;
    }
    syncMedia();
    // Keep the original bundled CSS position between Product's prelude and
    // its later stylesheets. The static native platform sheet's font rules
    // cannot outrank the more specific Metre rules.
    const anchor = bucketStyles.get("learning") ?? bucketStyles.get("metre") ?? nativeEntry;
    if (anchor) {
      if (anchor.nextSibling !== style) {
        doc.head.insertBefore(style, anchor.nextSibling);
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
      for (const timerId of bucketTimers.values()) {
        target.clearTimeout(timerId);
      }
      bucketTimers.clear();
      headObserver?.disconnect();
      rootObserver?.disconnect();
      target.removeEventListener("laolao:modechange", sync);
      target.removeEventListener("pageshow", sync);
      target.removeEventListener("resize", sync);
      doc.removeEventListener("load", onLinkLoad, true);
      style.remove();
      for (const el of bucketStyles.values()) {
        el.remove();
      }
      bucketStyles.clear();
      installed.delete(doc);
    },
  };
  installed.set(doc, controller);
  sync();
  return controller;
}
