import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  CLIP,
  EXTRA,
  GAP,
  MIN,
  NEED,
  READ_AT,
  W,
  clip,
  createMetreMinimap,
  label,
  layout,
} from "./metre-minimap.ts";

function mkRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect;
}

function define(el: Element, prop: string, get: () => unknown): void {
  Object.defineProperty(el, prop, { configurable: true, get });
}

interface HarnessOptions {
  count?: number;
  gap?: number;
  clientHeight?: number;
  scrollHeight?: number;
  scrollTop?: number;
}

const BOX_LEFT = 100;
const BOX_TOP = 50;
const WIDTH = 600;

function makeHarness(options: HarnessOptions = {}) {
  const clientHeight = options.clientHeight ?? 400;
  const scrollHeight = options.scrollHeight ?? 2000;
  const scrollTop = options.scrollTop ?? 0;
  const gap = options.gap ?? 40;

  const pane = document.createElement("openclaw-chat-pane");
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  const inner = document.createElement("div");
  inner.className = "chat-thread-inner";
  thread.append(inner);
  pane.append(thread);
  document.body.append(pane);

  const threadRect = mkRect(BOX_LEFT, BOX_TOP, WIDTH, clientHeight);
  define(thread, "getBoundingClientRect", () => () => threadRect);
  define(thread, "getClientRects", () => () => [threadRect]);
  define(thread, "clientLeft", () => 0);
  define(thread, "clientTop", () => 0);
  define(thread, "clientWidth", () => WIDTH);
  define(thread, "clientHeight", () => clientHeight);
  define(thread, "scrollHeight", () => scrollHeight);
  define(thread, "scrollTop", () => scrollTop);
  const innerRect = mkRect(BOX_LEFT, BOX_TOP, WIDTH - gap, clientHeight);
  define(inner, "getBoundingClientRect", () => () => innerRect);

  const scrollIntoView = vi.fn();
  let groups: HTMLElement[] = [];

  function setCount(count: number): void {
    inner.textContent = "";
    groups = [];
    for (let i = 0; i < count; i += 1) {
      const g = document.createElement("div");
      g.className = "chat-group user";
      const top = BOX_TOP + 40 + i * 300;
      const rect = mkRect(BOX_LEFT, top, 500, 100);
      define(g, "getBoundingClientRect", () => () => rect);
      define(g, "getClientRects", () => () => [rect]);
      g.scrollIntoView = scrollIntoView;
      const bubble = document.createElement("div");
      bubble.className = "chat-bubble";
      bubble.setAttribute("data-message-text", `问题 ${i + 1}`);
      g.append(bubble);
      inner.append(g);
      groups.push(g);
    }
  }
  setCount(options.count ?? 3);

  const rafQueue: Array<() => void> = [];
  const raf = vi.fn((callback: () => void) => {
    rafQueue.push(callback);
    return rafQueue.length;
  });
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const setTimeoutFn = vi.fn((callback: () => void) => {
    timerId += 1;
    timers.set(timerId, callback);
    return timerId as unknown as ReturnType<typeof setTimeout>;
  });
  const clearTimeoutFn = vi.fn();
  const domWatch = { watch: vi.fn(), unwatch: vi.fn() };

  const mm = createMetreMinimap({
    document,
    window,
    pane: () => pane,
    raf,
    domWatch,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
  });

  function flushRaf(): void {
    while (rafQueue.length) {
      const callback = rafQueue.shift();
      callback?.();
    }
  }

  return {
    mm,
    pane,
    thread,
    inner,
    get groups() {
      return groups;
    },
    setCount,
    raf,
    rafQueue,
    timers,
    setTimeoutFn,
    clearTimeoutFn,
    domWatch,
    scrollIntoView,
    flushRaf,
  };
}

function setMode(mode: string | null): void {
  if (mode === null) {
    document.documentElement.removeAttribute("data-laolao-mode");
  } else {
    document.documentElement.setAttribute("data-laolao-mode", mode);
  }
}

describe("constants", () => {
  it("exposes the legacy tuning constants", () => {
    expect({ MIN, READ_AT, GAP, W, NEED, EXTRA, CLIP }).toEqual({
      MIN: 3,
      READ_AT: 0.3,
      GAP: 3,
      W: 18,
      NEED: 26,
      EXTRA: 30,
      CLIP: 40,
    });
  });
});

