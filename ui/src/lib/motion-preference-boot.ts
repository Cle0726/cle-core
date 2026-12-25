/**
 * K6-17 motion-preference boot: native replacement for super-pinkie
 * `ui/injections/laolao-motion-preference.js`.
 *
 * One motion setting for every machine: the OS "reduce motion" flag no longer
 * overrides the app choice (Windows turns it on implicitly with "Adjust for
 * best performance"). The app default is full effects; 设置 → 减少动效
 * (`pinkie.motion.reduce.v1` = "1") turns them down. If storage is unavailable
 * or the stored value is invalid, Product keeps its full-effects default; bare
 * Control UI falls back to the OS preference. The existing
 * `prefers-reduced-motion` rules stay untouched in source and are answered
 * from the app setting instead, through the pure
 * {@link rewriteReducedMotionQuery}:
 *  - `matchMedia()` queries that mention prefers-reduced-motion;
 *  - CSS @media rules, rewritten in place, including stylesheets added later.
 *    Later sheets are seen through the shared dom-watch module (the sanctioned
 *    observer entry point, same as the injection's `Pinkie.domWatch`).
 *
 * Also keeps `html[data-pinkie-reduce-motion]` in step, tells the macOS shell
 * through `webkit.messageHandlers.pinkieMotion` and fires
 * `pinkie:motion-change` with `{ reduce }`.
 *
 * Contract preserved for not-yet-migrated readers (`laolao-power-settings`,
 * `laolao-crew`, `laolao-game-fx`, …): `window.__pinkieMotion` with
 * `{ reduce, set }`, plus the `window.Pinkie.motionPreference` alias. When a
 * legacy injection already owns `window.__pinkieMotion` this installer is
 * inert. Must run right after the night boot, before other boots.
 */
import { createObserver } from "./dom-watch/dom-watch.ts";
import { isReducedMotionQuery, rewriteReducedMotionQuery } from "./motion-preference.ts";

export const MOTION_REDUCE_STORAGE_KEY = "pinkie.motion.reduce.v1";
export const MOTION_REDUCE_ATTRIBUTE = "data-pinkie-reduce-motion";
export const MOTION_CHANGE_EVENT = "pinkie:motion-change";
const LEGACY_KEY = "__pinkieMotion";
const SHEET_SELECTOR = "style, link[rel~='stylesheet']";

export type MotionBridge = {
  readonly reduce: boolean;
  set: (value: unknown) => void;
};

type Listener = (event: Event) => void;

type MotionTarget = Record<string, unknown> & {
  document?: Document;
  localStorage?: Storage;
  matchMedia?: (query: string) => MediaQueryList;
  addEventListener?: (type: string, listener: Listener, options?: AddEventListenerOptions) => void;
  dispatchEvent?: (event: Event) => boolean;
};

/** Creates the observer that sees stylesheets added or edited later. */
export type MotionWatchFactory = (
  callback: MutationCallback,
) => { watch: (target: Node, options?: MutationObserverInit) => void } | null;

const defaultWatchFactory: MotionWatchFactory = (callback) => createObserver(callback);

/**
 * Installs the motion bridge. Returns it, or null when a legacy
 * `__pinkieMotion` already exists or there is no DOM / matchMedia.
 */
