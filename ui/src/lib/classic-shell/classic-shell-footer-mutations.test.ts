import { afterEach, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installClassicShell } from "./classic-shell-boot.ts";

let shell: ReturnType<typeof installClassicShell>;

afterEach(() => {
  shell?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// Deliver genuine MutationObserver records before advancing the animation frame that
// batches shell renders. No explicit render() or unrelated window event should be needed.
async function nextFrame() {
  await Promise.resolve();
  vi.advanceTimersToNextFrame();
  await Promise.resolve();
}

it.each(["sidebar-footer-bar", "sidebar-footer-actions"])(
  "regroups late controls inside .%s on a non-chat shell",
  async (footerClass) => {
    vi.useFakeTimers();
    vi.stubGlobal("Pinkie", { domWatch: DOM_WATCH_API });
    document.body.innerHTML = `<main class="shell"><div class="sidebar-shell__footer"><div class="${footerClass}"></div></div></main>`;
    const bar = document.querySelector<HTMLElement>(`.${footerClass}`)!;
    shell = installClassicShell();
    await nextFrame();
    await nextFrame();
    const more = bar.querySelector<HTMLButtonElement>(".laolao-footer-more")!;
    expect(more.hidden).toBe(true);

    const memory = document.createElement("button");
    memory.className = "laolao-memory-entry";
    bar.append(memory);
    await nextFrame();
    expect(memory.dataset.laolaoFooterSecondary).toBe("1");
    expect(more.hidden).toBe(false);

    memory.remove();
    await nextFrame();
    expect(more.hidden).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  },
);