describe("clip", () => {
  it("collapses whitespace and trims", () => {
    expect(clip("  a \n\t b   c  ")).toBe("a b c");
  });

  it("handles null, undefined and empty", () => {
    expect(clip(null)).toBe("");
    expect(clip(undefined)).toBe("");
    expect(clip("")).toBe("");
  });

  it("keeps text at exactly the limit", () => {
    const text = "x".repeat(CLIP);
    expect(clip(text)).toBe(text);
  });

  it("truncates beyond the limit and appends an ellipsis", () => {
    const text = "x".repeat(CLIP + 5);
    expect(clip(text)).toBe("x".repeat(CLIP) + "…");
  });

  it("counts by code point, not UTF-16 unit", () => {
    const emoji = "😀".repeat(CLIP + 1);
    expect(clip(emoji)).toBe("😀".repeat(CLIP) + "…");
  });

  it("honours a custom limit", () => {
    expect(clip("abcdef", 3)).toBe("abc…");
  });
});

describe("label", () => {
  it("numbers from one", () => {
    expect(label("你好", 0)).toBe("第 1 小节 · 你好");
    expect(label("你好", 4)).toBe("第 5 小节 · 你好");
  });

  it("omits the separator when text is blank", () => {
    expect(label("   ", 2)).toBe("第 3 小节");
    expect(label(null, 0)).toBe("第 1 小节");
  });

  it("clips long text inside the label", () => {
    expect(label("y".repeat(50), 0)).toBe(`第 1 小节 · ${"y".repeat(CLIP)}…`);
  });
});