export function installMotionPreference(
  target: MotionTarget = globalThis as unknown as MotionTarget,
  watchFactory: MotionWatchFactory = defaultWatchFactory,
): MotionBridge | null {
  const doc = target.document;
  if (
    !doc?.documentElement ||
    typeof target.matchMedia !== "function" ||
    Object.hasOwn(target, LEGACY_KEY)
  ) {
    return null;
  }
  const root = doc.documentElement;
  const parserKey = Symbol.for("pinkie.motion.parser-media.v1");
  const parser = (
    target.matchMedia as typeof target.matchMedia & {
      [parserKey]?: {
        original: NonNullable<MotionTarget["matchMedia"]>;
        update: (value: boolean) => void;
      };
    }
  )[parserKey];
  const nativeMatchMedia = parser?.original ?? target.matchMedia.bind(target);
  const read = (): boolean => {
    try {
      const stored = target.localStorage?.getItem(MOTION_REDUCE_STORAGE_KEY);
      if (stored === "1" || stored === "0" || stored === null) {
        return stored === "1";
      }
    } catch {
      // The app preference cannot be read in this context.
    }
    // The Product bundle and native host mark their installed surface before
    // boot. Keep its historical app-only default while retaining the bare
    // Control UI accessibility fallback when the preference cannot be read.
    if (root.getAttribute("data-pinkie-native-glass") === "1") {
      return false;
    }
    return nativeMatchMedia("(prefers-reduced-motion: reduce)").matches;
  };
  let reduce = read();
  const resolve = (text: string): string => rewriteReducedMotionQuery(text, reduce);

  // --- matchMedia ---------------------------------------------------------
  const lists = new Set<MotionQueryList>();
  class MotionQueryList extends EventTarget {
    readonly media: string;
    onchange: ((this: MotionQueryList, event: Event) => unknown) | null = null;
    constructor(query: string) {
      super();
      this.media = query;
    }
    get matches(): boolean {
      return nativeMatchMedia(resolve(this.media)).matches;
    }
    addListener(fn: unknown): void {
      if (typeof fn === "function") {
        this.addEventListener("change", fn as Listener);
      }
    }
    removeListener(fn: unknown): void {
      if (typeof fn === "function") {
        this.removeEventListener("change", fn as Listener);
      }
    }
  }
  if (parser) {
    parser.update(reduce);
  } else {
    target.matchMedia = function matchMedia(query: string): MediaQueryList {
      const text = String(query);
      if (!isReducedMotionQuery(text)) {
        return nativeMatchMedia(text);
      }
      const list = new MotionQueryList(text);
      lists.add(list);
      return list as unknown as MediaQueryList;
    };
  }

  // --- CSS @media rules ---------------------------------------------------
  const originals = new WeakMap<CSSMediaRule, string>();
  const rewriteRules = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      if (typeof CSSMediaRule !== "undefined" && rule instanceof CSSMediaRule) {
        let original = originals.get(rule);
        if (original == null && isReducedMotionQuery(rule.media.mediaText)) {
          original = rule.media.mediaText;
          originals.set(rule, original);
        }
        if (original != null) {
          const next = resolve(original);
          if (rule.media.mediaText !== next) {
            rule.media.mediaText = next;
          }
        }
      }
      const nested = (rule as { cssRules?: CSSRuleList }).cssRules;
      if (nested) {
        rewriteRules(nested);
      }
    }
  };
  const rewriteSheet = (sheet: CSSStyleSheet | null | undefined): void => {
    try {
      if (sheet?.cssRules) {
        rewriteRules(sheet.cssRules);
      }
    } catch {
      // Cross-origin stylesheet.
    }
  };
  const rewriteAll = (): void => {
    for (const sheet of Array.from(doc.styleSheets)) {
      rewriteSheet(sheet);
    }
    for (const sheet of doc.adoptedStyleSheets ?? []) {
      rewriteSheet(sheet);
    }
  };
  const watchNode = (node: Node): void => {
    if (node.nodeType !== 1) {
      return;
    }
    const element = node as Element;
    const targets = element.matches?.(SHEET_SELECTOR)
      ? [element]
      : Array.from(element.querySelectorAll?.(SHEET_SELECTOR) ?? []);
    for (const el of targets as Array<HTMLStyleElement | HTMLLinkElement>) {
      if (el.tagName === "LINK" && !el.sheet) {
        el.addEventListener("load", () => rewriteSheet(el.sheet), { once: true });
      } else {
        rewriteSheet(el.sheet);
      }
    }
  };
  watchFactory((records) => {
    for (const record of records) {
      // A <style> whose text changed is re-parsed and loses the rewrite.
      const changed = record.target;
      const style =
        changed.nodeType === 1
          ? (changed as Element).closest?.("style")
          : changed.parentElement?.closest?.("style");
      if (style) {
        rewriteSheet((style as HTMLStyleElement).sheet);
      }
      record.addedNodes.forEach(watchNode);
    }
  })?.watch(root, { childList: true, characterData: true });
  doc.querySelectorAll(SHEET_SELECTOR).forEach(watchNode);
  // Adopted/constructable stylesheets have no style or link node. Scan the
  // complete CSSOM immediately, not just at DOMContentLoaded or window.load.
  rewriteAll();
  doc.addEventListener("DOMContentLoaded", rewriteAll, { once: true });
  target.addEventListener?.("load", rewriteAll, { once: true });

  // --- the setting --------------------------------------------------------
  const tellShell = (): void => {
    try {
      (
        target as {
          webkit?: { messageHandlers?: Record<string, { postMessage?: (m: unknown) => void }> };
        }
      ).webkit?.messageHandlers?.pinkieMotion?.postMessage?.({ reduce });
    } catch {
      // Not running inside the macOS shell.
    }
  };
  const apply = (value: unknown): void => {
    const next = Boolean(value);
    if (next === reduce) {
      return;
    }
    const before = new Map([...lists].map((list) => [list, list.matches] as const));
    reduce = next;
    root.toggleAttribute(MOTION_REDUCE_ATTRIBUTE, reduce);
    rewriteAll();
    parser?.update(reduce);
    for (const [list, was] of before) {
      if (list.matches === was) {
        continue;
      }
      const event = new Event("change");
      Object.defineProperties(event, {
        matches: { value: list.matches },
        media: { value: list.media },
      });
      list.onchange?.(event);
      list.dispatchEvent(event);
    }
    tellShell();
    target.dispatchEvent?.(new CustomEvent(MOTION_CHANGE_EVENT, { detail: { reduce } }));
  };
  root.toggleAttribute(MOTION_REDUCE_ATTRIBUTE, reduce);
  tellShell();
  target.addEventListener?.("storage", (event) => {
    if ((event as StorageEvent).key === MOTION_REDUCE_STORAGE_KEY) {
      apply(read());
    }
  });

  const bridge: MotionBridge = Object.freeze({
    get reduce() {
      return reduce;
    },
    set(value: unknown) {
      try {
        target.localStorage?.setItem(MOTION_REDUCE_STORAGE_KEY, value ? "1" : "0");
      } catch {
        // Storage unavailable; still apply for this page.
      }
      apply(value);
    },
  });
  Object.defineProperty(target, LEGACY_KEY, {
    value: bridge,
    writable: false,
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
    if (!Object.hasOwn(pinkie, "motionPreference")) {
      Object.defineProperty(pinkie, "motionPreference", {
        value: bridge,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return bridge;
}
