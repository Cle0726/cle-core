/* @vitest-environment jsdom */

// K6 metre-read boot: wiring of laolao-metre-read.js onto the typed module.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreRead } from "./metre-read-boot.ts";
import type { MetreRead } from "./metre-read.ts";

let read: MetreRead | null = null;

class FakeUtterance {
  lang = "";
  rate = 1;
  voice = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

type Watch = { selector: string; callback: () => void; options?: unknown };

function makeTarget(extra: Record<string, unknown> = {}) {
  const watches: Watch[] = [];
  const spoken: string[] = [];
  const synth = {
    getVoices: () => [{ lang: "zh-CN", name: "zh", localService: true }],
    cancel: vi.fn(),
    speak: (utterance: FakeUtterance) => spoken.push(utterance.text),
  };
  const target: Record<string, unknown> = {
    document,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    },
    cancelAnimationFrame: vi.fn(),
    speechSynthesis: synth,
    SpeechSynthesisUtterance: FakeUtterance,
    Pinkie: {
      domWatch: {
        watch: (selector: string, callback: () => void, options?: unknown) =>
          watches.push({ selector, callback, options }),
      },
    },
    ...extra,
  };
  return { target, watches, spoken, synth };
}

function mountAnswer(text = "这是一条回答。"): HTMLElement {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  group.innerHTML = `<div class="chat-bubble"><div class="chat-text"><p>${text}</p></div></div><div class="chat-group-footer"><div class="chat-group-footer-actions"></div></div>`;
  document.body.append(group);
  return group;
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.setAttribute("data-laolao-mode", "metre");
});

afterEach(() => {
  read?.dispose();
  read = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("installMetreRead", () => {
  it("is inert without a document, with a non-object Pinkie, or when legacy owns the guard", () => {
    expect(installMetreRead({})).toBeNull();
    expect(installMetreRead({ document, Pinkie: 1 })).toBeNull();
    const legacy = Object.freeze({ play: () => false });
    const { target, watches } = makeTarget();
    (target.Pinkie as Record<string, unknown>).metreRead = legacy;
    expect(installMetreRead(target)).toBeNull();
    expect((target.Pinkie as Record<string, unknown>).metreRead).toBe(legacy);
    expect(watches).toHaveLength(0);
  });

  it("publishes the instance as Pinkie.metreRead, creating Pinkie when absent", () => {
    const { target } = makeTarget({ Pinkie: undefined });
    read = installMetreRead(target);
    expect(read).not.toBeNull();
    expect((target.Pinkie as Record<string, unknown>).metreRead).toBe(read);
  });

  it("watches the assistant footer actions through the shared domWatch, as the injection", () => {
    const { target, watches } = makeTarget();
    read = installMetreRead(target);
    expect(watches).toHaveLength(1);
    expect(watches[0].selector).toBe(".chat-group.assistant .chat-group-footer-actions");
    expect(watches[0].options).toEqual({ immediate: true, always: true });
  });

  it("adds the read key to a Metre answer and speaks it through window.speechSynthesis", () => {
    const group = mountAnswer();
    const { target, watches, spoken } = makeTarget();
    read = installMetreRead(target);
    watches[0].callback();
    const button = group.querySelector<HTMLButtonElement>(".chat-group-footer-actions .pk-mread");
    expect(button).not.toBeNull();
    expect(button?.getAttribute("aria-label")).toBe("朗读");
    button?.click();
    expect(spoken.join("")).toContain("这是一条回答");
    expect(read?.playing).toBe(true);
    expect(button?.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows no key without speech synthesis or outside Metre", () => {
    const group = mountAnswer();
    const { target, watches } = makeTarget({ SpeechSynthesisUtterance: undefined });
    read = installMetreRead(target);
    watches[0].callback();
    expect(group.querySelector(".pk-mread")).toBeNull();
    read?.dispose();
    const other = makeTarget();
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    read = installMetreRead(other.target);
    other.watches[0].callback();
    expect(group.querySelector(".pk-mread")).toBeNull();
  });

  it("stops reading on pinkie:session-selected", () => {
    const group = mountAnswer();
    const { target, watches, synth } = makeTarget();
    read = installMetreRead(target);
    watches[0].callback();
    group.querySelector<HTMLButtonElement>(".pk-mread")?.click();
    expect(read?.playing).toBe(true);
    window.dispatchEvent(new Event("pinkie:session-selected"));
    expect(read?.playing).toBe(false);
    expect(synth.cancel).toHaveBeenCalled();
  });
});
