/* @vitest-environment jsdom */
// K6: native wiring of `laolao-live-voice.js` (pane-scoped, no observer, no globals).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNativeLiveVoice,
  isLegacyLiveVoiceInstalled,
  webkitLiveVoiceBridges,
} from "./live-voice-native.ts";

afterEach(() => {
  document.head.querySelectorAll("script").forEach((script) => script.remove());
  document.body.replaceChildren();
  vi.useRealTimers();
});

function webkitScope() {
  const liveVoice = vi.fn();
  const dictation = vi.fn();
  const scope = {
    webkit: {
      messageHandlers: {
        laolaoLiveVoice: { postMessage: liveVoice },
        laolaoNativeDictation: { postMessage: dictation },
      },
    },
  };
  return { scope, liveVoice, dictation };
}

function mountPane(): HTMLElement {
  const pane = document.createElement("div");
  pane.innerHTML = `
    <div class="chat-thread"></div>
    <div class="agent-chat__composer-combobox"><textarea></textarea></div>
    <div class="agent-chat__composer-actions"><button class="chat-send-btn"></button></div>`;
  document.body.append(pane);
  return pane;
}

function dictatedTurn(pane: HTMLElement): void {
  window.dispatchEvent(new Event("laolao:dictation-draft"));
  pane.querySelector(".chat-send-btn")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  pane
    .querySelector(".chat-thread")!
    .insertAdjacentHTML(
      "beforeend",
      '<div class="chat-group assistant"><div class="chat-text">好的，已经记下了。</div></div>',
    );
}

describe("live-voice native wiring", () => {
  it("detects the legacy injection by its script tag", () => {
    expect(isLegacyLiveVoiceInstalled()).toBe(false);
    const script = document.createElement("script");
    script.src = "/laolao-live-voice.js?v=abc";
    document.head.append(script);
    expect(isLegacyLiveVoiceInstalled()).toBe(true);
  });

  it("posts speech, stop and dictation-stop to the legacy webkit handlers", () => {
    const { scope, liveVoice, dictation } = webkitScope();
    const bridges = webkitLiveVoiceBridges(scope);
    bridges.realtimeTalk.speak("你好");
    bridges.realtimeTalk.stop();
    bridges.nativeDictation.stop();
    expect(liveVoice.mock.calls).toEqual([[{ text: "你好" }], [{ action: "stop" }]]);
    expect(dictation).toHaveBeenCalledWith({ action: "stop" });
    // No bridge (browser / Windows): silently does nothing.
    expect(() => webkitLiveVoiceBridges({}).realtimeTalk.speak("x")).not.toThrow();
  });

  it("reads a dictated reply through the bridge", () => {
    vi.useFakeTimers();
    const { scope, liveVoice } = webkitScope();
    const pane = mountPane();
    const voice = createNativeLiveVoice(pane, { scope });
    dictatedTurn(pane);
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(1000);
    expect(liveVoice).toHaveBeenCalledWith({ text: "好的，已经记下了。" });
    voice.dispose();
  });

  it("stands down while the legacy script is on the page", () => {
    vi.useFakeTimers();
    const script = document.createElement("script");
    script.src = "/laolao-live-voice.js?v=abc";
    document.head.append(script);
    const { scope, liveVoice } = webkitScope();
    const pane = mountPane();
    const voice = createNativeLiveVoice(pane, { scope });
    dictatedTurn(pane);
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(1000);
    expect(liveVoice).not.toHaveBeenCalled();
    voice.dispose();
  });
});
