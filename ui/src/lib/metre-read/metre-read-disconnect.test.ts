/* @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installMetreRead } from "./metre-read-boot.ts";
import type { MetreRead, SpeechSynthesisLike } from "./metre-read.ts";

class SilentUtterance {
  constructor(public readonly text: string) {}
}

const keySelector = ".chat-group-footer .pk-mread";
const cleanups: Array<() => void> = [];

function appendAnswer(text: string): HTMLElement {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  group.innerHTML =
    '<div class="chat-bubble"><div class="chat-text"><p></p></div></div>' +
    '<div class="chat-group-footer"><div class="chat-group-footer-actions"></div></div>';
  const paragraph = group.querySelector("p");
  if (!paragraph) {
    throw new Error("missing answer paragraph");
  }
  paragraph.textContent = text;
  document.body.append(group);
  return group;
}

function keyIn(group: HTMLElement): HTMLButtonElement {
  const button = group.querySelector<HTMLButtonElement>(keySelector);
  if (!button) {
    throw new Error("missing read key");
  }
  return button;
}

function setMode(mode: "chat" | "metre"): void {
  document.documentElement.setAttribute("data-laolao-mode", mode);
  window.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode } }));
}

// Also wait for the shared watcher's rAF and the second rAF queued by its callback.
async function settleObserver(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  }
}

function boot() {
  let watched = 0;
  const deliveries: number[] = [];
  const disconnects: number[] = [];
  const watch = vi.fn<typeof DOM_WATCH_API.watch>((selector, handler, options) => {
    const id = ++watched;
    const handle = DOM_WATCH_API.watch(
      selector,
      (nodes, records) => {
        deliveries.push(id);
        handler(nodes, records);
      },
      options,
    );
    // Dispose even after a deliberately failing run against the unfixed source.
    cleanups.push(() => handle.disconnect());
    return {
      disconnect() {
        disconnects.push(id);
        handle.disconnect();
      },
    };
  });
  const speech = { cancel: vi.fn(), speak: vi.fn<SpeechSynthesisLike["speak"]>() };
  const target = {
    document,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    speechSynthesis: speech,
    SpeechSynthesisUtterance: SilentUtterance,
    Pinkie: { domWatch: { watch } },
  };
  const read: MetreRead | null = installMetreRead(target);
  if (!read) {
    throw new Error("native read boot did not install");
  }
  cleanups.push(() => read.dispose());
  return { read, target, speech, watch, deliveries, disconnects };
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.setAttribute("data-laolao-mode", "metre");
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("#524 native Metre read observer lifetime", () => {
  it("cannot resurrect controls after teardown and restarts with only one live watcher", async () => {
    const first = appendAnswer("first answer");
    const { read, target, watch, deliveries, disconnects } = boot();
    await vi.waitFor(() => expect(first.querySelectorAll(keySelector)).toHaveLength(1));
    expect(installMetreRead(target)).toBeNull();
    expect(watch).toHaveBeenCalledTimes(1);

    read.dispose();
    deliveries.length = 0;
    const second = appendAnswer("second answer after dispose");
    await settleObserver();

    expect(document.querySelectorAll(keySelector)).toHaveLength(0);
    expect(deliveries).toEqual([]);
    expect(disconnects).toEqual([1]);

    read.start();
    read.start();
    expect(watch).toHaveBeenCalledTimes(2);
    const third = appendAnswer("third answer after restart");
    await vi.waitFor(() => expect(third.querySelectorAll(keySelector)).toHaveLength(1));
    await settleObserver();

    expect(first.querySelectorAll(keySelector)).toHaveLength(1);
    expect(second.querySelectorAll(keySelector)).toHaveLength(1);
    expect(third.querySelectorAll(keySelector)).toHaveLength(1);
    expect([...new Set(deliveries)]).toEqual([2]);
    read.dispose();
    expect(disconnects).toEqual([1, 2]);
  });

  it("stops speech and reuses one watcher when Metre is left and re-entered on the same footer", async () => {
    const group = appendAnswer("read this");
    const { read, speech, watch, disconnects } = boot();
    await vi.waitFor(() => expect(group.querySelectorAll(keySelector)).toHaveLength(1));
    keyIn(group).click();
    expect(read.playing).toBe(true);
    expect(speech.speak).toHaveBeenCalledTimes(1);
    speech.cancel.mockClear();

    setMode("chat");
    await settleObserver();
    expect(read.playing).toBe(false);
    expect(speech.cancel).toHaveBeenCalledTimes(1);
    expect(group.isConnected).toBe(true);
    expect(group.querySelectorAll(keySelector)).toHaveLength(0);

    setMode("metre");
    await settleObserver();
    expect(group.querySelectorAll(keySelector)).toHaveLength(1);
    expect(keyIn(group).getAttribute("aria-pressed")).toBe("false");
    expect(speech.speak).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(disconnects).toEqual([]);
  });
});
