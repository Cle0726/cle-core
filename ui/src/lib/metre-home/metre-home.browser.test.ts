import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { createMetreStageFx } from "../metre-stagefx/metre-stagefx.ts";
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

describe("Metre home manual prompt parity", () => {
  it.each([390, 820])("renders only the latest melody synchronously at %dpx", async (width) => {
    await page.viewport(width, 540);
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    fixture = document.createElement("section");
    fixture.innerHTML =
      '<main class="content"><div class="agent-chat__welcome" style="min-height:100px"></div></main>';
    document.body.append(fixture);
    let reduce = true;
    const controller = new AbortController();
    const stage = createMetreStageFx({ isReducedMotion: () => reduce, signal: controller.signal });
    const storage = new Map<string, string>();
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
        categories: [{ id: "koan", user: Array.from({ length: 10 }, (_, i) => `引导语[[${i}]]`) }],
      }),
      rpc: async () => ({ ok: false }),
    });
    try {
      home.attach();
      await vi.waitFor(() =>
        expect(fixture!.querySelector(".pk-metre-prompt__text")?.textContent).toBeTruthy(),
      );
      reduce = false;
      const line = fixture.querySelector<HTMLElement>(".pk-metre-prompt__text")!;
      const next = fixture.querySelector<HTMLButtonElement>(".pk-metre-prompt__next")!;
      const copies = () => document.querySelectorAll(".pk-metre-fly").length;
      const first = line.textContent;
      home.show();
      expect(line.textContent).not.toBe(first);
      expect(line.textContent).toBe(line.getAttribute("aria-label"));
      expect(line.classList.contains("is-leave")).toBe(false);
      expect(copies()).toBe(1);
      for (let i = 0; i < 6; i++) {
        next.click();
        expect([copies(), line.textContent === line.getAttribute("aria-label")]).toEqual([1, true]);
      }
      const latest = line.textContent;
      reduce = true;
      window.dispatchEvent(new Event("pinkie:motion-change"));
      expect([copies(), line.style.visibility]).toEqual([0, ""]);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 260);
      });
      expect(line.textContent).toBe(latest);
      expect(copies()).toBe(0);
      next.click();
      expect([
        copies(),
        line.textContent === line.getAttribute("aria-label"),
        line.style.visibility,
      ]).toEqual([0, true, ""]);
      reduce = false;
      next.click();
      expect(copies()).toBe(1);
      document.documentElement.dataset.laolaoMode = "chat";
      window.dispatchEvent(new Event("laolao:modechange"));
      expect(copies()).toBe(0);
    } finally {
      stage.finishLine();
      controller.abort();
    }
  });
});
