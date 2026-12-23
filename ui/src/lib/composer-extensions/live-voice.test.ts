/* @vitest-environment jsdom */
// K6: behaviour of the migrated `laolao-live-voice.js` controller.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLiveVoiceController,
  speechVersion,
  type LiveVoiceController,
} from "./live-voice.ts";

const speak = vi.fn();
const stopSpeech = vi.fn();
const stopDictation = vi.fn();
let controller: LiveVoiceController | null = null;

function mountPane(): HTMLElement {
  const pane = document.createElement("div");
  pane.innerHTML = `
    <div class="chat-thread">
      <div class="chat-group assistant"><div class="chat-text">旧的回复。</div></div>
    </div>
    <div class="agent-chat__composer-combobox"><textarea></textarea></div>
    <div class="agent-chat__composer-actions"><button class="chat-send-btn"></button></div>`;
  document.body.append(pane);
  return pane;
}

function start(pane: HTMLElement, isEnabled?: () => boolean): LiveVoiceController {
  controller = createLiveVoiceController({
    realtimeTalk: { speak, stop: stopSpeech },
    nativeDictation: { stop: stopDictation },
    eventRoot: pane,
    isEnabled,
  });
  return controller;
}

function clickSend(pane: HTMLElement): void {
  pane
    .querySelector(".chat-send-btn")!
    .dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
}

function addReply(pane: HTMLElement, text: string): HTMLElement {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  group.innerHTML = `<div class="chat-text">${text}</div>`;
  pane.querySelector(".chat-thread")!.append(group);
  return group;
}

beforeEach(() => {
  vi.useFakeTimers();
  speak.mockReset();
  stopSpeech.mockReset();
  stopDictation.mockReset();
});

afterEach(() => {
  controller?.dispose();
  controller = null;
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("live voice", () => {
  it("keeps a typed turn silent", () => {
    const pane = mountPane();
    const voice = start(pane);
    clickSend(pane);
    addReply(pane, "打字那一轮的回复。");
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(2000);
    expect(speak).not.toHaveBeenCalled();
  });

  it("reads only the new reply of a dictated turn, after the run ends", () => {
    const pane = mountPane();
    const voice = start(pane);
    window.dispatchEvent(new Event("laolao:dictation-draft"));
    clickSend(pane);
    // While the run is busy (stop button shown) nothing is spoken yet.
    pane
      .querySelector(".agent-chat__composer-actions")!
      .insertAdjacentHTML(
        "beforeend",
        '<button class="chat-send-btn chat-send-btn--stop"></button>',
      );
    addReply(pane, "这是  新的   回复。");
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(3000);
    expect(speak).not.toHaveBeenCalled();

    pane.querySelector(".chat-send-btn--stop")!.remove();
    vi.advanceTimersByTime(1000);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith("这是 新的 回复。");

    // Spoken once only, however many renders follow.
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(2000);
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it("arms from the composer's voice-draft flag on Enter and clears the flag", () => {
    const pane = mountPane();
    const voice = start(pane);
    const input = pane.querySelector("textarea")!;
    input.dataset.laolaoVoiceDraft = "1";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(input.dataset.laolaoVoiceDraft).toBeUndefined();
    addReply(pane, "回车发送的语音回复。");
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(1000);
    expect(speak).toHaveBeenCalledWith("回车发送的语音回复。");
  });

  it("stops a running dictation before sending and stops speech on the next send", () => {
    const pane = mountPane();
    start(pane);
    const mic = document.createElement("button");
    mic.id = "laolao-native-dictation";
    mic.className = "is-recording";
    document.body.append(mic);
    clickSend(pane);
    expect(stopDictation).toHaveBeenCalledTimes(1);
    expect(stopSpeech).toHaveBeenCalledTimes(1);
  });

  it("ignores sends outside its pane", () => {
    const pane = mountPane();
    const voice = start(pane);
    const other = mountPane();
    window.dispatchEvent(new Event("laolao:dictation-draft"));
    clickSend(other);
    expect(stopSpeech).not.toHaveBeenCalled();
    addReply(pane, "不该被念的回复。");
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(1000);
    expect(speak).not.toHaveBeenCalled();
  });

  it("only marks the dictated pane when a second chat composer is mounted", () => {
    const dictated = mountPane();
    const typed = mountPane();
    const voice = start(dictated);
    const other = createLiveVoiceController({
      realtimeTalk: { speak, stop: stopSpeech },
      nativeDictation: { stop: stopDictation },
      eventRoot: typed,
    });
    try {
      dictated.querySelector("textarea")!.dataset.laolaoVoiceDraft = "1";
      window.dispatchEvent(new Event("laolao:dictation-draft"));
      clickSend(typed);
      addReply(typed, "相邻打字窗口的回复。");
      other.notifyRendered(typed);
      vi.advanceTimersByTime(1000);
      expect(speak).not.toHaveBeenCalled();

      clickSend(dictated);
      addReply(dictated, "这才是语音窗口的回复。");
      voice.notifyRendered(dictated);
      vi.advanceTimersByTime(1000);
      expect(speak).toHaveBeenCalledExactlyOnceWith("这才是语音窗口的回复。");
    } finally {
      other.dispose();
    }
  });

  it("does not speak a pending reply removed before its completion timer", () => {
    const pane = mountPane();
    const voice = start(pane);
    pane.querySelector("textarea")!.dataset.laolaoVoiceDraft = "1";
    clickSend(pane);
    const previous = addReply(pane, "已离开的会话。");
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(300);
    previous.remove();
    addReply(pane, "新会话的回复。");
    vi.advanceTimersByTime(1000);
    expect(speak).not.toHaveBeenCalled();
  });

  it("arms and speaks nothing while disabled", () => {
    const pane = mountPane();
    let enabled = false;
    const voice = start(pane, () => enabled);
    window.dispatchEvent(new Event("laolao:dictation-draft"));
    const mic = document.createElement("button");
    mic.id = "laolao-native-dictation";
    mic.className = "is-recording";
    document.body.append(mic);
    clickSend(pane);
    expect(stopDictation).not.toHaveBeenCalled();
    addReply(pane, "旧注入在场时的回复。");
    voice.notifyRendered(pane);
    vi.advanceTimersByTime(1000);
    expect(speak).not.toHaveBeenCalled();
    enabled = true;
    vi.advanceTimersByTime(1000);
    expect(speak).not.toHaveBeenCalled();
  });

  it("summarizes a long reply with the legacy wording", () => {
    const long = "这是一句很长的话，用来把回复撑到二百三十个字以上。".repeat(12);
    expect(speechVersion(long).startsWith("这段有点长，碧琪只念重点：")).toBe(true);
  });
});
