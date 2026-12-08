/* @vitest-environment jsdom */

// K6 metre-suggest boot: Pinkie.metreSuggest publishing and live wiring through the real DOM.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreSuggest } from "./metre-suggest-boot.ts";
import { KEY } from "./metre-suggest.ts";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

type PaneState = Record<string, unknown>;

function makeTarget(extra: Record<string, unknown> = {}) {
  const bus = new EventTarget();
  const store = new Map<string, string>();
  const target: Record<string, unknown> = {
    document,
    addEventListener: bus.addEventListener.bind(bus),
    removeEventListener: bus.removeEventListener.bind(bus),
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    ...extra,
  };
  return { target, bus, store };
}

function mountPane(state: PaneState) {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & { state?: PaneState };
  pane.state = state;
  const shell = document.createElement("div");
  shell.className = "agent-chat__composer-shell";
  const combo = document.createElement("div");
  combo.className = "agent-chat__composer-combobox";
  const ta = document.createElement("textarea");
  combo.append(ta);
  shell.append(combo);
  pane.append(shell);
  document.body.append(pane);
  return { pane, shell, ta };
}

function finishReply(bus: EventTarget, state: PaneState, reply: string) {
  state.chatRunId = "run-1";
  bus.dispatchEvent(new Event("pinkie:run-view"));
  state.chatRunId = null;
  state.chatMessages = [
    { role: "user", content: "问" },
    { role: "assistant", content: reply },
  ];
  bus.dispatchEvent(new Event("pinkie:run-view"));
}

describe("installMetreSuggest", () => {
  it("publishes a frozen Pinkie.metreSuggest with the injection's shape", () => {
    const { target } = makeTarget();
    const bridge = installMetreSuggest(target as never);
    expect(bridge).not.toBeNull();
    expect((target.Pinkie as { metreSuggest: unknown }).metreSuggest).toBe(bridge);
    expect(Object.keys(bridge ?? {}).toSorted()).toEqual(["KEY", "check", "pick"]);
    expect(bridge?.KEY).toBe(KEY);
    expect(bridge?.KEY).toBe("pinkie.metre.prefs.nextSuggest");
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(bridge?.pick("好的。")).toEqual(["继续", "换个说法"]);
  });

  it("keeps an existing Pinkie namespace and adds no other globals", () => {
    const pinkie = { crew: {} };
    const { target } = makeTarget({ Pinkie: pinkie });
    const before = Object.keys(target).toSorted();
    installMetreSuggest(target as never);
    expect(target.Pinkie).toBe(pinkie);
    expect(Object.keys(pinkie)).toEqual(["crew", "metreSuggest"]);
    expect(Object.keys(target).toSorted()).toEqual(before);
  });

  it("reuses and stays inert when the legacy injection already owns Pinkie.metreSuggest", () => {
    const legacy = Object.freeze({ pick: () => [], check: () => {}, KEY });
    const { target, bus } = makeTarget({ Pinkie: { metreSuggest: legacy } });
    expect(installMetreSuggest(target as never)).toBe(legacy);
    expect((target.Pinkie as { metreSuggest: unknown }).metreSuggest).toBe(legacy);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    mountPane(state);
    finishReply(bus, state, "好的。");
    expect(document.querySelector(".pk-metre-suggest")).toBeNull();
  });

  it("returns null without a document", () => {
    expect(installMetreSuggest({} as never)).toBeNull();
  });

  it("install 跑两次不抛错：复用同一个 bridge，只挂一套监听", () => {
    const { target, bus } = makeTarget();
    const first = installMetreSuggest(target as never);
    let second: unknown;
    expect(() => {
      second = installMetreSuggest(target as never);
    }).not.toThrow();
    expect(second).toBe(first);
    expect((target.Pinkie as { metreSuggest: unknown }).metreSuggest).toBe(first);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    mountPane(state);
    finishReply(bus, state, "好的。");
    expect(document.querySelectorAll(".pk-metre-suggest")).toHaveLength(1);
  });

  it("旧注入后到时严格模式赋值 Pinkie.metreSuggest 不抛错，原生让位不画第二排", () => {
    "use strict";
    const { target, bus } = makeTarget();
    installMetreSuggest(target as never);
    const legacy = Object.freeze({ pick: () => [], check: () => {}, KEY });
    // laolao-metre-suggest.js:97 — `if (window.Pinkie) window.Pinkie.metreSuggest = Object.freeze({…})`
    expect(() => {
      (target.Pinkie as { metreSuggest: unknown }).metreSuggest = legacy;
    }).not.toThrow();
    expect((target.Pinkie as { metreSuggest: unknown }).metreSuggest).toBe(legacy);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    mountPane(state);
    finishReply(bus, state, "好的。");
    expect(document.querySelector(".pk-metre-suggest")).toBeNull();
  });

  it("returns null without throwing when Pinkie is frozen", () => {
    const { target } = makeTarget({ Pinkie: Object.freeze({ crew: {} }) });
    expect(() => installMetreSuggest(target as never)).not.toThrow();
    expect(installMetreSuggest(target as never)).toBeNull();
  });

  it("shows chips above the composer shell after a Metre reply finishes", () => {
    const { target, bus } = makeTarget();
    installMetreSuggest(target as never);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    const { shell } = mountPane(state);
    finishReply(bus, state, "要用 Rust 还是 Go？");
    const row = document.querySelector<HTMLElement>(".pk-metre-suggest");
    expect(row).not.toBeNull();
    expect(row?.nextElementSibling).toBe(shell);
    expect(row?.getAttribute("role")).toBe("group");
    expect(row?.getAttribute("aria-label")).toBe("下一句建议");
    const chips = [...(row?.querySelectorAll(".pk-metre-suggest__chip") ?? [])].map(
      (b) => b.textContent,
    );
    expect(chips).toEqual(["Rust", "Go"]);
  });

  it("clicking a chip fills the composer draft without sending, then hides the row", () => {
    const { target, bus } = makeTarget();
    installMetreSuggest(target as never);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const handleChatDraftChange = vi.fn();
    const state: PaneState = { sessionKey: "s1", chatMessage: "", handleChatDraftChange };
    const { ta } = mountPane(state);
    finishReply(bus, state, "好的。");
    const chip = document.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip");
    expect(chip?.textContent).toBe("继续");
    chip?.click();
    expect(handleChatDraftChange).toHaveBeenCalledWith("继续");
    expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    expect(document.activeElement).toBe(ta);
  });

  it("stays hidden outside Metre mode", () => {
    const { target, bus } = makeTarget();
    installMetreSuggest(target as never);
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    mountPane(state);
    finishReply(bus, state, "好的。");
    expect(document.querySelector(".pk-metre-suggest")).toBeNull();
  });

  it("stays hidden when the preference is switched off", () => {
    const { target, bus, store } = makeTarget();
    store.set(KEY, "off");
    installMetreSuggest(target as never);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    mountPane(state);
    finishReply(bus, state, "好的。");
    expect(document.querySelector(".pk-metre-suggest")).toBeNull();
  });

  it("survives a localStorage getter that throws (defaults to on)", () => {
    const { target, bus } = makeTarget();
    Object.defineProperty(target, "localStorage", {
      get() {
        throw new Error("denied");
      },
    });
    installMetreSuggest(target as never);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const state: PaneState = { sessionKey: "s1", chatMessage: "" };
    mountPane(state);
    finishReply(bus, state, "好的。");
    expect(document.querySelectorAll(".pk-metre-suggest__chip")).toHaveLength(2);
  });
});