describe("layout", () => {
  it("returns an empty result for no tops", () => {
    expect(
      layout({ tops: [], scrollTop: 0, clientHeight: 100, scrollHeight: 500, length: 200 }),
    ).toEqual({
      ticks: [],
      current: -1,
      band: { top: 0, height: 40 },
    });
  });

  it("maps tops proportionally into the rail", () => {
    const r = layout({
      tops: [0, 250, 500],
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(r.ticks).toEqual([0, 50, 100]);
  });

  it("enforces the 3px minimum gap", () => {
    const r = layout({
      tops: [0, 1, 2],
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(r.ticks).toEqual([0, GAP, GAP * 2]);
  });

  it("never places a tick beyond the rail span", () => {
    const r = layout({
      tops: [900, 1000, 5000],
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(Math.max(...r.ticks)).toBeLessThanOrEqual(200);
  });

  it("clamps negative tops to the top", () => {
    const r = layout({
      tops: [-50, 500],
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(r.ticks[0]).toBe(0);
  });

  it("picks current using the 30% read line", () => {
    const r = layout({
      tops: [0, 100, 200],
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(READ_AT).toBe(0.3);
    expect(r.current).toBe(0);
  });

  it("advances current past the read line", () => {
    const r = layout({
      tops: [0, 100, 200],
      scrollTop: 90,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(r.current).toBe(1);
  });

  it("selects the last section when scrolled to the bottom", () => {
    const r = layout({
      tops: [0, 400, 900],
      scrollTop: 900,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 200,
    });
    expect(r.current).toBe(2);
  });

  it("keeps the band at least 6px tall", () => {
    const r = layout({
      tops: [0],
      scrollTop: 0,
      clientHeight: 1,
      scrollHeight: 10000,
      length: 100,
    });
    expect(r.band.height).toBeGreaterThanOrEqual(6);
  });

  it("computes band top and height from the viewport", () => {
    const r = layout({
      tops: [0],
      scrollTop: 250,
      clientHeight: 500,
      scrollHeight: 1000,
      length: 200,
    });
    expect(r.band).toEqual({ top: 50, height: 100 });
  });

  it("tolerates a zero length rail", () => {
    const r = layout({
      tops: [0, 500],
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 1000,
      length: 0,
    });
    expect(r.ticks).toEqual([0, 0]);
    expect(r.band.top).toBe(0);
  });
});

const ROOT_ATTRS = [
  "data-laolao-mode",
  "data-pk-mmap",
  "data-laolao-startup-home",
  "data-pk-engine",
  "data-pk-wb-narrow",
  "data-pk-wb-view",
];

function resetDom(): void {
  document.body.innerHTML = "";
  for (const attr of ROOT_ATTRS) {
    document.documentElement.removeAttribute(attr);
  }
}

function railOf(): HTMLElement | null {
  return document.querySelector(".pk-mmap");
}

describe("paint", () => {
  it("draws nothing outside Metre", () => {
    resetDom();
    const h = makeHarness();
    h.mm.paint();
    expect(railOf()).toBeNull();
    expect(document.documentElement.dataset.pkMmap).toBeUndefined();
  });

  it("removes an existing rail when leaving Metre", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness();
    h.mm.paint();
    expect(railOf()).not.toBeNull();
    setMode("chat");
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("draws nothing with fewer than 3 user groups", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 2 });
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("draws nothing when the thread cannot scroll", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ clientHeight: 400, scrollHeight: 400 });
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("is blocked on the startup home", () => {
    resetDom();
    setMode("metre");
    document.documentElement.setAttribute("data-laolao-startup-home", "1");
    const h = makeHarness();
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("is blocked on an external engine bench", () => {
    resetDom();
    setMode("metre");
    document.documentElement.setAttribute("data-pk-engine", "on");
    const h = makeHarness();
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("is blocked on a narrow workbench in code view", () => {
    resetDom();
    setMode("metre");
    document.documentElement.setAttribute("data-pk-wb-narrow", "1");
    document.documentElement.setAttribute("data-pk-wb-view", "code");
    const h = makeHarness();
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("builds the rail, band and ticks", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const rail = railOf();
    expect(rail).not.toBeNull();
    expect(rail!.getAttribute("aria-label")).toBe("对话小节：点一根小节线跳到那一条提问");
    expect(rail!.querySelector(".pk-mmap__band")!.getAttribute("aria-hidden")).toBe("true");
    expect(rail!.querySelectorAll(".pk-mmap__tick")).toHaveLength(3);
    expect(rail!.style.left).toBe(`${100 + 600 - 4 - W}px`);
    expect(rail!.style.top).toBe("62px");
    expect(rail!.style.height).toBe("376px");
  });

  it("starts under the floating 环境 key when the two would overlap", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    const key = document.body.appendChild(document.createElement("button"));
    key.className = "pk-env-toggle";
    vi.spyOn(key, "getBoundingClientRect").mockReturnValue(new DOMRect(660, 52, 50, 28));
    h.mm.paint();
    expect(railOf()!.style.top).toBe("86px");
    key.remove();
  });

  it("marks the current tick and labels every tick", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const ticks = [...document.querySelectorAll<HTMLElement>(".pk-mmap__tick")];
    expect(ticks.map((t) => t.getAttribute("aria-label"))).toEqual([
      "第 1 小节 · 问题 1",
      "第 2 小节 · 问题 2",
      "第 3 小节 · 问题 3",
    ]);
    expect(ticks[0].getAttribute("aria-current")).toBe("location");
    expect(ticks[1].hasAttribute("aria-current")).toBe(false);
    expect(ticks.map((t) => t.dataset.index)).toEqual(["0", "1", "2"]);
  });

  it("switches to tight mode when the rail does not fit", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3, gap: 20 });
    h.mm.paint();
    expect(document.documentElement.dataset.pkMmap).toBe("tight");
    expect(railOf()).toBeNull();
    h.flushRaf();
    expect(railOf()).not.toBeNull();
    expect(document.documentElement.dataset.pkMmap).toBe("tight");
  });

  it("drops tight mode when there is room again", () => {
    resetDom();
    setMode("metre");
    document.documentElement.setAttribute("data-pk-mmap", "tight");
    const h = makeHarness({ count: 3, gap: 60 });
    h.mm.paint();
    expect(document.documentElement.dataset.pkMmap).toBeUndefined();
    h.flushRaf();
    expect(railOf()).not.toBeNull();
  });

  it("stops the rail above the input box", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    const input = document.createElement("div");
    input.className = "agent-chat__input";
    const ir = mkRect(100, 300, 500, 40);
    define(input, "getBoundingClientRect", () => () => ir);
    define(input, "getClientRects", () => () => [ir]);
    h.pane.append(input);
    h.mm.paint();
    expect(railOf()!.style.height).toBe(`${300 - 12 - 62}px`);
  });

  it("hides when the usable rail height is under 80px", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3, clientHeight: 100, scrollHeight: 2000 });
    h.mm.paint();
    expect(railOf()).toBeNull();
  });

  it("does not repaint when the signature is unchanged", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const tick = document.querySelector<HTMLElement>(".pk-mmap__tick")!;
    tick.title = "sentinel";
    h.mm.paint();
    expect(document.querySelector<HTMLElement>(".pk-mmap__tick")!.title).toBe("sentinel");
  });

  it("grows and shrinks the tick list with the groups", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    expect(document.querySelectorAll(".pk-mmap__tick")).toHaveLength(3);
    h.setCount(5);
    h.mm.paint();
    expect(document.querySelectorAll(".pk-mmap__tick")).toHaveLength(5);
    h.setCount(3);
    h.mm.paint();
    expect(document.querySelectorAll(".pk-mmap__tick")).toHaveLength(3);
  });

  it("schedules at most one frame per burst", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.schedule();
    h.mm.schedule();
    expect(h.raf).toHaveBeenCalledTimes(1);
    h.flushRaf();
    h.mm.schedule();
    expect(h.raf).toHaveBeenCalledTimes(2);
  });
});

describe("jump and interaction", () => {
  it("jumps to a section and flashes it for 1400ms", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    expect(h.mm.jump(1)).toBe(true);
    const g = h.groups[1];
    expect(h.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "auto" });
    expect(g.hasAttribute("data-pk-mmap-hit")).toBe(true);
    expect(h.setTimeoutFn).toHaveBeenCalledWith(expect.any(Function), 1400);
    h.timers.get(1)?.();
    expect(g.hasAttribute("data-pk-mmap-hit")).toBe(false);
  });

  it("returns false for a missing or disconnected section", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    expect(h.mm.jump(9)).toBe(false);
    h.groups[0].remove();
    expect(h.mm.jump(0)).toBe(false);
  });

  it("clears a previous flash timer before re-flashing", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    h.mm.jump(0);
    h.mm.jump(0);
    expect(h.clearTimeoutFn).toHaveBeenCalledWith(1);
    expect(h.setTimeoutFn).toHaveBeenCalledTimes(2);
  });

  it("jumps on click of a tick", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const tick = document.querySelectorAll<HTMLElement>(".pk-mmap__tick")[2];
    tick.click();
    expect(h.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(h.groups[2].hasAttribute("data-pk-mmap-hit")).toBe(true);
  });

  it("moves focus with ArrowUp and ArrowDown", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const ticks = [...document.querySelectorAll<HTMLElement>(".pk-mmap__tick")];
    ticks[1].focus();
    ticks[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(ticks[2]);
    ticks[2].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(ticks[1]);
  });

  it("keeps a focused question through earlier history appearing and disappearing", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 4 });
    const [earlier, first, question, next] = h.groups;
    earlier.remove();
    h.mm.paint();
    const tick = document.querySelectorAll<HTMLButtonElement>(".pk-mmap__tick")[1];
    tick.focus();

    h.inner.prepend(earlier);
    h.mm.paint();
    expect(document.activeElement).toBe(tick);
    expect(tick.dataset.index).toBe("2");
    expect(tick.getAttribute("aria-label")).toBe("第 3 小节 · 问题 3");
    tick.click();
    expect(question.hasAttribute("data-pk-mmap-hit")).toBe(true);
    expect(first.hasAttribute("data-pk-mmap-hit")).toBe(false);

    earlier.remove();
    h.mm.paint();
    expect(document.activeElement).toBe(tick);
    expect(tick.dataset.index).toBe("1");
    tick.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    (document.activeElement as HTMLButtonElement).click();
    expect(next.hasAttribute("data-pk-mmap-hit")).toBe(true);
  });

  it("keeps the same tick focused when its group moves to the end", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 4 });
    h.mm.paint();
    const tick = document.querySelectorAll<HTMLButtonElement>(".pk-mmap__tick")[1];
    tick.focus();
    h.inner.append(h.groups[1]);
    h.mm.paint();
    expect(document.activeElement).toBe(tick);
    expect(tick.dataset.index).toBe("3");
    tick.click();
    expect(h.groups[1].hasAttribute("data-pk-mmap-hit")).toBe(true);
  });

  it("disconnects a removed question's focused tick instead of activating its neighbor", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 4 });
    h.mm.paint();
    const tick = document.querySelectorAll<HTMLButtonElement>(".pk-mmap__tick")[1];
    tick.focus();
    h.groups[1].remove();
    h.mm.paint();
    expect(tick.isConnected).toBe(false);
    expect(railOf()!.contains(document.activeElement)).toBe(false);
    tick.click();
    expect(h.scrollIntoView).not.toHaveBeenCalled();
  });

  it("does not carry focus into replacement groups with identical labels and positions", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const tick = document.querySelectorAll<HTMLButtonElement>(".pk-mmap__tick")[1];
    tick.focus();
    h.setCount(3);
    h.mm.paint();
    expect(tick.isConnected).toBe(false);
    expect(railOf()!.contains(document.activeElement)).toBe(false);
    document.querySelectorAll<HTMLButtonElement>(".pk-mmap__tick")[1].click();
    expect(h.groups[1].hasAttribute("data-pk-mmap-hit")).toBe(true);
  });

  it("clamps ArrowUp at the first tick", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const ticks = [...document.querySelectorAll<HTMLElement>(".pk-mmap__tick")];
    ticks[0].focus();
    ticks[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(ticks[0]);
  });

  it("clamps ArrowDown at the last tick", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const ticks = [...document.querySelectorAll<HTMLElement>(".pk-mmap__tick")];
    ticks[2].focus();
    ticks[2].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(ticks[2]);
  });

  it("jumps to the ends with Home and End", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 4 });
    h.mm.paint();
    const ticks = [...document.querySelectorAll<HTMLElement>(".pk-mmap__tick")];
    ticks[2].focus();
    ticks[2].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(ticks[3]);
    ticks[3].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(ticks[0]);
  });

  it("ignores unrelated keys", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    const ticks = [...document.querySelectorAll<HTMLElement>(".pk-mmap__tick")];
    ticks[0].focus();
    ticks[0].dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(document.activeElement).toBe(ticks[0]);
  });

  it("ignores clicks outside ticks", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    railOf()!
      .querySelector(".pk-mmap__band")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(h.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("attach / detach / remove", () => {
  it("subscribes to domWatch and window events once", () => {
    resetDom();
    const h = makeHarness();
    h.mm.attach();
    h.mm.attach();
    expect(h.domWatch.watch).toHaveBeenCalledTimes(1);
    expect(h.domWatch.watch).toHaveBeenCalledWith(".chat-thread", expect.any(Function), {
      immediate: true,
      always: true,
    });
  });

  it("unsubscribes on detach and can reattach", () => {
    resetDom();
    const h = makeHarness();
    h.mm.attach();
    h.mm.detach();
    expect(h.domWatch.unwatch).toHaveBeenCalledWith(".chat-thread", expect.any(Function));
    h.mm.detach();
    expect(h.domWatch.unwatch).toHaveBeenCalledTimes(1);
    h.mm.attach();
    expect(h.domWatch.watch).toHaveBeenCalledTimes(2);
  });

  it("works without a domWatch dependency", () => {
    resetDom();
    const h = makeHarness();
    const mm = createMetreMinimap({
      document,
      window,
      pane: () => h.pane,
      raf: h.raf,
      setTimeout: h.setTimeoutFn,
      clearTimeout: h.clearTimeoutFn,
    });
    expect(() => {
      mm.attach();
      mm.detach();
    }).not.toThrow();
  });

  it("repaints on window resize", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.attach();
    window.dispatchEvent(new Event("resize"));
    expect(h.raf).toHaveBeenCalled();
  });

  it("repaints on mode and session changes", () => {
    resetDom();
    const h = makeHarness();
    h.mm.attach();
    window.dispatchEvent(new Event("laolao:modechange"));
    window.dispatchEvent(new Event("pinkie:session-selected"));
    expect(h.raf).toHaveBeenCalledTimes(1);
  });

  it("remove() tears down the rail and tight mode", () => {
    resetDom();
    setMode("metre");
    const h = makeHarness({ count: 3 });
    h.mm.paint();
    document.documentElement.setAttribute("data-pk-mmap", "tight");
    h.mm.remove();
    expect(railOf()).toBeNull();
    expect(document.documentElement.hasAttribute("data-pk-mmap")).toBe(false);
  });
});

describe("stylesheet", () => {
  const cssPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../styles/metre-minimap.css",
  );

  it("ships the migrated stylesheet", () => {
    const css = readFileSync(cssPath, "utf8");
    expect(css).toContain('html[data-laolao-mode="metre"] .pk-mmap');
    expect(css).toContain("@keyframes pk-mmap-hit");
  });

  it("never uses !important", () => {
    const css = readFileSync(cssPath, "utf8");
    expect(css).not.toContain("!important");
  });
});
