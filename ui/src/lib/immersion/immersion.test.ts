import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOLD,
  ENERGY_DECAY,
  HEART_GAP_MS,
  IN_CLASS_MS,
  MODES,
  NEAR_PX,
  RECENT_BOLD_LIMIT,
  SETTLE_MS,
  SHEEN_CLASS_MS,
  SHEEN_DELAY_MS,
  createImmersion,
  fixBold,
  fixRecentBold,
  isOff,
  modeOf,
  type Immersion,
  type ImmersionDeps,
} from "./index.ts";

// ---------------------------------------------------------------------------
// Fakes: fully controllable stand-ins for rAF, timers, and the mutation
// watcher so every test advances time and DOM mutations deterministically.
// ---------------------------------------------------------------------------

function createFakeRaf() {
  let nextId = 1;
  const queue = new Map<number, (time: number) => void>();
  return {
    requestAnimationFrame: (cb: (time: number) => void): number => {
      const id = nextId;
      nextId += 1;
      queue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number): void => {
      queue.delete(id);
    },
    step(timestamp: number): number {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) {
        cb(timestamp);
      }
      return entries.length;
    },
    pendingCount(): number {
      return queue.size;
    },
  };
}

function createFakeClock(start = 10_000) {
  let now = start;
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; due: number }>();
  return {
    now: (): number => now,
    setTimeout: (fn: () => void, ms: number): number => {
      const id = nextId;
      nextId += 1;
      timers.set(id, { fn, due: now + ms });
      return id;
    },
    clearTimeout: (id: number): void => {
      timers.delete(id);
    },
    advance(ms: number): number {
      now += ms;
      const due = [...timers.entries()]
        .filter(([, t]) => t.due <= now)
        .toSorted((a, b) => a[1].due - b[1].due);
      for (const [id] of due) {
        timers.delete(id);
      }
      for (const [, t] of due) {
        t.fn();
      }
      return due.length;
    },
    pendingCount(): number {
      return timers.size;
    },
  };
}

interface FakeObserveRecord {
  addedNodes: Element[];
}

function createFakeObserve() {
  const entries: Array<{
    target: Node;
    callback: (records: MutationRecord[]) => void;
    disconnected: boolean;
  }> = [];
  return {
    observe: (
      target: Node,
      _options: MutationObserverInit,
      callback: (records: MutationRecord[]) => void,
    ) => {
      const entry = { target, callback, disconnected: false };
      entries.push(entry);
      return {
        disconnect(): void {
          entry.disconnected = true;
        },
      };
    },
    trigger(target: Node, records: FakeObserveRecord[]): void {
      for (const entry of entries) {
        if (entry.target === target && !entry.disconnected) {
          entry.callback(records as unknown as MutationRecord[]);
        }
      }
    },
    isDisconnected(target: Node): boolean {
      const forTarget = entries.filter((e) => e.target === target);
      return forTarget.length > 0 && forTarget.every((e) => e.disconnected);
    },
  };
}

// jsdom (as pinned in this repo) has no Web Animations API: `Element.animate`
// is undefined. The source and this port call `.animate(...).finished` on
// purpose (verbatim-preserved per spec, no feature-detection added), so the
// test environment supplies a minimal polyfill — production code is
// untouched, this only patches the jsdom prototype for the test run.
let restoreAnimate: (() => void) | undefined;

function installAnimatePolyfill(): void {
  const proto = Element.prototype as unknown as {
    animate?: (...args: unknown[]) => { finished: Promise<void>; cancel(): void };
  };
  const original = proto.animate;
  proto.animate = function fakeAnimate() {
    return { finished: Promise.resolve(), cancel(): void {} };
  };
  restoreAnimate = () => {
    if (original) {
      proto.animate = original;
    } else {
      delete proto.animate;
    }
  };
}

// ---------------------------------------------------------------------------
// DOM fixtures
// ---------------------------------------------------------------------------

