/* @vitest-environment jsdom */

// K6 metre-home boot: wiring of laolao-metre-home.js onto the typed module.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAllMetrePrompts } from "../metre-prompts/metre-prompts.ts";
import { installMetreHome } from "./metre-home-boot.ts";
import { stripMarks, type MetreHome } from "./metre-home.ts";

const LEGACY_KEY = "__pinkieMetreHome";
let home: MetreHome | null = null;

type Watched = { callback: MutationCallback; target: Node; options?: MutationObserverInit };

function makeTarget(extra: Record<string, unknown> = {}) {
  const watched: Watched[] = [];
  const disconnect = vi.fn();
  const target: Record<string, unknown> = {
    document,
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    location: { href: "https://example.test/chat?session=agent:metre:abc", pathname: "/chat" },
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    __pinkieMotion: { reduce: true },
    Pinkie: {
      domWatch: {
        createObserver: (callback: MutationCallback) => ({
          watch: (node: Node, options?: MutationObserverInit) =>
            watched.push({ callback, target: node, options }),
          disconnect,
        }),
      },
    },
    ...extra,
  };
  return { target, watched, disconnect };
}

function mountWelcome(): HTMLElement {
  const welcome = document.createElement("div");
  welcome.className = "agent-chat__welcome";
  Object.defineProperty(welcome, "getClientRects", { value: () => [{ width: 10, height: 10 }] });
  document.body.append(welcome);
  return welcome;
}

const box = () => document.querySelector<HTMLElement>(".pk-metre-prompt");

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<main class="content"></main>';
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  window.sessionStorage.setItem("laolao:startup-home-seen", "1");
});

