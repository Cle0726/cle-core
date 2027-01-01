/* @vitest-environment jsdom */

// K6 chat viewport: native replacement for super-pinkie laolao-perf.js.
// jsdom has no layout, so each test builds a fake one: rows stack by height,
// the thread clamps scrollTop like a browser, and frames run when flushed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { OFFSCREEN_BUFFER_PX } from "../../lib/perf-keys.ts";
import { installChatViewport } from "./chat-viewport-boot.ts";
import {
  createChatViewport,
  OFFSCREEN_ATTR,
  type ChatViewport,
  type ChatViewportOptions,
  type ChatViewportScrollState,
} from "./chat-viewport.ts";

const CLIENT_HEIGHT = 300;
const BRIDGE = "__pinkieChatViewport";

type Pane = HTMLElement & { state?: ChatViewportScrollState; updateComplete?: Promise<boolean> };

class FakeIO {
  static last: FakeIO | null = null;
  observed = new Set<Element>();
  disconnected = false;
  readonly root = null;
  readonly rootMargin: string;
  readonly thresholds = [];
  constructor(
    readonly callback: IntersectionObserverCallback,
    init?: IntersectionObserverInit,
  ) {
    this.rootMargin = init?.rootMargin ?? "";
    FakeIO.last = this;
  }
  observe(el: Element) {
    this.observed.add(el);
  }
  unobserve(el: Element) {
    this.observed.delete(el);
  }
  disconnect() {
    this.disconnected = true;
    this.observed.clear();
  }
  takeRecords() {
    return [];
  }
  fire(el: Element, isIntersecting: boolean) {
    this.callback(
      [{ target: el, isIntersecting } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

class FakeRO {
  static last: FakeRO | null = null;
  disconnected = false;
  constructor(readonly callback: ResizeObserverCallback) {
    FakeRO.last = this;
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
  fire() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

const rect = (top: number, height: number, width: number): DOMRect =>
  ({
    top,
    bottom: top + height,
    left: 0,
    right: width,
    width,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

function harness(state: ChatViewportScrollState = { chatUserNearBottom: false }) {
  const frames = new Map<number, () => void>();
  let nextFrame = 1;
  let width = 800;
  let top = 0;
  const pane = document.createElement("openclaw-chat-pane") as Pane;
  pane.state = state;
  pane.updateComplete = Promise.resolve(true);
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  const inner = document.createElement("div");
  inner.className = "chat-thread-inner";
  thread.append(inner);
  pane.append(thread);
  document.body.append(pane);

  const rows = () =>
    Array.from(
      inner.querySelectorAll<HTMLElement>(":scope > .chat-group, :scope > .chat-virtual-row"),
    );
  const heightOf = (el: HTMLElement) => Number(el.dataset.h);
  const total = () => rows().reduce((sum, el) => sum + heightOf(el), 0);
  Object.defineProperty(thread, "clientHeight", { get: () => CLIENT_HEIGHT });
  Object.defineProperty(thread, "scrollHeight", {
    get: () => Math.max(total(), CLIENT_HEIGHT),
  });
  Object.defineProperty(thread, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = Math.max(0, Math.min(value, Math.max(total(), CLIENT_HEIGHT) - CLIENT_HEIGHT));
    },
  });
  thread.getBoundingClientRect = () => rect(0, CLIENT_HEIGHT, width);

  const row = (key: string, height = 100, extra?: (el: HTMLElement) => void): HTMLElement => {
    const el = document.createElement("div");
    el.className = inner.classList.contains("chat-thread-inner--virtual")
      ? "chat-virtual-row"
      : "chat-group";
    el.dataset.messageId = key;
    el.dataset.h = String(height);
    el.getBoundingClientRect = () => {
      let offset = 0;
      for (const other of rows()) {
        if (other === el) {
          break;
        }
        offset += heightOf(other);
      }
      return rect(offset - top, heightOf(el), width);
    };
    extra?.(el);
    return el;
  };

  const options: ChatViewportOptions = {
    document,
    view: new EventTarget() as unknown as Window,
    frame: (callback) => {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    },
    cancelFrame: (id) => frames.delete(id),
    IntersectionObserver: FakeIO as unknown as ChatViewportOptions["IntersectionObserver"],
    ResizeObserver: FakeRO as unknown as ChatViewportOptions["ResizeObserver"],
  };

  const flush = async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      if (!frames.size) {
        return;
      }
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) {
        callback();
      }
    }
  };

  return {
    pane,
    thread,
    inner,
    state,
    row,
    flush,
    frames,
    addRows: (keys: string[], height = 100) => {
      inner.append(...keys.map((key) => row(key, height)));
    },
    setWidth: (value: number) => {
      width = value;
    },
    options,
  };
}

let viewport: ChatViewport | null = null;

afterEach(() => {
  viewport?.dispose();
  viewport = null;
  FakeIO.last = null;
  FakeRO.last = null;
  document.body.innerHTML = "";
});

function start(h: ReturnType<typeof harness>): ChatViewport {
  viewport = createChatViewport(h.options);
  viewport.install();
  return viewport;
}

describe("native virtual rows", () => {
  it("reports eighteen mounted rows without touching the virtualizer's scroll or observers", async () => {
    const h = harness({
      sessionKey: "synthetic-virtual",
      chatUserNearBottom: false,
      chatFollowLocked: true,
    });
    h.inner.classList.add("chat-thread-inner--virtual");
    h.addRows(Array.from({ length: 18 }, (_, index) => `message-${index}`));
    h.thread.scrollTop = 450;
    const children = [...h.inner.children];
    const vp = start(h);
    await h.flush();
    expect(FakeIO.last).toBeNull();
    expect(FakeRO.last).toBeNull();
    expect(vp.inspect()).toEqual([{ native: true, observed: 0, mountedRows: 18 }]);
    expect(vp.capture(h.pane)).toEqual({ native: true });
    expect(
      vp.preserve(h.pane, () => {
        h.thread.scrollTop = 725;
        return "unchanged";
      }),
    ).toBe("unchanged");
    vp.restore(vp.capture(h.pane));
    vp.follow(h.pane);
    h.setWidth(400);
    (h.options.view as unknown as EventTarget).dispatchEvent(new Event("resize"));
    vp.sync(h.pane);
    await h.flush();
    expect(h.thread.scrollTop).toBe(725);
    expect([...h.inner.children]).toEqual(children);
    expect(h.inner.querySelectorAll(`[${OFFSCREEN_ATTR}]`)).toHaveLength(0);
    expect(h.state.chatIsProgrammaticScroll).toBeUndefined();
    expect(h.thread.style.getPropertyValue("overflow-anchor")).toBe("");
  });
  it("reconciles a reused inner when its virtual ownership changes without explicit resolve", async () => {
    const h = harness();
    h.addRows(Array.from({ length: 18 }, (_, index) => `message-${index}`));
    h.thread.scrollTop = 450;
    const vp = start(h);
    await h.flush();
    const oldObserver = FakeIO.last!;
    const oldResize = FakeRO.last!;
    const capture = vp.capture(h.pane);
    const first = h.inner.firstElementChild as HTMLElement;
    oldObserver.fire(first, false);
    expect(first.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
    h.inner.classList.add("chat-thread-inner--virtual");
    for (const row of h.inner.children) {
      row.className = "chat-virtual-row";
    }
    expect(vp.inspect()).toEqual([{ native: true, observed: 0, mountedRows: 18 }]);
    expect(oldObserver.disconnected).toBe(true);
    expect(oldResize.disconnected).toBe(true);
    expect(first.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    h.thread.scrollTop = 725;
    oldObserver.fire(first, false);
    vp.restore(capture);
    await h.flush();
    expect(h.thread.style.getPropertyValue("overflow-anchor")).toBe("");
    expect(h.thread.scrollTop).toBe(725);
    expect(first.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    const virtualSnapshot = vp.capture(h.pane);
    h.inner.classList.remove("chat-thread-inner--virtual");
    for (const row of h.inner.children) {
      row.className = "chat-group";
    }
    expect(vp.inspect()[0]?.native).toBe(false);
    vp.restore(virtualSnapshot);
    await h.flush();
    expect(vp.inspect()).toEqual([{ native: false, observed: 18, mountedRows: 18 }]);
    expect(h.thread.scrollTop).toBe(725);
  });
});

describe("createChatViewport scroll anchors", () => {
  it("keeps the reader on the same row when history is prepended", async () => {
    const h = harness();
    h.addRows(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    h.thread.scrollTop = 400;
    const vp = start(h);
    const value = vp.preserve(h.pane, () => {
      h.inner.prepend(h.row("y"), h.row("z"));
      return "kept";
    });
    expect(value).toBe("kept");
    expect(h.thread.style.getPropertyValue("overflow-anchor")).toBe("none");
    await h.flush();
    expect(h.thread.scrollTop).toBe(600);
    // The clamp/restore is reported as programmatic, then released next frame.
    expect(h.state.chatLastScrollTop).toBe(600);
    expect(h.state.chatProgrammaticScrollTarget).toBe(600 + CLIENT_HEIGHT);
    expect(h.state.chatIsProgrammaticScroll).toBe(false);
    expect(h.thread.style.getPropertyValue("overflow-anchor")).toBe("");
  });

  it("finds the anchor again by message key when Lit replaced the node", async () => {
    const h = harness();
    h.addRows(["a", "b", "c", "d", "e", "f", "g"]);
    h.thread.scrollTop = 200;
    const vp = start(h);
    vp.preserve(h.pane, () => {
      const old = h.inner.querySelector<HTMLElement>('[data-message-id="c"]');
      old?.replaceWith(h.row("c"));
      h.inner.prepend(h.row("z", 50));
    });
    await h.flush();
    expect(h.thread.scrollTop).toBe(250);
  });

  it("does not guess a position when every visible row was removed", async () => {
    const h = harness();
    h.addRows(["a", "b", "c", "d", "e", "f", "g", "h"]);
    h.thread.scrollTop = 300;
    const vp = start(h);
    vp.preserve(h.pane, () => {
      for (const key of ["d", "e", "f"]) {
        h.inner.querySelector(`[data-message-id="${key}"]`)?.remove();
      }
      h.inner.prepend(h.row("z"));
    });
    await h.flush();
    expect(h.thread.scrollTop).toBe(300);
  });

  it("follows to the bottom when the reader is at the bottom", async () => {
    const h = harness({ chatUserNearBottom: true });
    h.addRows(["a", "b", "c", "d", "e"]);
    h.thread.scrollTop = 200;
    const vp = start(h);
    vp.preserve(h.pane, () => h.inner.append(h.row("f", 250)));
    await h.flush();
    expect(h.thread.scrollTop).toBe(450);
  });

  it.each([true, false])(
    "distinguishes a tool fold from reader input (guard active: %s)",
    (active) => {
      const state = {
        chatUserNearBottom: true,
        chatRunId: "live",
        chatToolMessages: [{}],
        chatIsProgrammaticScroll: active,
        chatLastScrollTop: 300,
        chatProgrammaticScrollTarget: 600,
      };
      const h = harness(state);
      h.addRows(["a", "b", "c", "d", "e", "f", "g"]);
      h.thread.scrollTop = 300;
      start(h).sync(h.pane);
      h.thread.scrollTop = 170;
      h.thread.dispatchEvent(new Event("scroll"));
      expect(state.chatLastScrollTop).toBe(170);
      expect(state.chatProgrammaticScrollTarget).toBe(470);
      h.thread.dispatchEvent(new Event("wheel"));
      h.thread.scrollTop = 120;
      h.thread.dispatchEvent(new Event("scroll"));
      expect(state.chatLastScrollTop).toBe(170);
      expect(state.chatIsProgrammaticScroll).toBe(false);
      // The reader returns to the bottom and native auto-follow resumes.
      // An earlier wheel event must not disable clamp handling for this pane.
      h.thread.scrollTop = 400;
      h.thread.dispatchEvent(new Event("scroll"));
      state.chatIsProgrammaticScroll = true;
      state.chatLastScrollTop = 400;
      state.chatProgrammaticScrollTarget = 700;
      h.thread.scrollTop = 250;
      h.thread.dispatchEvent(new Event("scroll"));
      expect(state.chatLastScrollTop).toBe(250);
      expect(state.chatProgrammaticScrollTarget).toBe(550);
      state.chatFollowLocked = true;
      h.thread.scrollTop = 180;
      h.thread.dispatchEvent(new Event("scroll"));
      expect(state.chatLastScrollTop).toBe(250);
    },
  );

  it("protects the desktop wheel lock only until the next reader intent", () => {
    const state: ChatViewportScrollState = {
      chatFollowLocked: true,
      chatRunId: "live",
      chatToolMessages: [{}],
    };
    const h = harness(state);
    start(h).sync(h.pane);
    h.thread.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }));
    expect(state.chatWheelUpUntil).toBeGreaterThan(performance.now());
    h.thread.dispatchEvent(new WheelEvent("wheel", { deltaY: 120 }));
    expect(state.chatWheelUpUntil).toBeUndefined();
    state.chatFollowLocked = false;
    h.thread.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }));
    expect(state.chatWheelUpUntil).toBeUndefined();
  });

  it("does not follow when the native follow lock is set", async () => {
    const h = harness({ chatUserNearBottom: true, chatFollowLocked: true });
    h.addRows(["a", "b", "c", "d", "e"]);
    h.thread.scrollTop = 200;
    const vp = start(h);
    vp.preserve(h.pane, () => h.inner.append(h.row("f", 250)));
    await h.flush();
    expect(h.thread.scrollTop).toBe(200);
  });

  it("follow() pins the next restore to the bottom even after reading up", async () => {
    const h = harness({ chatUserNearBottom: true });
    h.addRows(["a", "b", "c", "d", "e"]);
    h.thread.scrollTop = 0;
    const vp = start(h);
    vp.follow(h.pane);
    const snapshot = vp.capture(h.pane);
    expect(snapshot && !("native" in snapshot) && snapshot.atBottom).toBe(true);
    h.inner.append(h.row("f"));
    vp.restore(snapshot);
    await h.flush();
    expect(h.thread.scrollTop).toBe(300);
  });

  it("reader intent cancels a pending restore; other keys do not", async () => {
    const h = harness();
    h.addRows(["a", "b", "c", "d", "e", "f"]);
    h.thread.scrollTop = 200;
    const vp = start(h);
    vp.preserve(h.pane, () => h.inner.prepend(h.row("z")));
    h.thread.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(h.thread.style.getPropertyValue("overflow-anchor")).toBe("none");
    h.thread.dispatchEvent(new WheelEvent("wheel"));
    expect(h.thread.style.getPropertyValue("overflow-anchor")).toBe("");
    await h.flush();
    expect(h.thread.scrollTop).toBe(200);
  });

  it("returns the callback's value and still restores when it throws", async () => {
    const h = harness();
    h.addRows(["a", "b", "c", "d", "e", "f"]);
    h.thread.scrollTop = 200;
    const vp = start(h);
    expect(() =>
      vp.preserve(h.pane, () => {
        h.inner.prepend(h.row("z"));
        throw new Error("boom");
      }),
    ).toThrow("boom");
    await h.flush();
    expect(h.thread.scrollTop).toBe(300);
  });
});

describe("createChatViewport offscreen parking", () => {
  it("measures an intersection batch before writing any offscreen styles", async () => {
    const h = harness();
    const a = h.row("a");
    const b = h.row("b");
    h.inner.append(a, b);
    start(h);
    await h.flush();
    const io = FakeIO.last!;
    const read = b.getBoundingClientRect.bind(b);
    const measuredAfterWrite: boolean[] = [];
    b.getBoundingClientRect = () => {
      if (!b.hasAttribute(OFFSCREEN_ATTR)) {
        measuredAfterWrite.push(a.hasAttribute(OFFSCREEN_ATTR));
      }
      return read();
    };
    io.callback(
      [a, b].map(
        (target) => ({ target, isIntersecting: false }) as unknown as IntersectionObserverEntry,
      ),
      io as unknown as IntersectionObserver,
    );
    expect(measuredAfterWrite).toContain(false);
    expect(measuredAfterWrite).not.toContain(true);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
    expect(b.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
  });

  it("keeps only the last intersection state per row in a delivery", async () => {
    const h = harness();
    const a = h.row("a");
    h.inner.append(a);
    start(h);
    await h.flush();
    const io = FakeIO.last!;
    const write = vi.spyOn(a, "setAttribute");
    io.callback(
      [false, true].map(
        (isIntersecting) => ({ target: a, isIntersecting }) as unknown as IntersectionObserverEntry,
      ),
      io as unknown as IntersectionObserver,
    );
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    expect(write).not.toHaveBeenCalledWith(OFFSCREEN_ATTR, "");
  });

  it.each(["button", "input", "row"])(
    "defers just the row with focus on the %s and rechecks it on exit",
    async (kind) => {
      const h = harness();
      const row = h.row("focused");
      const target = kind === "row" ? row : document.createElement(kind);
      if (target === row) {
        row.tabIndex = 0;
      } else {
        row.append(target);
      }
      const sibling = document.createElement("button");
      row.append(sibling);
      const other = h.row("other");
      h.inner.append(row, other);
      h.addRows(["one", "two", "three", "four"], 600);
      start(h);
      await h.flush();
      const io = FakeIO.last!;
      const observe = vi.spyOn(io, "observe");
      const unobserve = vi.spyOn(io, "unobserve");
      target.focus();
      h.thread.scrollTop = 2100;
      io.fire(row, false);
      io.fire(other, false);
      expect(document.activeElement).toBe(target);
      expect(h.thread.scrollTop).toBe(2100);
      expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
      expect(row.style.getPropertyValue("contain-intrinsic-block-size")).toBe("");
      expect(other.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
      sibling.focus();
      expect(observe).not.toHaveBeenCalled();
      expect(unobserve).not.toHaveBeenCalled();
      sibling.blur();
      expect(unobserve).toHaveBeenCalledExactlyOnceWith(row);
      expect(observe).toHaveBeenCalledExactlyOnceWith(row);
      // The old offscreen observation cannot decide the row's current position.
      expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
      io.fire(row, false);
      expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
      expect(row.style.getPropertyValue("contain-intrinsic-block-size")).toBe("100px");
      expect(h.thread.scrollTop).toBe(2100);
    },
  );

  it("rechecks actual focus and cancels the deferral when the row comes back", async () => {
    const h = harness();
    const row = h.row("focused");
    const field = document.createElement("input");
    row.append(field);
    h.inner.append(row);
    start(h);
    await h.flush();
    const io = FakeIO.last!;
    const observe = vi.spyOn(io, "observe");
    field.focus();
    io.fire(row, false);
    field.blur();
    field.focus();
    io.fire(row, false);
    expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    io.fire(row, true);
    field.blur();
    expect(observe).toHaveBeenCalledExactlyOnceWith(row);
    expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
  });

  it("does not reobserve or park a focused row through a released controller", async () => {
    const h = harness();
    const row = h.row("focused");
    row.tabIndex = 0;
    h.inner.append(row);
    const vp = start(h);
    await h.flush();
    const old = FakeIO.last!;
    row.focus();
    old.fire(row, false);
    vp.release(h.pane);
    vp.sync(h.pane);
    await h.flush();
    row.blur();
    old.fire(row, false);
    expect(old.observed.size).toBe(0);
    expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    FakeIO.last!.fire(row, false);
    expect(row.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
  });

  it("parks rows outside the buffer with their measured height and wakes them back", () => {
    const h = harness();
    h.addRows(["a", "b", "c"], 120);
    start(h);
    const io = FakeIO.last!;
    expect(io.rootMargin).toBe(`${OFFSCREEN_BUFFER_PX}px 0px`);
    const a = h.inner.firstElementChild as HTMLElement;
    io.fire(a, false);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
    expect(a.style.getPropertyValue("contain-intrinsic-block-size")).toBe("120px");
    io.fire(a, true);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    expect(a.style.getPropertyValue("contain-intrinsic-block-size")).toBe("");
  });

  it("never parks a streaming or live-process row", () => {
    const h = harness();
    const streaming = h.row("s", 100, (el) => {
      el.innerHTML = '<div class="chat-bubble streaming"></div>';
    });
    const live = h.row("p", 100, (el) => {
      el.innerHTML = '<div class="pinkie-process" data-live="1"></div>';
    });
    h.inner.append(streaming, live);
    start(h);
    FakeIO.last!.fire(streaming, false);
    FakeIO.last!.fire(live, false);
    expect(streaming.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    expect(live.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
  });

  it("sync() after a render observes new rows and forgets removed ones", async () => {
    const h = harness();
    h.addRows(["a", "b"]);
    const vp = start(h);
    await h.flush();
    const io = FakeIO.last!;
    const a = h.inner.firstElementChild as HTMLElement;
    io.fire(a, false);
    a.remove();
    const c = h.row("c");
    h.inner.append(c);
    vp.sync(h.pane);
    await h.flush();
    expect(io.observed.has(c)).toBe(true);
    expect(io.observed.has(a)).toBe(false);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
  });

  it("ordinary row removal releases its parked state after a same-width resize", async () => {
    const h = harness();
    h.addRows(["a", "b", "c"]);
    const vp = start(h);
    await h.flush();
    const io = FakeIO.last!;
    const a = h.inner.firstElementChild as HTMLElement;
    io.fire(a, false);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
    a.remove();
    // An external ordinary-row renderer need not call native pane.sync().
    // Its inner height changes while the thread width stays exactly the same.
    FakeRO.last!.fire();
    await h.flush();
    expect(io.observed.has(a)).toBe(false);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    expect(a.style.getPropertyValue("contain-intrinsic-block-size")).toBe("");
    expect(vp.inspect()).toEqual([{ native: false, observed: 2, mountedRows: 2 }]);
  });

  it("reconciles detached rows on a stale intersection delivery without re-parking them", async () => {
    const h = harness();
    h.addRows(["a", "b", "c"]);
    const vp = start(h);
    await h.flush();
    const io = FakeIO.last!;
    const a = h.inner.firstElementChild as HTMLElement;
    io.fire(a, false);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(true);
    a.remove();
    // A queued observation for a detached target must not keep it parked or observed.
    io.fire(a, false);
    await h.flush();
    expect(io.observed.has(a)).toBe(false);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    expect(vp.inspect()).toEqual([{ native: false, observed: 2, mountedRows: 2 }]);
  });

  it("inspection reconciles a same-size ordinary replacement with no resize or intersection delivery", async () => {
    const h = harness();
    h.addRows(["a", "b", "c"]);
    const vp = start(h);
    await h.flush();
    const io = FakeIO.last!;
    const a = h.inner.firstElementChild as HTMLElement;
    io.fire(a, false);
    const replacement = h.row("replacement");
    a.replaceWith(replacement);
    // Fixed-size changes can produce neither a resize nor an intersection event.
    expect(vp.inspect()).toEqual([{ native: false, observed: 3, mountedRows: 3 }]);
    expect(io.observed.has(a)).toBe(false);
    expect(io.observed.has(replacement)).toBe(true);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
  });

  it("sync() registers a thread outside the syncing pane that appeared after install", async () => {
    const h = harness();
    h.thread.remove();
    const vp = start(h);
    expect(vp.inspect()).toEqual([]);
    h.addRows(["a", "b", "c"]);
    document.body.append(h.thread);
    expect(h.pane.contains(h.inner)).toBe(false);
    vp.sync(h.pane);
    await h.flush();
    expect(vp.inspect()).toEqual([{ native: false, observed: 3, mountedRows: 3 }]);
    vp.sync(h.pane);
    await h.flush();
    expect(vp.inspect()).toHaveLength(1);
  });

  it("sync() after release() re-registers the same thread (pane moved and reconnected)", async () => {
    const h = harness();
    h.addRows(["a", "b"]);
    const vp = start(h);
    await h.flush();
    vp.release(h.pane);
    expect(vp.inspect()).toEqual([]);
    vp.sync(h.pane);
    await h.flush();
    expect(vp.inspect()).toEqual([{ native: false, observed: 2, mountedRows: 2 }]);
  });

  it("uses the observer width and does not force a thread layout on each streamed line", async () => {
    const h = harness();
    h.addRows(["a", "b", "c"]);
    start(h);
    await h.flush();
    const read = vi.spyOn(h.thread, "getBoundingClientRect");
    const ro = FakeRO.last!;
    const notify = (target: Element, width: number) => {
      ro.callback(
        [{ target, borderBoxSize: [{ inlineSize: width }] } as unknown as ResizeObserverEntry],
        ro as unknown as ResizeObserver,
      );
    };
    notify(h.inner, 742);
    notify(h.thread, 800);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it("a width change wakes every row so heights are remeasured", async () => {
    const h = harness();
    h.addRows(["a", "b", "c"]);
    start(h);
    await h.flush();
    const rows = [...h.inner.children] as HTMLElement[];
    for (const el of rows) {
      FakeIO.last!.fire(el, false);
    }
    expect(rows.every((el) => el.hasAttribute(OFFSCREEN_ATTR))).toBe(true);
    h.setWidth(640);
    FakeRO.last!.fire();
    expect(rows.some((el) => el.hasAttribute(OFFSCREEN_ATTR))).toBe(false);
  });

  it("release() on disconnect tears the controller down and unparks rows", async () => {
    const h = harness();
    h.addRows(["a", "b"]);
    const vp = start(h);
    await h.flush();
    const io = FakeIO.last!;
    const a = h.inner.firstElementChild as HTMLElement;
    io.fire(a, false);
    expect(vp.inspect()).toEqual([{ native: false, observed: 2, mountedRows: 2 }]);
    vp.release(h.pane);
    expect(io.disconnected).toBe(true);
    expect(FakeRO.last!.disconnected).toBe(true);
    expect(a.hasAttribute(OFFSCREEN_ATTR)).toBe(false);
    expect(vp.inspect()).toEqual([]);
  });

  it("avoids forced layouts between live tool snapshots and refreshes on completion", async () => {
    const h = harness({ chatUserNearBottom: true });
    h.addRows(["a", "b", "c"]);
    const process = document.createElement("details");
    process.className = "pinkie-process";
    process.dataset.live = "1";
    h.inner.lastElementChild!.append(process);
    const vp = start(h);
    await h.flush();
    const top = vi.spyOn(h.thread, "scrollTop", "get");
    const box = vi.spyOn(h.thread, "getBoundingClientRect");
    for (let i = 0; i < 5; i++) {
      process.textContent = `step ${i}`;
      vp.sync(h.pane);
      await h.flush();
    }
    expect(top).not.toHaveBeenCalled();
    expect(box).not.toHaveBeenCalled();
    process.dataset.live = "0";
    vp.sync(h.pane);
    await h.flush();
    expect(box).toHaveBeenCalled();
  });

  it("skips per-row getBoundingClientRect reflows during repeated streaming syncs when nothing is parked", async () => {
    const h = harness({ chatUserNearBottom: true });
    h.addRows(["a", "b", "c", "d", "e"]);
    const streaming = h.row("stream", 100, (el) => {
      el.innerHTML =
        '<div class="chat-bubble streaming"><div class="chat-text"><p>chunk</p></div></div>';
    });
    h.inner.append(streaming);
    const vp = start(h);
    await h.flush();

    let rectReads = 0;
    for (const el of h.inner.querySelectorAll<HTMLElement>(":scope > .chat-group")) {
      const orig = el.getBoundingClientRect.bind(el);
      el.getBoundingClientRect = () => {
        rectReads += 1;
        return orig();
      };
    }

    // Repeated syncs within the streaming throttle window must not re-measure every row.
    const top = vi.spyOn(h.thread, "scrollTop", "get");
    vp.sync(h.pane);
    await h.flush();
    vp.sync(h.pane);
    await h.flush();
    vp.sync(h.pane);
    await h.flush();
    expect(rectReads).toBe(0);
    expect(top).not.toHaveBeenCalled();
  });
});

describe("installChatViewport", () => {
  it("publishes the existing __pinkieChatViewport contract and tolerates a late legacy write", () => {
    const h = harness();
    h.addRows(["a"]);
    const target: Record<string, unknown> = {};
    viewport = installChatViewport(target, h.options);
    const bridge = target[BRIDGE] as Record<string, unknown>;
    expect(Object.keys(bridge).toSorted()).toEqual(
      ["capture", "dispose", "follow", "inspect", "install", "preserve", "restore"].toSorted(),
    );
    expect((bridge.inspect as () => unknown[])()).toHaveLength(1);
    expect(() => {
      target[BRIDGE] = { install() {} };
    }).not.toThrow();
    expect(target[BRIDGE]).toBe(bridge);
    expect(target["__laolaoPerf"]).toBe(true);
    expect(() => {
      target["__laolaoPerf"] = false;
    }).not.toThrow();
    expect(target["__laolaoPerf"]).toBe(true);
    (bridge.dispose as () => void)();
    expect(target["__laolaoPerf"]).toBe(false);
    (bridge.install as () => void)();
    expect(target["__laolaoPerf"]).toBe(true);
    viewport?.dispose();
    expect(target["__laolaoPerf"]).toBe(false);
    viewport?.install();
    expect(target["__laolaoPerf"]).toBe(true);
  });

  it("shares the installed viewport with a separately evaluated chat-pane entry", async () => {
    const h = harness();
    const target = {};
    h.thread.remove();
    viewport = installChatViewport(target, h.options);
    expect(viewport?.inspect()).toEqual([]);
    vi.resetModules();
    const second = await import("./chat-viewport-boot.ts");
    expect(second.installChatViewport).not.toBe(installChatViewport);
    expect(second.getChatViewport(target)).toBe(viewport);
    h.addRows(["a", "b", "c"]);
    document.body.append(h.thread);
    second.getChatViewport(target)?.sync(h.pane);
    await h.flush();
    expect(viewport?.inspect()).toEqual([{ native: false, observed: 3, mountedRows: 3 }]);
    expect(second.getChatViewport({ [BRIDGE]: { install() {} } })).toBeNull();
  });

  it("adopts an existing configurable marker only when no legacy bridge owns the viewport", () => {
    const target: Record<string, unknown> = { __laolaoPerf: false };
    viewport = installChatViewport(target, harness().options);
    expect(target["__laolaoPerf"]).toBe(true);
    viewport?.dispose();
    expect(target["__laolaoPerf"]).toBe(false);
  });

  it("stays inert when a legacy injection already owns the name", () => {
    const legacy = { install() {} };
    const target: Record<string, unknown> = { [BRIDGE]: legacy, __laolaoPerf: false };
    expect(installChatViewport(target, harness().options)).toBeNull();
    expect(target[BRIDGE]).toBe(legacy);
    expect(target["__laolaoPerf"]).toBe(false);
  });

  it("takes the fast capture path during unlocked live auto-follow without forcing thread rect reflow", async () => {
    const h = harness({
      sessionKey: "live-fast",
      chatUserNearBottom: true,
      chatFollowLocked: false,
      chatStream: "streaming",
    });
    h.addRows(["a", "b", "c", "d", "e"]);
    h.thread.scrollTop = 200;
    const vp = start(h);
    await h.flush();
    let rectReads = 0;
    const origRect = h.thread.getBoundingClientRect.bind(h.thread);
    h.thread.getBoundingClientRect = () => {
      rectReads += 1;
      return origRect();
    };
    const token = vp.capture(h.pane);
    expect(token).toEqual(expect.objectContaining({ atBottom: true }));
    expect(rectReads).toBe(0);
  });
});