function buildChatDom(): {
  card: HTMLElement;
  buddy: HTMLElement;
  textarea: HTMLTextAreaElement;
  sendBtn: HTMLButtonElement;
  thread: HTMLElement;
} {
  const card = document.createElement("div");
  card.className = "card chat";

  const buddy = document.createElement("div");
  buddy.className = "pinkie-buddy";

  const combobox = document.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const textarea = document.createElement("textarea");
  combobox.append(textarea);

  const inputWrap = document.createElement("div");
  inputWrap.className = "agent-chat__input";
  const sendBtn = document.createElement("button");
  sendBtn.className = "chat-send-btn";
  inputWrap.append(combobox, sendBtn);

  const thread = document.createElement("div");
  thread.className = "chat-thread";

  card.append(buddy, inputWrap, thread);
  document.body.append(card);

  return { card, buddy, textarea, sendBtn, thread };
}

function stubRect(el: Element, rect: Partial<DOMRect>): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    toJSON: () => ({}),
    ...rect,
  } as DOMRect);
}

function createDeps(overrides: Partial<ImmersionDeps> = {}): ImmersionDeps & {
  raf: ReturnType<typeof createFakeRaf>;
  clock: ReturnType<typeof createFakeClock>;
  fakeObserve: ReturnType<typeof createFakeObserve>;
  reducedMotion: { value: boolean };
} {
  const raf = createFakeRaf();
  const clock = createFakeClock();
  const fakeObserve = createFakeObserve();
  const reducedMotion = { value: false };
  const deps: ImmersionDeps = {
    doc: document,
    win: window,
    matchMedia: (query: string) => ({ matches: query.includes("reduce") && reducedMotion.value }),
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    now: clock.now,
    setTimeout: clock.setTimeout as unknown as ImmersionDeps["setTimeout"],
    clearTimeout: clock.clearTimeout,
    observe: fakeObserve.observe,
    ...overrides,
  };
  return Object.assign(deps, { raf, clock, fakeObserve, reducedMotion });
}

function firePointerMove(
  target: Document | Element,
  clientX: number,
  clientY: number,
  pointerType = "mouse",
): void {
  target.dispatchEvent(
    new PointerEvent("pointermove", { clientX, clientY, pointerType, bubbles: true }),
  );
}

beforeEach(() => {
  installAnimatePolyfill();
});

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-r2-off");
  document.documentElement.removeAttribute("data-laolao-plain-composer");
  document.documentElement.removeAttribute("data-laolao-mode");
  restoreAnimate?.();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// MODES / modeOf
// ---------------------------------------------------------------------------

describe("MODES / modeOf", () => {
  it("lists the five legacy mode literals verbatim", () => {
    expect(MODES).toEqual(["chat", "project", "thinking", "learning", "unrestricted"]);
  });

  it.each(MODES)("reads a legal mode %s off the root element", (mode) => {
    document.documentElement.setAttribute("data-laolao-mode", mode);
    expect(modeOf(document.documentElement)).toBe(mode);
  });

  it("falls back to chat for an unrecognized value", () => {
    document.documentElement.setAttribute("data-laolao-mode", "bogus");
    expect(modeOf(document.documentElement)).toBe("chat");
  });

  it("falls back to chat when the attribute is missing", () => {
    expect(document.documentElement.hasAttribute("data-laolao-mode")).toBe(false);
    expect(modeOf(document.documentElement)).toBe("chat");
  });
});

// ---------------------------------------------------------------------------
// isOff
// ---------------------------------------------------------------------------