afterEach(() => {
  home?.destroy();
  home = null;
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-metre-enter");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("installMetreHome", () => {
  it("is inert without a document or when the legacy injection owns the guard", () => {
    expect(installMetreHome({})).toBeNull();
    const legacy = { show: () => {} };
    const { target, watched } = makeTarget({ [LEGACY_KEY]: legacy });
    expect(installMetreHome(target)).toBeNull();
    expect(target[LEGACY_KEY]).toBe(legacy);
    expect(watched).toHaveLength(0);
  });

  it.each([undefined, null, false, 0, ""])(
    "does not mistake a falsy compatibility slot (%s) for a mounted owner",
    (slot) => {
      mountWelcome();
      const { target, watched } = makeTarget({ [LEGACY_KEY]: slot });
      home = installMetreHome(target);
      expect(home).not.toBeNull();
      expect(target[LEGACY_KEY]).toBe(home);
      expect(watched).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(box()).not.toBeNull();
      expect(installMetreHome(target)).toBeNull();
      expect(watched).toHaveLength(1);
    },
  );

  it("leaves a locked compatibility slot untouched instead of throwing", () => {
    const { target, watched } = makeTarget();
    Object.defineProperty(target, LEGACY_KEY, { value: null, configurable: false });
    expect(installMetreHome(target)).toBeNull();
    expect(target[LEGACY_KEY]).toBeNull();
    expect(watched).toHaveLength(0);
  });

  it("publishes the complete legacy homeEnv prompt surface while preserving live-line policy", () => {
    const { target } = makeTarget();
    home = installMetreHome(target);
    const legacy = target[LEGACY_KEY] as MetreHome;
    for (const member of [
      "intervalFor",
      "weightsFor",
      "bucketOf",
      "personalize",
      "pickPrompt",
      "eggCandidates",
      "shouldEgg",
      "pickEgg",
      "tokens",
      "charDelay",
      "allPrompts",
      "stripMarks",
      "dropGlosses",
      "withName",
      "show",
    ] as const) {
      expect(typeof legacy[member]).toBe("function");
    }
    expect(legacy.EGG_SHARE).toBe(0.3);
    expect(legacy.current).toBeNull();
    const day = {
      festivals: [{ name: "国庆节", kind: "big" }],
      holiday: "国庆节",
      term: "立冬",
      season: "winter",
      recent: { category: "open", text: "表单[[校验]]", folderName: "site" },
    };
    const eggs = legacy.eggCandidates({
      today: day,
      now: new Date(2026, 9, 1, 10).getTime(),
      name: "C.le.",
    });
    // Server-written lines still lead at runtime; the fallback keeps the data-backed legacy candidates.
    expect(eggs.map((egg) => egg.type)).toEqual(["greeting", "festival", "term", "memory"]);
    expect(eggs[3].text).toContain("「[[表单校验]]」");
    expect(
      legacy
        .tokens(eggs[3].text)
        .filter((token) => token.kw)
        .map((token) => token.ch)
        .join(""),
    ).toBe("表单校验");
  });

  it("publishes the run-once guard the injection checks, non-writable", () => {
    const { target } = makeTarget();
    home = installMetreHome(target);
    expect(home).not.toBeNull();
    const slot = Object.getOwnPropertyDescriptor(target, LEGACY_KEY);
    expect(slot?.value).toBe(home);
    expect(slot?.writable).toBe(false);
  });

  it("watches <html> through the shared domWatch observer with the injection's filter", () => {
    const { target, watched } = makeTarget();
    home = installMetreHome(target);
    expect(watched).toHaveLength(1);
    expect(watched[0].target).toBe(document.documentElement);
    expect(watched[0].options).toMatchObject({ childList: true, attributes: true });
    expect(watched[0].options?.attributeFilter).toEqual(
      expect.arrayContaining(["class", "data-laolao-mode", "data-laolao-startup-home"]),
    );
  });

  it("shows a line from the typed prompt bank in the visible Metre welcome", () => {
    const welcome = mountWelcome();
    const { target } = makeTarget();
    home = installMetreHome(target);
    vi.advanceTimersByTime(1);
    expect(welcome.contains(box())).toBe(true);
    expect(home?.current?.kind).toBe("prompt");
    const bank = new Set(listAllMetrePrompts().map((entry) => stripMarks(entry.text)));
    expect(bank.has(stripMarks(home?.current?.key ?? ""))).toBe(true);
  });

  it("removes the line when the observer reports a switch away from Metre", () => {
    mountWelcome();
    const { target, watched } = makeTarget();
    home = installMetreHome(target);
    vi.advanceTimersByTime(1);
    expect(box()).not.toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    watched[0].callback(
      [
        {
          type: "attributes",
          target: document.documentElement,
          attributeName: "data-laolao-mode",
        } as unknown as MutationRecord,
      ],
      {} as MutationObserver,
    );
    vi.advanceTimersByTime(1);
    expect(box()).toBeNull();
  });

  it("asks pinkie.metre.today through the sidebar's gwRequest with a 6s timeout", async () => {
    mountWelcome();
    const gwRequest = vi.fn(async () => ({ ok: true }));
    const { target } = makeTarget({ __laolaoSidebar: { gwRequest } });
    home = installMetreHome(target);
    vi.advanceTimersByTime(1);
    await Promise.resolve();
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.metre.today",
      { sessionKey: "agent:metre:abc" },
      6000,
    );
  });

  it("still shows a line when the sidebar bridge is missing (rpc rejects offline)", async () => {
    mountWelcome();
    const { target } = makeTarget();
    home = installMetreHome(target);
    vi.advanceTimersByTime(1);
    await expect(home!.refreshToday()).resolves.toBeUndefined();
    expect(box()).not.toBeNull();
  });

  it("reads window.PinkieMetreStage at call time, not at install", () => {
    const { target } = makeTarget({ __pinkieMotion: { reduce: false } });
    home = installMetreHome(target);
    const turn = vi.fn();
    target.PinkieMetreStage = { turn };
    home?.onSwitch();
    expect(turn).toHaveBeenCalledTimes(1);
  });

  it("honours window.__pinkieMotion.reduce like the injection", () => {
    const { target } = makeTarget({ __pinkieMotion: { reduce: true } });
    home = installMetreHome(target);
    const turn = vi.fn();
    target.PinkieMetreStage = { turn };
    home?.onSwitch();
    expect(turn).not.toHaveBeenCalled();
  });

  it("detaches the shared observer on destroy", () => {
    const { target, disconnect } = makeTarget();
    home = installMetreHome(target);
    home?.destroy();
    home = null;
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
