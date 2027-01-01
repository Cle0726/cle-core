/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { clearStreamingBlockHeights, measureStreamingBlocks } from "./streaming-blocks.ts";

function setRect(el: HTMLElement, top: number, height: number): void {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      top,
      bottom: top + height,
      left: 0,
      right: 600,
      width: 600,
      height,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }),
  });
}

describe("measureStreamingBlocks", () => {
  it("skips previously parked prefix reads on append but rechecks on scroll back", () => {
    const root = document.createElement("div");
    root.innerHTML = '<div class="chat-bubble streaming"><div class="chat-text"></div></div>';
    const text = root.querySelector<HTMLElement>(".chat-text")!;
    setRect(text, -5000, 5400);
    const measure = () => measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
    const blocks = Array.from({ length: 100 }, (_, i) => {
      const block = document.createElement("p");
      setRect(block, -5000 + i * 30, 30);
      text.append(block);
      return block;
    });
    const read = vi.spyOn(blocks[0], "getBoundingClientRect");
    measure();
    const tail = document.createElement("p");
    setRect(tail, 100, 30);
    text.append(tail);
    measure();
    expect(read).toHaveBeenCalledOnce();
    expect(tail.hasAttribute("data-cle-measured")).toBe(false);
    setRect(blocks[99], 300, 30);
    measure();
    expect(read).toHaveBeenCalledTimes(2);
    expect(blocks[99].hasAttribute("data-cle-measured")).toBe(false);
  });

  it("parks off-screen blocks inside a streaming bubble and wakes them when scrolled back", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<div class="chat-bubble streaming"><div class="chat-text"><p id="a">第一段</p><div class="code-block-wrapper" id="b"><pre><code>1</code></pre></div><p id="c">当前可见段</p></div></div>';
    document.body.append(root);
    try {
      const text = root.querySelector<HTMLElement>(".chat-text")!;
      const a = root.querySelector<HTMLElement>("#a")!;
      const b = root.querySelector<HTMLElement>("#b")!;
      const c = root.querySelector<HTMLElement>("#c")!;
      setRect(text, -2000, 2600);
      setRect(a, -1800, 80);
      setRect(b, -1500, 140);
      setRect(c, 200, 60);

      measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
      expect(a.hasAttribute("data-cle-measured")).toBe(true);
      expect(a.style.getPropertyValue("--cle-stream-height")).toBe("80px");
      expect(b.hasAttribute("data-cle-measured")).toBe(true);
      expect(b.style.getPropertyValue("--cle-stream-height")).toBe("140px");
      expect(c.hasAttribute("data-cle-measured")).toBe(false);

      // Scroll back near the top: block a wakes while far-below blocks park.
      setRect(a, 100, 80);
      setRect(b, 200, 140);
      measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
      expect(a.hasAttribute("data-cle-measured")).toBe(false);
      expect(a.style.getPropertyValue("--cle-stream-height")).toBe("");
      expect(b.hasAttribute("data-cle-measured")).toBe(false);
    } finally {
      root.remove();
    }
  });

  it("keeps focused or selected blocks awake and clears heights once streaming ends", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<div class="chat-bubble streaming"><div class="chat-text"><p id="a"><button id="btn">点我</button></p><p id="b">远段</p></div></div>';
    document.body.append(root);
    try {
      const bubble = root.querySelector<HTMLElement>(".chat-bubble")!;
      const text = root.querySelector<HTMLElement>(".chat-text")!;
      const a = root.querySelector<HTMLElement>("#a")!;
      const b = root.querySelector<HTMLElement>("#b")!;
      const btn = root.querySelector<HTMLButtonElement>("#btn")!;
      setRect(text, -2200, 2800);
      setRect(a, -2000, 50);
      setRect(b, -1900, 50);
      btn.focus();

      measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
      expect(a.hasAttribute("data-cle-measured")).toBe(false);
      expect(b.hasAttribute("data-cle-measured")).toBe(true);

      // Width resize clears cached block heights.
      clearStreamingBlockHeights(root);
      expect(b.hasAttribute("data-cle-measured")).toBe(false);

      // Re-park, then finish streaming: stale attributes are cleaned up.
      measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
      expect(b.hasAttribute("data-cle-measured")).toBe(true);
      bubble.classList.remove("streaming");
      measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
      expect(b.hasAttribute("data-cle-measured")).toBe(false);
    } finally {
      root.remove();
    }
  });

  it("skips per-block measurement for short streaming replies", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<div class="chat-bubble streaming"><div class="chat-text"><p id="a">短回复</p></div></div>';
    document.body.append(root);
    try {
      const text = root.querySelector<HTMLElement>(".chat-text")!;
      const a = root.querySelector<HTMLElement>("#a")!;
      setRect(text, 100, 120);
      const childRect = vi.fn(() => ({ top: 100, bottom: 140, height: 40 }));
      Object.defineProperty(a, "getBoundingClientRect", { configurable: true, value: childRect });

      measureStreamingBlocks(root, { top: 0, bottom: 600 }, 1200);
      expect(childRect).not.toHaveBeenCalled();
      expect(a.hasAttribute("data-cle-measured")).toBe(false);
    } finally {
      root.remove();
    }
  });
});
