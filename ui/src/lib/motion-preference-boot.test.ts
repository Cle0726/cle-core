/* @vitest-environment jsdom */

// K6-17 motion-preference boot: native replacement for laolao-motion-preference.js.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMotionPreference,
  MOTION_CHANGE_EVENT,
  MOTION_REDUCE_ATTRIBUTE,
  MOTION_REDUCE_STORAGE_KEY,
  type MotionWatchFactory,
} from "./motion-preference-boot.ts";
import { REDUCED_MOTION_ALWAYS, REDUCED_MOTION_NEVER } from "./motion-preference.ts";

const LEGACY_KEY = "__pinkieMotion";

type Harness = {
  target: Record<string, unknown>;
  events: EventTarget;
  storage: Map<string, string>;
  nativeMatchMedia: ReturnType<typeof vi.fn>;
  observed: MutationCallback[];
  watchFactory: MotionWatchFactory;
};

/** OS reduce-motion is ON in this fake, to prove the app setting wins. */
function makeHarness(stored?: string): Harness {
  const storage = new Map<string, string>();
  if (stored !== undefined) {
    storage.set(MOTION_REDUCE_STORAGE_KEY, stored);
  }
  const events = new EventTarget();
  const nativeMatchMedia = vi.fn((query: string) => ({
    media: query,
    matches: query.includes("prefers-reduced-motion: reduce") || query.includes("min-width: 0px"),
  }));
  const observed: MutationCallback[] = [];
  const watchFactory: MotionWatchFactory = (callback) => {
    observed.push(callback);
    return { watch: () => undefined };
  };
  const target: Record<string, unknown> = {
    document,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    matchMedia: nativeMatchMedia,
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  };
  return { target, events, storage, nativeMatchMedia, observed, watchFactory };
}

function install(h: Harness) {
  return installMotionPreference(h.target, h.watchFactory);
}

function matchMediaOf(h: Harness): (query: string) => MediaQueryList {
  return h.target.matchMedia as (query: string) => MediaQueryList;
}

function addStyle(css: string): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  return style;
}

function mediaTextOf(style: HTMLStyleElement): string {
  return (style.sheet!.cssRules[0] as CSSMediaRule).media.mediaText;
}

afterEach(() => {
  document.head.replaceChildren();
  document.documentElement.removeAttribute(MOTION_REDUCE_ATTRIBUTE);
  document.documentElement.removeAttribute("data-pinkie-native-glass");
});

