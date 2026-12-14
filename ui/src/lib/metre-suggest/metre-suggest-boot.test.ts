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

describe("native suggestion lifetime", () => {
  function show() {
    const frames: FrameRequestCallback[] = [];
    const { target, bus, store } = makeTarget({
      requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb),
    });
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    installMetreSuggest(target);
    const fill = vi.fn();
    const state: PaneState = { sessionKey: "s1", chatMessage: "", handleChatDraftChange: fill };
    const { pane, ta } = mountPane(state);
    finishReply(bus, state, "[[quick_replies: Alpha, Beta]]");
    const chip = pane.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip")!;
    chip.focus();
    const flush = () => frames.splice(0).forEach((cb) => cb(0));
    const reply = () => finishReply(bus, state, "[[quick_replies: Gamma, Delta]]");
    return { target, bus, store, state, pane, ta, chip, fill, flush, reply };
  }

  it.each(["session", "draft", "input", "busy", "mode", "off", "legacy"])(
    "ignores a stale chip before the next view event: %s",
    (change) => {
      const { target, store, state, pane, ta, chip, fill, flush } = show();
      if (change === "session") {
        state.sessionKey = "s2";
      } else if (change === "draft") {
        state.chatMessage = "draft";
      } else if (change === "input") {
        ta.value = "pending";
      } else if (change === "busy") {
        state.chatSending = true;
      } else if (change === "mode") {
        document.documentElement.setAttribute("data-laolao-mode", "classic");
      } else if (change === "off") {
        store.set(KEY, "off");
      } else {
        (target.Pinkie as Record<string, unknown>).metreSuggest = {};
      }
      chip.click();
      flush();
      expect(fill).not.toHaveBeenCalled();
      expect(pane.querySelector(".pk-metre-suggest")).toBeNull();
      expect(document.activeElement).not.toBe(ta);
    },
  );

  it("does not move stale suggestions into a replacement pane on resize", () => {
    const { bus, pane, chip, fill } = show();
    pane.remove();
    const fresh = mountPane({ sessionKey: "s1", chatMessage: "", handleChatDraftChange: fill });
    bus.dispatchEvent(new Event("resize"));
    expect(fresh.pane.querySelector(".pk-metre-suggest")).toBeNull();
    chip.click();
    expect(fill).not.toHaveBeenCalled();
  });

  it("rejects a row moved out of its pane even if still connected", () => {
    const { chip, fill } = show();
    document.body.append(chip.parentElement!);
    chip.click();
    expect(fill).not.toHaveBeenCalled();
  });

  it.each(["moved", "removed"])("does not revive a %s row on resize", (change) => {
    const { bus, chip, pane, fill } = show();
    const row = chip.parentElement!;
    if (change === "moved") {
      document.body.append(row);
    } else {
      row.remove();
    }
    bus.dispatchEvent(new Event("resize"));
    expect(pane.contains(row)).toBe(false);
    chip.click();
    expect(fill).not.toHaveBeenCalled();
  });

  it("can mount for the first time when the composer shell arrives late", () => {
    const { bus, pane, reply } = show();
    const shell = pane.querySelector(".agent-chat__composer-shell")!;
    shell.remove();
    reply();
    expect(pane.querySelector(".pk-metre-suggest")).toBeNull();
    pane.append(shell);
    bus.dispatchEvent(new Event("resize"));
    expect(pane.querySelector(".pk-metre-suggest__chip")?.textContent).toBe("Gamma");
  });

  it("does not let a detached chip fill or remove a newer row", () => {
    const { pane, chip, fill, reply } = show();
    reply();
    const current = pane.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip")!;
    expect(current.textContent).toBe("Gamma");
    chip.click();
    expect(fill).not.toHaveBeenCalled();
    expect(current.isConnected).toBe(true);
    current.click();
    expect(fill).toHaveBeenCalledOnce();
  });

  it.each(["session", "state", "outside", "input", "reply", "busy", "mode"])(
    "does not reclaim focus after a valid click and a subsequent %s change",
    (change) => {
      const { pane, state, ta, chip, fill, flush, reply } = show();
      chip.click();
      expect(fill).toHaveBeenCalledOnce();
      if (change === "session") {
        state.sessionKey = "s2";
      } else if (change === "state") {
        pane.state = { ...state };
      } else if (change === "outside") {
        const other = document.createElement("button");
        document.body.append(other);
        other.focus();
      } else if (change === "input") {
        ta.value = "pending";
      } else if (change === "reply") {
        reply();
      } else if (change === "busy") {
        state.chatRunId = "run-2";
      } else {
        document.documentElement.setAttribute("data-laolao-mode", "classic");
      }
      const active = document.activeElement;
      flush();
      expect(document.activeElement).toBe(active);
    },
  );

  it("does not remove a row synchronously replaced by the host", () => {
    const { pane, ta, chip, fill, flush, reply } = show();
    fill.mockImplementationOnce(reply);
    chip.click();
    flush();
    expect(fill).toHaveBeenCalledOnce();
    expect(pane.querySelector(".pk-metre-suggest__chip")?.textContent).toBe("Gamma");
    expect(document.activeElement).not.toBe(ta);
  });

  it.each(["detached", "cleared", "view event", "replaced", "session"])(
    "stops after the host changes during the click: %s",
    (change) => {
      const { bus, state, pane, ta, chip, fill, flush } = show();
      const update = vi.fn();
      state.requestUpdate = update;
      Object.assign(pane, { requestUpdate: update });
      fill.mockImplementationOnce(() => {
        if (change === "detached") {
          pane.remove();
        } else if (change === "replaced") {
          pane.state = { ...state };
        } else if (change === "session") {
          state.sessionKey = "s2";
        } else {
          delete pane.state;
          if (change === "view event") {
            bus.dispatchEvent(new Event("pinkie:run-view"));
          }
        }
      });
      chip.click();
      flush();
      expect(fill).toHaveBeenCalledOnce();
      expect(update).not.toHaveBeenCalled();
      expect(chip.isConnected).toBe(false);
      expect(document.activeElement).not.toBe(ta);
    },
  );

  it("does not request a second update if the first removed the pane", () => {
    const { state, pane, chip, flush } = show();
    const update = vi.fn();
    state.requestUpdate = () => pane.remove();
    Object.assign(pane, { requestUpdate: update });
    chip.click();
    flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("does not activate a second chip from the row while its first click is being handled", () => {
    const { chip, fill } = show();
    const other = chip.nextElementSibling as HTMLButtonElement;
    fill.mockImplementationOnce(() => other.click());
    chip.click();
    expect(fill).toHaveBeenCalledOnce();
  });

  it("does not overwrite an input selection made before the frame", () => {
    const { ta, chip, flush } = show();
    chip.click();
    ta.value = "Alpha";
    ta.focus();
    ta.setSelectionRange(1, 3);
    flush();
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([1, 3]);
  });

  it.each(["before", "during"])("respects a host selection %s delayed focus", (when) => {
    const { ta, chip, flush } = show();
    chip.click();
    ta.value = "Alpha";
    const select = () => ta.setSelectionRange(1, 3);
    if (when === "before") {
      select();
    } else {
      ta.addEventListener("focus", select, { once: true });
    }
    flush();
    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([1, 3]);
  });

  it("still focuses the current input after the host reflects a valid click", () => {
    const { bus, ta, state, chip, fill, flush } = show();
    chip.click();
    expect(fill).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(ta);
    state.chatMessage = "Alpha";
    ta.value = "Alpha";
    bus.dispatchEvent(new Event("pinkie:run-view"));
    flush();
    expect(document.activeElement).toBe(ta);
    expect(ta.selectionStart).toBe(5);
  });
});