describe("isOff", () => {
  const matchMediaFalse = () => ({ matches: false });
  const matchMediaReduced = (query: string) => ({ matches: query.includes("reduce") });

  it("is false when none of the three conditions hold", () => {
    expect(isOff({ documentElement: document.documentElement, matchMedia: matchMediaFalse })).toBe(
      false,
    );
  });

  it("is true on prefers-reduced-motion alone", () => {
    expect(
      isOff({ documentElement: document.documentElement, matchMedia: matchMediaReduced }),
    ).toBe(true);
  });

  it("is true on data-r2-off alone", () => {
    document.documentElement.setAttribute("data-r2-off", "");
    expect(isOff({ documentElement: document.documentElement, matchMedia: matchMediaFalse })).toBe(
      true,
    );
  });

  it("is true on data-laolao-plain-composer alone", () => {
    document.documentElement.setAttribute("data-laolao-plain-composer", "");
    expect(isOff({ documentElement: document.documentElement, matchMedia: matchMediaFalse })).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------
// BOLD / fixBold
// ---------------------------------------------------------------------------

describe("fixBold", () => {
  it("wraps a normal bold span in <strong>", () => {
    const box = document.createElement("div");
    box.textContent = "这是 **重点** 内容";
    fixBold(box, document);
    expect(box.innerHTML).toBe("这是 <strong>重点</strong> 内容");
  });

  it("repairs ** glued to Chinese punctuation, e.g. **【方法】**：", () => {
    const box = document.createElement("div");
    box.textContent = "**【方法】**：先做这一步";
    fixBold(box, document);
    expect(box.innerHTML).toBe("<strong>【方法】</strong>：先做这一步");
  });

  it("does not touch text inside a code block", () => {
    const box = document.createElement("div");
    box.innerHTML = "<pre><code>const x = **2**;</code></pre>";
    const before = box.innerHTML;
    fixBold(box, document);
    expect(box.innerHTML).toBe(before);
  });

  it.each(["code", "pre", "textarea", "a"])("skips text nodes under a <%s> ancestor", (tag) => {
    const box = document.createElement("div");
    const wrapper = document.createElement(tag);
    wrapper.textContent = "**保持原样**";
    box.append(wrapper);
    const before = box.innerHTML;
    fixBold(box, document);
    expect(box.innerHTML).toBe(before);
  });

  it("does nothing to the DOM when there is no ** at all", () => {
    const box = document.createElement("div");
    box.textContent = "普通文字，没有加粗";
    const replaceWithSpy = vi.spyOn(Text.prototype, "replaceWith");
    fixBold(box, document);
    expect(replaceWithSpy).not.toHaveBeenCalled();
    expect(box.textContent).toBe("普通文字，没有加粗");
  });

  it("BOLD is reusable across calls despite being a global-flag regex (lastIndex reset)", () => {
    const first = document.createElement("div");
    first.textContent = "**一**";
    const second = document.createElement("div");
    second.textContent = "**二**";
    fixBold(first, document);
    fixBold(second, document);
    expect(first.innerHTML).toBe("<strong>一</strong>");
    expect(second.innerHTML).toBe("<strong>二</strong>");
    expect(BOLD.global).toBe(true);
  });
});

describe("fixRecentBold", () => {
  it("only processes the last 8 .chat-thread .chat-group .chat-text boxes", () => {
    const thread = document.createElement("div");
    thread.className = "chat-thread";
    const boxes: HTMLElement[] = [];
    for (let i = 0; i < 10; i += 1) {
      const group = document.createElement("div");
      group.className = "chat-group";
      const text = document.createElement("div");
      text.className = "chat-text";
      text.textContent = `**条目${i}**`;
      group.append(text);
      thread.append(group);
      boxes.push(text);
    }
    document.body.append(thread);

    fixRecentBold(document, RECENT_BOLD_LIMIT);

    for (let i = 0; i < 2; i += 1) {
      expect(boxes[i].innerHTML).toBe(`**条目${i}**`);
    }
    for (let i = 2; i < 10; i += 1) {
      expect(boxes[i].innerHTML).toBe(`<strong>条目${i}</strong>`);
    }
  });
});

// ---------------------------------------------------------------------------
// energy
// ---------------------------------------------------------------------------

describe("energy", () => {
  let dom: ReturnType<typeof buildChatDom>;
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  beforeEach(() => {
    dom = buildChatDom();
    stubRect(dom.card, { left: 0, top: 0, right: 500, bottom: 500, width: 500, height: 500 });
    stubRect(dom.buddy, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
    deps = createDeps();
    immersion = createImmersion(deps);
  });

  it("accumulates on composer input and caps at 1", () => {
    immersion.start();
    expect(immersion.energy).toBe(0);
    dom.textarea.dispatchEvent(new Event("input", { bubbles: true }));
    expect(immersion.energy).toBeCloseTo(0.12, 5);
    for (let i = 0; i < 20; i += 1) {
      dom.textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(immersion.energy).toBe(1);
  });

  it("flyAway sets energy to 0.6", () => {
    immersion.start();
    dom.textarea.value = "发送的文字";
    immersion.flyAway();
    expect(immersion.energy).toBe(0.6);
  });

  it("decays by ENERGY_DECAY each rAF frame", () => {
    immersion.start();
    dom.textarea.dispatchEvent(new Event("input", { bubbles: true }));
    const after1 = immersion.energy;
    expect(after1).toBeCloseTo(0.12, 5);
    deps.raf.step(1);
    expect(immersion.energy).toBeCloseTo(0.12 * ENERGY_DECAY, 5);
    deps.raf.step(2);
    expect(immersion.energy).toBeCloseTo(0.12 * ENERGY_DECAY * ENERGY_DECAY, 5);
  });

  it("zeroes out below ENERGY_FLOOR and stops requesting further frames", () => {
    immersion.start();
    // Bump just above the floor so one more decay step drops it under threshold.
    dom.textarea.dispatchEvent(new Event("input", { bubbles: true }));
    // Drive enough frames to cross under ENERGY_FLOOR.
    let guard = 0;
    while (immersion.energy > 0 && guard < 500) {
      deps.raf.step(guard);
      guard += 1;
    }
    expect(immersion.energy).toBe(0);
    expect(deps.raf.pendingCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// pointer
// ---------------------------------------------------------------------------

describe("pointer", () => {
  let dom: ReturnType<typeof buildChatDom>;
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  beforeEach(() => {
    dom = buildChatDom();
    stubRect(dom.card, { left: 100, top: 100, right: 400, bottom: 400, width: 300, height: 300 });
    stubRect(dom.buddy, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
    deps = createDeps();
    immersion = createImmersion(deps);
    immersion.start();
  });

  it("writes relative coordinates when the pointer is inside .card.chat", () => {
    firePointerMove(document, 150, 160);
    deps.raf.step(1);
    expect(immersion.pointer).toEqual({ x: 50, y: 60, t: deps.clock.now() });
  });

  it("is null when the pointer is outside .card.chat", () => {
    immersion.setPointer({ x: 1, y: 1, t: 0 });
    firePointerMove(document, 10, 10);
    deps.raf.step(1);
    expect(immersion.pointer).toBeNull();
  });

  it("does not write for a touch pointer", () => {
    firePointerMove(document, 150, 160, "touch");
    expect(deps.raf.pendingCount()).toBe(0);
    expect(immersion.pointer).toBeNull();
  });

  it("setPointer sets the value directly", () => {
    const value = { x: 9, y: 9, t: 123 };
    immersion.setPointer(value);
    expect(immersion.pointer).toBe(value);
    immersion.setPointer(null);
    expect(immersion.pointer).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// nearBuddy (driven indirectly through pointermove)
// ---------------------------------------------------------------------------

describe("nearBuddy", () => {
  let dom: ReturnType<typeof buildChatDom>;
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  beforeEach(() => {
    dom = buildChatDom();
    stubRect(dom.card, { left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000 });
    // Buddy is a 40x40 box at (200,200)-(240,240).
    stubRect(dom.buddy, { left: 200, top: 200, right: 240, bottom: 240, width: 40, height: 40 });
    deps = createDeps();
    immersion = createImmersion(deps);
    immersion.start();
  });

  it("toggles is-near when within NEAR_PX of the buddy", () => {
    // (250, 220) is 10px right of the buddy's right edge -> within 70px.
    firePointerMove(document, 250, 220);
    deps.raf.step(1);
    expect(dom.buddy.classList.contains("is-near")).toBe(true);

    // Far away: clears is-near.
    firePointerMove(document, 250 + NEAR_PX + 50, 220);
    deps.raf.step(2);
    expect(dom.buddy.classList.contains("is-near")).toBe(false);
  });

  it("floats a heart only directly over the buddy, respecting the 5000ms cooldown", () => {
    const bodyAppendSpy = vi.spyOn(document.body, "append");
    firePointerMove(document, 220, 220); // inside the buddy's rect -> "over"
    deps.raf.step(1);
    expect(bodyAppendSpy).toHaveBeenCalledTimes(1);
    expect((bodyAppendSpy.mock.calls[0][0] as HTMLElement).className).toBe(
      "r3-mark r3-mark--heart",
    );

    // Immediately again: still within the cooldown window, no new heart.
    firePointerMove(document, 221, 221);
    deps.raf.step(2);
    expect(bodyAppendSpy).toHaveBeenCalledTimes(1);

    // After the cooldown elapses, hovering again floats another heart.
    deps.clock.advance(HEART_GAP_MS + 1);
    firePointerMove(document, 222, 222);
    deps.raf.step(3);
    expect(bodyAppendSpy).toHaveBeenCalledTimes(2);
  });

  it("does not float a heart while the buddy is sleepy", () => {
    dom.buddy.dataset.state = "sleepy";
    const bodyAppendSpy = vi.spyOn(document.body, "append");
    firePointerMove(document, 220, 220);
    deps.raf.step(1);
    expect(bodyAppendSpy).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// floatMark
// ---------------------------------------------------------------------------

describe("floatMark", () => {
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  beforeEach(() => {
    buildChatDom();
    deps = createDeps();
    immersion = createImmersion(deps);
  });

  it("appends a span with the kind-specific class, position, and one of the two SVGs, then removes it once its animation finishes", async () => {
    immersion.floatMark(10, 20, "heart");
    const mark = document.body.querySelector(".r3-mark") as HTMLElement;
    expect(mark).not.toBeNull();
    expect(mark.className).toBe("r3-mark r3-mark--heart");
    expect(mark.style.left).toBe("10px");
    expect(mark.style.top).toBe("20px");
    expect(mark.innerHTML).toContain("<svg");
    expect(mark.innerHTML).toContain("M12 20s-7-4.4-7-10");

    await Promise.resolve();
    await Promise.resolve();
    expect(document.body.querySelector(".r3-mark")).toBeNull();
  });

  it("uses the sparkle SVG for kind sparkle", () => {
    immersion.floatMark(1, 2, "sparkle");
    const mark = document.body.querySelector(".r3-mark") as HTMLElement;
    expect(mark.className).toBe("r3-mark r3-mark--sparkle");
    expect(mark.innerHTML).toContain("M12 3l1.8 6.2L20 11");
  });

  it("does nothing when immersion is off", () => {
    deps.reducedMotion.value = true;
    immersion.floatMark(1, 2, "heart");
    expect(document.body.querySelector(".r3-mark")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// flyAway
// ---------------------------------------------------------------------------

describe("flyAway", () => {
  let dom: ReturnType<typeof buildChatDom>;
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  beforeEach(() => {
    dom = buildChatDom();
    stubRect(dom.textarea, { left: 5, top: 6, right: 105, bottom: 56, width: 100, height: 50 });
    deps = createDeps();
    immersion = createImmersion(deps);
  });

  it.each([
    { guard: "isComposing", isComposing: true, keyCode: 13 },
    { guard: "keyCode 229", isComposing: false, keyCode: 229 },
  ])(
    "ignores IME Enter ($guard), then animates the next ordinary Enter",
    ({ isComposing, keyCode }) => {
      const { textarea } = dom;
      textarea.value = "输入法合成的文字";
      immersion.start();
      try {
        const confirmed = new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          isComposing,
        });
        Object.defineProperty(confirmed, "keyCode", { value: keyCode });
        textarea.dispatchEvent(confirmed);
        expect(document.body.querySelector(".r3-ghost")).toBeNull();
        expect(immersion.energy).toBe(0);

        textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(document.body.querySelector(".r3-ghost")?.textContent).toBe(textarea.value);
        expect(immersion.energy).toBe(0.6);
      } finally {
        immersion.dispose();
      }
    },
  );

  it("does not send when immersion is off", () => {
    deps.reducedMotion.value = true;
    dom.textarea.value = "文字";
    immersion.flyAway();
    expect(document.body.querySelector(".r3-ghost")).toBeNull();
    expect(immersion.energy).toBe(0);
  });

  it("does not send when the textarea is empty", () => {
    dom.textarea.value = "   ";
    immersion.flyAway();
    expect(document.body.querySelector(".r3-ghost")).toBeNull();
    expect(immersion.energy).toBe(0);
  });

  it("creates a .r3-ghost with the text and sets energy to 0.6 when sent", () => {
    dom.textarea.value = "发送的内容";
    immersion.flyAway();
    const ghost = document.body.querySelector(".r3-ghost") as HTMLElement;
    expect(ghost).not.toBeNull();
    expect(ghost.textContent).toBe("发送的内容");
    expect(ghost.style.left).toBe("5px");
    expect(ghost.style.top).toBe("6px");
    expect(ghost.style.width).toBe("100px");
    expect(immersion.energy).toBe(0.6);
  });
});

// ---------------------------------------------------------------------------
// sheen
// ---------------------------------------------------------------------------

describe("sheen", () => {
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;
  let thread: HTMLElement;

  function appendAssistantBubble(className = ""): HTMLElement {
    const group = document.createElement("div");
    group.className = "chat-group assistant";
    const bubble = document.createElement("div");
    bubble.className = `chat-bubble ${className}`.trim();
    group.append(bubble);
    thread.append(group);
    return bubble;
  }

  beforeEach(() => {
    buildChatDom();
    thread = document.querySelector(".chat-thread") as HTMLElement;
    deps = createDeps();
    immersion = createImmersion(deps);
  });

  it("re-adds r3-sheen on the last matching bubble (forcing a reflow) and clears it after 1500ms", () => {
    appendAssistantBubble();
    const last = appendAssistantBubble();
    last.classList.add("r3-sheen");

    immersion.sheen();
    expect(last.classList.contains("r3-sheen")).toBe(true);

    deps.clock.advance(SHEEN_CLASS_MS);
    expect(last.classList.contains("r3-sheen")).toBe(false);
  });

  it("ignores a tool-shell bubble and a timeline-step group", () => {
    const group = document.createElement("div");
    group.className = "chat-group assistant";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble chat-bubble--tool-shell";
    group.append(bubble);
    thread.append(group);

    immersion.sheen();
    expect(bubble.classList.contains("r3-sheen")).toBe(false);
  });

  it("does nothing when immersion is off", () => {
    const last = appendAssistantBubble();
    deps.reducedMotion.value = true;
    immersion.sheen();
    expect(last.classList.contains("r3-sheen")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// tick
// ---------------------------------------------------------------------------

describe("tick", () => {
  let dom: ReturnType<typeof buildChatDom>;
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  beforeEach(() => {
    dom = buildChatDom();
    deps = createDeps();
    immersion = createImmersion(deps);
  });

  it("triggers sheen 260ms after running flips from true to false", () => {
    const group = document.createElement("div");
    group.className = "chat-group assistant";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    group.append(bubble);
    dom.thread.append(group);

    const stopBtn = document.createElement("button");
    stopBtn.className = "chat-send-btn chat-send-btn--stop";
    document.body.append(stopBtn);

    immersion.tick(); // running = true, wasRunning becomes true
    stopBtn.remove(); // now not running
    immersion.tick(); // wasRunning (true) -> running (false): schedules sheen

    deps.clock.advance(SHEEN_DELAY_MS);
    expect(bubble.classList.contains("r3-sheen")).toBe(true);
  });

  it("does not trigger sheen when running flips the other way (false -> true)", () => {
    const group = document.createElement("div");
    group.className = "chat-group assistant";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    group.append(bubble);
    dom.thread.append(group);

    immersion.tick(); // running = false, wasRunning becomes false
    const stopBtn = document.createElement("button");
    stopBtn.className = "chat-send-btn chat-send-btn--stop";
    document.body.append(stopBtn);
    immersion.tick(); // false -> true: no sheen scheduled

    deps.clock.advance(2000);
    expect(bubble.classList.contains("r3-sheen")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// watchThread (driven through start()/tick() + the injected observe)
// ---------------------------------------------------------------------------

describe("watchThread", () => {
  let dom: ReturnType<typeof buildChatDom>;
  let deps: ReturnType<typeof createDeps>;
  let immersion: Immersion;

  function makeGroup(isUser: boolean): HTMLElement {
    const g = document.createElement("div");
    g.className = isUser ? "chat-group user" : "chat-group assistant";
    return g;
  }

  beforeEach(() => {
    dom = buildChatDom();
    deps = createDeps();
    immersion = createImmersion(deps);
    immersion.start(); // registers the observer on .chat-thread via watchThread()
    deps.clock.advance(SETTLE_MS + 1); // clear the initial settle window
  });

  it("marks 1-2 newly added chat-groups with r3-in + direction class, then clears after 900ms", () => {
    const g1 = makeGroup(true);
    const g2 = makeGroup(false);
    dom.thread.append(g1, g2);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [g1, g2] }]);

    expect(g1.classList.contains("r3-in")).toBe(true);
    expect(g1.classList.contains("r3-in--user")).toBe(true);
    expect(g2.classList.contains("r3-in")).toBe(true);
    expect(g2.classList.contains("r3-in--assistant")).toBe(true);

    deps.clock.advance(IN_CLASS_MS);
    expect(g1.classList.contains("r3-in")).toBe(false);
    expect(g1.classList.contains("r3-in--user")).toBe(false);
    expect(g2.classList.contains("r3-in")).toBe(false);
  });

  it("does not animate when more than 2 groups arrive at once", () => {
    const groups = [makeGroup(true), makeGroup(false), makeGroup(false)];
    dom.thread.append(...groups);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: groups }]);
    for (const g of groups) {
      expect(g.classList.contains("r3-in")).toBe(false);
    }
  });

  it("does not animate during the 1200ms settle window after a thread swap", () => {
    // Swap in a brand new .chat-thread element -> re-triggers watchThread() on next tick.
    const newThread = document.createElement("div");
    newThread.className = "chat-thread";
    dom.thread.replaceWith(newThread);
    immersion.tick(); // detects the swap, resets settledAt to now + SETTLE_MS

    const g1 = makeGroup(true);
    newThread.append(g1);
    deps.fakeObserve.trigger(newThread, [{ addedNodes: [g1] }]);
    expect(g1.classList.contains("r3-in")).toBe(false);

    deps.clock.advance(SETTLE_MS + 1);
    const g2 = makeGroup(true);
    newThread.append(g2);
    deps.fakeObserve.trigger(newThread, [{ addedNodes: [g2] }]);
    expect(g2.classList.contains("r3-in")).toBe(true);
  });

  it("observes .chat-thread-inner when present inside .chat-thread", () => {
    const inner = document.createElement("div");
    inner.className = "chat-thread-inner";
    dom.thread.append(inner);
    immersion.tick();
    deps.clock.advance(SETTLE_MS + 1);

    const g = makeGroup(true);
    inner.append(g);
    deps.fakeObserve.trigger(inner, [{ addedNodes: [g] }]);
    expect(g.classList.contains("r3-in--user")).toBe(true);
  });

  it("animates a freshly sent user group even during the initial settle window", () => {
    const newThread = document.createElement("div");
    newThread.className = "chat-thread";
    const inner = document.createElement("div");
    inner.className = "chat-thread-inner";
    newThread.append(inner);
    dom.thread.replaceWith(newThread);
    immersion.tick();

    dom.textarea.value = "第一条消息";
    immersion.flyAway();
    const g = makeGroup(true);
    g.textContent = "第一条消息";
    inner.append(g);
    deps.fakeObserve.trigger(inner, [{ addedNodes: [g] }]);
    expect(g.classList.contains("r3-in--user")).toBe(true);
  });

  it("marks durable optimistic-swap replacement as r3-settled instead of replaying r3-in--user", () => {
    const optimistic = makeGroup(true);
    optimistic.textContent = "测试羽化";
    dom.thread.append(optimistic);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [optimistic] }]);
    expect(optimistic.classList.contains("r3-in--user")).toBe(true);

    const durable = makeGroup(true);
    durable.textContent = "测试羽化";
    optimistic.replaceWith(durable);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [durable], removedNodes: [optimistic] }]);
    expect(durable.classList.contains("r3-in--user")).toBe(false);
    expect(durable.classList.contains("r3-settled")).toBe(true);
  });

  it("marks durable stream-to-final assistant swap as r3-settled instead of replaying r3-in--assistant", () => {
    const streaming = makeGroup(false);
    streaming.innerHTML = '<div class="chat-bubble streaming">还在写</div>';
    dom.thread.append(streaming);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [streaming] }]);
    expect(streaming.classList.contains("r3-in--assistant")).toBe(true);

    const durable = makeGroup(false);
    durable.innerHTML = '<div class="chat-bubble">写完了</div>';
    streaming.replaceWith(durable);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [durable], removedNodes: [streaming] }]);
    expect(durable.classList.contains("r3-in--assistant")).toBe(false);
    expect(durable.classList.contains("r3-settled")).toBe(true);
  });

  it("keeps user and assistant bubble entrance active under Lite Mode / reduced motion", () => {
    document.documentElement.setAttribute("data-pinkie-lite-mode", "");
    deps.reducedMotion.value = true;
    try {
      const userGroup = makeGroup(true);
      const assistantGroup = makeGroup(false);
      dom.thread.append(userGroup, assistantGroup);
      deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [userGroup, assistantGroup] }]);
      expect(userGroup.classList.contains("r3-in--user")).toBe(true);
      expect(assistantGroup.classList.contains("r3-in--assistant")).toBe(true);
    } finally {
      document.documentElement.removeAttribute("data-pinkie-lite-mode");
    }
  });
});

// ---------------------------------------------------------------------------
// start() / dispose()
// ---------------------------------------------------------------------------

describe("start / dispose", () => {
  it("registers listeners on start() and removes the same ones on dispose()", () => {
    buildChatDom();
    const deps = createDeps();
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const immersion = createImmersion(deps);

    immersion.start();
    const addedTypes = addSpy.mock.calls.map((call) => call[0]).toSorted();
    expect(addedTypes).toEqual(
      ["input", "keydown", "pointerdown", "pointermove", "visibilitychange"].toSorted(),
    );

    immersion.dispose();
    const removedTypes = removeSpy.mock.calls.map((call) => call[0]).toSorted();
    expect(removedTypes).toEqual(addedTypes);
  });

  it("calls disconnect() on the observer returned by deps.observe after dispose()", () => {
    const dom = buildChatDom();
    const deps = createDeps();
    const immersion = createImmersion(deps);
    immersion.start();
    expect(deps.fakeObserve.isDisconnected(dom.thread)).toBe(false);
    immersion.dispose();
    expect(deps.fakeObserve.isDisconnected(dom.thread)).toBe(true);
  });

  it("cancels pending rAF and timers, and clears pointer, on dispose()", () => {
    const dom = buildChatDom();
    stubRect(dom.card, { left: 0, top: 0, right: 500, bottom: 500, width: 500, height: 500 });
    stubRect(dom.buddy, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
    const deps = createDeps();
    const immersion = createImmersion(deps);
    immersion.start();

    immersion.setPointer({ x: 1, y: 1, t: 0 });
    dom.textarea.dispatchEvent(new Event("input", { bubbles: true })); // schedules an energy rAF
    firePointerMove(document, 10, 10); // schedules a pointer-move rAF
    expect(deps.raf.pendingCount()).toBeGreaterThan(0);

    const g = document.createElement("div");
    g.className = "chat-group user";
    deps.clock.advance(SETTLE_MS + 1);
    dom.thread.append(g);
    deps.fakeObserve.trigger(dom.thread, [{ addedNodes: [g] }]); // schedules a 900ms clear timeout
    expect(deps.clock.pendingCount()).toBeGreaterThan(0);

    immersion.dispose();
    expect(deps.raf.pendingCount()).toBe(0);
    expect(deps.clock.pendingCount()).toBe(0);
    expect(immersion.pointer).toBeNull();
  });

  it("calls the optional poll(tick, 300) registration from start() when deps.poll is provided", () => {
    buildChatDom();
    const pollFn = vi.fn<(fn: () => void, ms: number) => void>();
    const deps = createDeps({ poll: pollFn });
    const immersion = createImmersion(deps);
    immersion.start();
    expect(pollFn).toHaveBeenCalledTimes(1);
    expect(pollFn.mock.calls[0][1]).toBe(300);
  });
});