describe("installMotionPreference", () => {
  it("is inert when a legacy injection already owns __pinkieMotion", () => {
    const h = makeHarness();
    const legacy = Object.freeze({ reduce: true, set: () => undefined });
    h.target[LEGACY_KEY] = legacy;
    expect(install(h)).toBeNull();
    expect(h.target[LEGACY_KEY]).toBe(legacy);
    expect(h.target.matchMedia).toBe(h.nativeMatchMedia);
    expect(h.observed).toHaveLength(0);
  });

  it("gives full effects by default even when the OS asks to reduce motion", () => {
    const h = makeHarness();
    const bridge = install(h)!;
    expect(bridge.reduce).toBe(false);
    expect(document.documentElement.hasAttribute(MOTION_REDUCE_ATTRIBUTE)).toBe(false);
    expect(matchMediaOf(h)("(prefers-reduced-motion: reduce)").matches).toBe(false);
    expect(matchMediaOf(h)("(prefers-reduced-motion: no-preference)").matches).toBe(true);
  });

  it("packaged Product defaults to full effects for an invalid saved value", () => {
    document.documentElement.setAttribute("data-pinkie-native-glass", "1");
    const h = makeHarness("invalid");
    const bridge = install(h)!;
    expect(bridge.reduce).toBe(false);
    expect(document.documentElement.hasAttribute(MOTION_REDUCE_ATTRIBUTE)).toBe(false);
    expect(matchMediaOf(h)("(prefers-reduced-motion: reduce)").matches).toBe(false);
  });

  it("packaged Product defaults to full effects if storage is inaccessible and still applies explicit changes", () => {
    document.documentElement.setAttribute("data-pinkie-native-glass", "1");
    const h = makeHarness();
    h.target.localStorage = {
      getItem: () => {
        throw new Error("storage unavailable");
      },
      setItem: () => {
        throw new Error("storage unavailable");
      },
    };
    const bridge = install(h)!;
    expect(bridge.reduce).toBe(false);
    bridge.set(true);
    expect(bridge.reduce).toBe(true);
    expect(matchMediaOf(h)("(prefers-reduced-motion: reduce)").matches).toBe(true);
    bridge.set(false);
    expect(bridge.reduce).toBe(false);
    expect(matchMediaOf(h)("(prefers-reduced-motion: reduce)").matches).toBe(false);
  });

  it("keeps the bare Control UI OS fallback for an invalid value", () => {
    const h = makeHarness("invalid");
    const bridge = install(h)!;
    expect(bridge.reduce).toBe(true);
    expect(matchMediaOf(h)("(prefers-reduced-motion: reduce)").matches).toBe(true);
  });

  it("follows the saved app setting", () => {
    const h = makeHarness("1");
    const bridge = install(h)!;
    expect(bridge.reduce).toBe(true);
    expect(document.documentElement.hasAttribute(MOTION_REDUCE_ATTRIBUTE)).toBe(true);
    expect(matchMediaOf(h)("(prefers-reduced-motion)").matches).toBe(true);
  });

  it("passes unrelated queries straight to the native matchMedia", () => {
    const h = makeHarness();
    install(h);
    const list = matchMediaOf(h)("(prefers-color-scheme: dark)");
    expect(h.nativeMatchMedia).toHaveBeenLastCalledWith("(prefers-color-scheme: dark)");
    expect(list.media).toBe("(prefers-color-scheme: dark)");
  });

  it("set() saves, flips the attribute, notifies lists, the page and the shell", () => {
    const h = makeHarness();
    const postMessage = vi.fn();
    h.target.webkit = { messageHandlers: { pinkieMotion: { postMessage } } };
    const bridge = install(h)!;
    expect(postMessage).toHaveBeenLastCalledWith({ reduce: false });

    const list = matchMediaOf(h)("(prefers-reduced-motion: reduce)");
    const onchange = vi.fn();
    const listener = vi.fn();
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- asserts the legacy onchange contract
    list.onchange = onchange;
    list.addListener(listener);
    const pageEvents: unknown[] = [];
    h.events.addEventListener(MOTION_CHANGE_EVENT, (event) =>
      pageEvents.push((event as CustomEvent).detail),
    );

    bridge.set(true);
    expect(h.storage.get(MOTION_REDUCE_STORAGE_KEY)).toBe("1");
    expect(bridge.reduce).toBe(true);
    expect(document.documentElement.hasAttribute(MOTION_REDUCE_ATTRIBUTE)).toBe(true);
    expect(list.matches).toBe(true);
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as MediaQueryListEvent).matches).toBe(true);
    expect(pageEvents).toEqual([{ reduce: true }]);
    expect(postMessage).toHaveBeenLastCalledWith({ reduce: true });

    list.removeListener(listener);
    bridge.set(false);
    expect(h.storage.get(MOTION_REDUCE_STORAGE_KEY)).toBe("0");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(onchange).toHaveBeenCalledTimes(2);
  });

  it("does not notify a list whose answer did not change", () => {
    const h = makeHarness();
    const bridge = install(h)!;
    const list = matchMediaOf(h)("(prefers-reduced-motion: reduce)");
    const onchange = vi.fn();
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- asserts the legacy onchange contract
    list.onchange = onchange;
    bridge.set(false);
    expect(onchange).not.toHaveBeenCalled();
  });

  it("does not repeat page or shell notifications when the app preference has not changed", () => {
    const h = makeHarness();
    const postMessage = vi.fn();
    h.target.webkit = { messageHandlers: { pinkieMotion: { postMessage } } };
    const bridge = install(h)!;
    const pageEvents = vi.fn();
    h.events.addEventListener(MOTION_CHANGE_EVENT, pageEvents);
    const list = matchMediaOf(h)("(prefers-reduced-motion: reduce)");
    const listEvents = vi.fn();
    list.addListener(listEvents);

    bridge.set(false);
    expect(h.storage.get(MOTION_REDUCE_STORAGE_KEY)).toBe("0");
    h.events.dispatchEvent(new StorageEvent("storage", { key: MOTION_REDUCE_STORAGE_KEY }));
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(pageEvents).not.toHaveBeenCalled();
    expect(listEvents).not.toHaveBeenCalled();

    bridge.set(true);
    bridge.set(true);
    h.events.dispatchEvent(new StorageEvent("storage", { key: MOTION_REDUCE_STORAGE_KEY }));
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(pageEvents).toHaveBeenCalledTimes(1);
    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(list.matches).toBe(true);
  });

  it("rewrites existing CSS @media rules and keeps them in step with the setting", () => {
    const style = addStyle("@media (prefers-reduced-motion: reduce) { .a { color: red; } }");
    const h = makeHarness();
    const bridge = install(h)!;
    expect(mediaTextOf(style)).toBe(REDUCED_MOTION_NEVER);
    bridge.set(true);
    expect(mediaTextOf(style)).toBe(REDUCED_MOTION_ALWAYS);
    bridge.set(false);
    expect(mediaTextOf(style)).toBe(REDUCED_MOTION_NEVER);
  });

  it("rewrites already-adopted constructable sheets immediately when the native module starts", () => {
    const sheet = new CSSStyleSheet();
    sheet.insertRule("@media (prefers-reduced-motion: reduce) { .a { color: red; } }");
    const previous = Object.getOwnPropertyDescriptor(document, "adoptedStyleSheets");
    Object.defineProperty(document, "adoptedStyleSheets", { configurable: true, value: [sheet] });
    try {
      const bridge = install(makeHarness())!;
      const rule = sheet.cssRules[0] as CSSMediaRule;
      expect(rule.media.mediaText).toBe(REDUCED_MOTION_NEVER);
      bridge.set(true);
      expect(rule.media.mediaText).toBe(REDUCED_MOTION_ALWAYS);
    } finally {
      if (previous) {
        Object.defineProperty(document, "adoptedStyleSheets", previous);
      } else {
        Reflect.deleteProperty(document, "adoptedStyleSheets");
      }
    }
  });

  it("leaves unrelated @media rules alone", () => {
    const style = addStyle("@media (min-width: 600px) { .a { color: red; } }");
    install(makeHarness());
    expect(mediaTextOf(style)).toBe("(min-width: 600px)");
  });

  it("rewrites stylesheets added after boot", () => {
    const h = makeHarness("1");
    install(h);
    expect(h.observed).toHaveLength(1);
    const style = addStyle("@media (prefers-reduced-motion: no-preference) { .a { color: red; } }");
    h.observed[0](
      [
        {
          target: document.head,
          addedNodes: [style] as unknown as NodeList,
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    );
    expect(mediaTextOf(style)).toBe(REDUCED_MOTION_NEVER);
  });

  it("re-applies when another window changes the setting", () => {
    const h = makeHarness();
    const bridge = install(h)!;
    h.storage.set(MOTION_REDUCE_STORAGE_KEY, "1");
    h.events.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    expect(bridge.reduce).toBe(false);
    h.events.dispatchEvent(new StorageEvent("storage", { key: MOTION_REDUCE_STORAGE_KEY }));
    expect(bridge.reduce).toBe(true);
    expect(document.documentElement.hasAttribute(MOTION_REDUCE_ATTRIBUTE)).toBe(true);
  });

  it("publishes a frozen bridge on __pinkieMotion and Pinkie.motionPreference", () => {
    const h = makeHarness();
    const existing = { night: {} };
    h.target.Pinkie = existing;
    const bridge = install(h)!;
    expect(h.target[LEGACY_KEY]).toBe(bridge);
    expect(h.target.Pinkie).toBe(existing);
    expect((existing as Record<string, unknown>).motionPreference).toBe(bridge);
    expect(Object.isFrozen(bridge)).toBe(true);
  });

  it("returns null without a document or matchMedia", () => {
    expect(installMotionPreference({}, () => null)).toBeNull();
    expect(installMotionPreference({ document }, () => null)).toBeNull();
  });
});
