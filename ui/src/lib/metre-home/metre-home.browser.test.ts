import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { createMetreHome, type MetreHome } from "./metre-home.ts";

let home: MetreHome | null = null;
let fixture: HTMLElement | null = null;
let previousMode: string | null = null;

afterEach(() => {
  home?.destroy();
  home = null;
  fixture?.remove();
  fixture = null;
  if (previousMode === null) {
    document.documentElement.removeAttribute("data-laolao-mode");
  } else {
    document.documentElement.setAttribute("data-laolao-mode", previousMode);
  }
  document.documentElement.removeAttribute("data-metre-enter");
});

describe("Metre home real Chromium melody cancellation", () => {
  it.each([
    ["pinkie:motion-change", 390],
    ["pinkie:metre-board-open", 820],
    ["pinkie:session-selected", 390],
  ] as const)("finishes a visible prompt on %s at %dpx", async (event, width) => {
    await page.viewport(width, 540);
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    fixture = document.createElement("section");
    fixture.innerHTML =
      '<main class="content"><div class="agent-chat__welcome" style="min-height:100px"></div></main>';
    document.body.append(fixture);
    const finishLine = vi.fn();
    const melody = vi.fn();
    let reduce = false;
    const storage = new Map<string, string>();
    const stage = { finishLine, melody, turn: vi.fn() };
    home = createMetreHome({
      doc: document,
      win: window,
      stage,
      storage: {
        get length() {
          return storage.size;
        },
        clear: () => storage.clear(),
        key: (index) => [...storage.keys()][index] ?? null,
        getItem: (key) => storage.get(key) ?? null,
        removeItem: (key) => {
          storage.delete(key);
        },
        setItem: (key, value) => {
          storage.set(key, value);
        },
      },
      isReducedMotion: () => reduce,
      getPromptsData: () => ({
        categories: [{ id: "koan", user: ["合成提示一", "合成提示二"] }],
      }),
      rpc: async () => ({ ok: false }),
    });
    home.attach();
    await vi.waitFor(() => {
      expect(fixture!.querySelector(".pk-metre-prompt__text")?.textContent).toBeTruthy();
    });
    home.enter(false);
    const line = fixture.querySelector<HTMLElement>(".pk-metre-prompt__text")!;
    expect(line.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(line.classList.contains("is-wait")).toBe(true);
    finishLine.mockClear();
    melody.mockClear();
    if (event === "pinkie:motion-change") {
      reduce = true;
    }
    window.dispatchEvent(new Event(event));
    expect(finishLine).toHaveBeenCalledTimes(1);
    expect(line.classList.contains("is-wait")).toBe(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 450);
    });
    expect(melody).not.toHaveBeenCalled();
    expect(line.isConnected).toBe(true);
  });
});
