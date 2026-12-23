import { describe, expect, it, vi } from "vitest";
import { observe } from "../dom-watch/dom-watch.ts";
import {
  createMetreBrand,
  mark,
  type MetreBrandDeps,
  type MetreBrandDisposable,
  type MetreBrandDocument,
  type MetreBrandMutationRecord,
  type MetreBrandObserveOptions,
  type MetreBrandWindow,
} from "./metre-brand.ts";

function createDeps() {
  const realDoc = document.implementation.createHTMLDocument("metre-brand-test");
  const root = realDoc.documentElement;
  let hiddenState = false;
  let activeEl: Element | null = realDoc.body;
  let nowValue = 0;
  let matchMediaReduced = false;

  const docAddEventListener = vi.fn(
    (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: AddEventListenerOptions | boolean,
    ) => realDoc.addEventListener(type, listener, options),
  );
  const docRemoveEventListener = vi.fn(
    (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: EventListenerOptions | boolean,
    ) => realDoc.removeEventListener(type, listener, options),
  );
  const winListenerMap = new Map<string, EventListenerOrEventListenerObject>();
  const winAddEventListener = vi.fn(
    (type: string, listener: EventListenerOrEventListenerObject) => {
      winListenerMap.set(type, listener);
    },
  );
  const winRemoveEventListener = vi.fn((type: string) => {
    winListenerMap.delete(type);
  });

  const doc: MetreBrandDocument = {
    get documentElement() {
      return realDoc.documentElement;
    },
    get body() {
      return realDoc.body;
    },
    get activeElement() {
      return activeEl;
    },
    get hidden() {
      return hiddenState;
    },
    readyState: "complete",
    createElement: (tag) => realDoc.createElement(tag),
    querySelector: (sel) => realDoc.querySelector(sel),
    addEventListener: docAddEventListener,
    removeEventListener: docRemoveEventListener,
  };

  const win: MetreBrandWindow = {
    matchMedia: vi.fn(() => ({ matches: matchMediaReduced })),
    devicePixelRatio: 1,
    getComputedStyle: vi.fn(
      () => ({ getPropertyValue: () => "" }) as unknown as CSSStyleDeclaration,
    ),
    addEventListener: winAddEventListener,
    removeEventListener: winRemoveEventListener,
  };

  let rafSeq = 0;
  let timerSeq = 0;

  const deps: MetreBrandDeps = {
    doc,
    win,
    now: vi.fn(() => nowValue),
    setTimeout: vi.fn(() => ++timerSeq),
    clearTimeout: vi.fn(),
    requestAnimationFrame: vi.fn(() => ++rafSeq),
    cancelAnimationFrame: vi.fn(),
    observe: vi.fn(() => ({ disconnect: vi.fn() }) as MetreBrandDisposable),
  };

  return {
    deps,
    realDoc,
    root,
    setHidden: (v: boolean) => {
      hiddenState = v;
    },
    setActiveElement: (el: Element | null) => {
      activeEl = el;
    },
    setNow: (v: number) => {
      nowValue = v;
    },
    setReduceAttr: (v: boolean) => {
      if (v) {
        root.setAttribute("data-pinkie-reduce-motion", "");
      } else {
        root.removeAttribute("data-pinkie-reduce-motion");
      }
    },
    setMatchMediaReduced: (v: boolean) => {
      matchMediaReduced = v;
    },
    setMode: (mode: string | null) => {
      if (mode == null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", mode);
      }
    },
    docAddEventListener,
    docRemoveEventListener,
    winAddEventListener,
    winRemoveEventListener,
  };
}

describe("mark()", () => {
  it("defaults to a titled, accessible SVG with role=img and aria-label=Metre", () => {
    const svg = mark();
    expect(svg).toContain('role="img" aria-label="Metre"');
    expect(svg).toContain('class="pk-metre-logo"');
  });

  it("uses a custom title in the aria-label when provided", () => {
    const svg = mark({ title: "自定义标题" });
    expect(svg).toContain('role="img" aria-label="自定义标题"');
  });

  it("falls back to aria-hidden when title is explicitly empty", () => {
    const svg = mark({ title: "" });
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).not.toContain('role="img"');
  });

  it("emits an ink path and a bob path (the pendulum accent) as separate SVG paths", () => {
    const svg = mark();
    expect(svg).toMatch(/<path d="[^"]+" fill="currentColor"\/>/);
    expect(svg).toMatch(/<path class="pk-metre-logo__bob" d="[^"]+"\/>/);
  });

  it("is pure: repeated calls with the same options return identical output", () => {
    expect(mark({ title: "Metre" })).toBe(mark({ title: "Metre" }));
  });

  it("uses the fixed 13x11 viewBox for the pixel wordmark", () => {
    expect(mark()).toContain('viewBox="0 0 13 11"');
  });
});

function withObserveCapture(deps: MetreBrandDeps): Array<{
  target: Node;
  options: MetreBrandObserveOptions;
  callback: (records: MetreBrandMutationRecord[]) => void;
  disconnect: ReturnType<typeof vi.fn>;
}> {
  const calls: Array<{
    target: Node;
    options: MetreBrandObserveOptions;
    callback: (records: MetreBrandMutationRecord[]) => void;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  deps.observe = vi.fn(
    (
      target: Node,
      options: MetreBrandObserveOptions,
      callback: (records: MetreBrandMutationRecord[]) => void,
    ) => {
      const disconnect = vi.fn();
      calls.push({ target, options, callback, disconnect });
      return { disconnect };
    },
  );
  return calls;
}

function getListener(
  mockFn: ReturnType<typeof vi.fn>,
  type: string,
): EventListenerOrEventListenerObject | undefined {
  const call = (mockFn.mock.calls as unknown[][]).find((c) => c[0] === type);
  return call?.[1] as EventListenerOrEventListenerObject | undefined;
}

describe("createMetreBrand(): observer wiring in start()", () => {
  it("observes the full `.shell` subtree when present", () => {
    const { deps, realDoc } = createDeps();
    const shell = realDoc.createElement("div");
    shell.className = "shell";
    realDoc.body.append(shell);
    const calls = withObserveCapture(deps);
    createMetreBrand(deps).start();
    expect(calls[0]?.target).toBe(shell);
    expect(calls[0]?.options).toEqual({ childList: true, subtree: true });
  });

  it("reacts to a prompt inserted under an existing nested shell child", async () => {
    const { deps, realDoc, setMode } = createDeps();
    setMode("metre");
    const shell = realDoc.createElement("div");
    shell.className = "shell";
    const nested = realDoc.createElement("div");
    shell.append(nested);
    realDoc.body.append(shell);
    deps.observe = (target, options, callback) => observe(target, callback, options);
    const api = createMetreBrand(deps);
    api.start();
    try {
      const timers = deps.setTimeout as ReturnType<typeof vi.fn>;
      (timers.mock.calls[0][0] as () => void)();
      const prompt = realDoc.createElement("div");
      prompt.className = "pk-metre-prompt";
      nested.append(prompt);
      await Promise.resolve();
      expect(timers).toHaveBeenCalledTimes(2);
      (timers.mock.calls[1][0] as () => void)();
      expect(prompt.querySelectorAll(".pk-metre-home-mark")).toHaveLength(1);
    } finally {
      api.dispose();
    }
  });

  it("falls back to doc.body when `.shell` is absent", () => {
    const { deps, realDoc } = createDeps();
    const calls = withObserveCapture(deps);
    createMetreBrand(deps).start();
    expect(calls[0]?.target).toBe(realDoc.body);
  });

  it("observes the root element for data-laolao-mode/data-laolao-startup-home attribute changes", () => {
    const { deps, root } = createDeps();
    const calls = withObserveCapture(deps);
    createMetreBrand(deps).start();
    expect(calls[1]?.target).toBe(root);
    expect(calls[1]?.options).toEqual({
      attributes: true,
      attributeFilter: ["data-laolao-mode", "data-laolao-startup-home"],
    });
  });
});

describe("createMetreBrand(): start() registers document/window listeners", () => {
  it("adds a capturing keydown listener on doc", () => {
    const { deps, docAddEventListener } = createDeps();
    createMetreBrand(deps).start();
    expect(docAddEventListener).toHaveBeenCalledWith("keydown", expect.any(Function), true);
  });

  it("adds a visibilitychange listener on doc without a capture flag", () => {
    const { deps, docAddEventListener } = createDeps();
    createMetreBrand(deps).start();
    const call = docAddEventListener.mock.calls.find((c) => c[0] === "visibilitychange");
    expect(call).toBeDefined();
    expect(call?.[2]).toBeUndefined();
  });

  it("adds a resize listener on win", () => {
    const { deps, winAddEventListener } = createDeps();
    createMetreBrand(deps).start();
    expect(winAddEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
  });

  it("is idempotent: calling start() twice registers the keydown listener only once", () => {
    const { deps, docAddEventListener } = createDeps();
    const api = createMetreBrand(deps);
    api.start();
    api.start();
    expect(docAddEventListener.mock.calls.filter((c) => c[0] === "keydown")).toHaveLength(1);
  });
});

describe("createMetreBrand(): dispose() symmetrically removes what start() registered", () => {
  it("is a no-op when start() was never called: touches no listeners and does not throw", () => {
    const { deps, docRemoveEventListener, winRemoveEventListener } = createDeps();
    expect(() => createMetreBrand(deps).dispose()).not.toThrow();
    expect(docRemoveEventListener).not.toHaveBeenCalled();
    expect(winRemoveEventListener).not.toHaveBeenCalled();
  });

  it("removes the keydown/visibilitychange/resize listeners with the same function refs and capture flags", () => {
    const {
      deps,
      docAddEventListener,
      docRemoveEventListener,
      winAddEventListener,
      winRemoveEventListener,
    } = createDeps();
    const api = createMetreBrand(deps);
    api.start();
    api.dispose();
    const addKeydown = getListener(docAddEventListener, "keydown");
    expect(docRemoveEventListener).toHaveBeenCalledWith("keydown", addKeydown, true);
    const addVis = getListener(docAddEventListener, "visibilitychange");
    expect(docRemoveEventListener).toHaveBeenCalledWith("visibilitychange", addVis);
    const addResize = getListener(winAddEventListener, "resize");
    expect(winRemoveEventListener).toHaveBeenCalledWith("resize", addResize);
  });

  it("disconnects both the shell and root observers exactly once", () => {
    const { deps } = createDeps();
    const calls = withObserveCapture(deps);
    const api = createMetreBrand(deps);
    api.start();
    api.dispose();
    expect(calls[0]?.disconnect).toHaveBeenCalledTimes(1);
    expect(calls[1]?.disconnect).toHaveBeenCalledTimes(1);
  });

  it("clears the pending debounce timer scheduled by start()'s initial queue()", () => {
    const { deps } = createDeps();
    const api = createMetreBrand(deps);
    api.start();
    api.dispose();
    expect(deps.clearTimeout).toHaveBeenCalled();
  });

  it("is idempotent: calling dispose() twice does not remove listeners a second time", () => {
    const { deps, docRemoveEventListener } = createDeps();
    const api = createMetreBrand(deps);
    api.start();
    api.dispose();
    docRemoveEventListener.mockClear();
    api.dispose();
    expect(docRemoveEventListener).not.toHaveBeenCalled();
  });
});

describe("createMetreBrand(): open()/close()/isOpen", () => {
  it("open() returns false and builds no page when mode is not metre", () => {
    const { deps, realDoc } = createDeps();
    const api = createMetreBrand(deps);
    expect(api.open()).toBe(false);
    expect(realDoc.querySelector("#pk-metre-brand")).toBeNull();
    expect(api.isOpen).toBe(false);
  });

  it("open() returns true and builds an accessible dialog section when mode is metre", () => {
    const { deps, realDoc, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    expect(api.open()).toBe(true);
    const section = realDoc.querySelector("#pk-metre-brand");
    expect(section).not.toBeNull();
    expect(section?.getAttribute("role")).toBe("dialog");
    expect(section?.getAttribute("aria-modal")).toBe("true");
    expect(section?.getAttribute("aria-label")).toBe("关于 Metre");
    expect((section as HTMLElement).tabIndex).toBe(-1);
    expect(api.isOpen).toBe(true);
  });

  it("reuses the existing page element across repeated open()/close() cycles instead of duplicating it", () => {
    const { deps, realDoc, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.open();
    api.close();
    api.open();
    expect(realDoc.querySelectorAll("#pk-metre-brand")).toHaveLength(1);
  });

  it("close() on a page that was never built does not throw and leaves isOpen false", () => {
    const { deps } = createDeps();
    const api = createMetreBrand(deps);
    expect(() => api.close()).not.toThrow();
    expect(api.isOpen).toBe(false);
  });

  it("close() is idempotent: calling it twice in a row does not throw", () => {
    const { deps, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.open();
    api.close();
    expect(() => api.close()).not.toThrow();
    expect(api.isOpen).toBe(false);
  });

  it("restores focus to the previously active element after close()", () => {
    const { deps, realDoc, setMode, setActiveElement } = createDeps();
    const trigger = realDoc.createElement("button");
    realDoc.body.append(trigger);
    setActiveElement(trigger);
    setMode("metre");
    const focusSpy = vi.spyOn(trigger, "focus");
    const api = createMetreBrand(deps);
    api.open();
    api.close();
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  });
});

describe("createMetreBrand(): debounced queue() drives homeMark()/close()", () => {
  it("start() schedules a single debounce timer via deps.setTimeout with a 150ms delay", () => {
    const { deps } = createDeps();
    createMetreBrand(deps).start();
    expect(deps.setTimeout).toHaveBeenCalledWith(expect.any(Function), 150);
  });

  it("inserts the home-mark button before the prompt copy once the debounced callback fires in metre mode", () => {
    const { deps, realDoc, setMode } = createDeps();
    const prompt = realDoc.createElement("div");
    prompt.className = "pk-metre-prompt";
    realDoc.body.append(prompt);
    setMode("metre");
    createMetreBrand(deps).start();
    const scheduled = (deps.setTimeout as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as () => void;
    scheduled();
    const btn = prompt.querySelector(".pk-metre-home-mark");
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute("aria-label")).toBe("关于 Metre");
    expect(prompt.firstElementChild).toBe(btn);
  });

  it("does not duplicate the home-mark button if the debounced callback fires again", () => {
    const { deps, realDoc, setMode } = createDeps();
    const prompt = realDoc.createElement("div");
    prompt.className = "pk-metre-prompt";
    realDoc.body.append(prompt);
    setMode("metre");
    createMetreBrand(deps).start();
    const scheduled = (deps.setTimeout as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as () => void;
    scheduled();
    scheduled();
    expect(prompt.querySelectorAll(".pk-metre-home-mark")).toHaveLength(1);
  });

  it("closes an open page via the debounced callback once mode leaves metre", () => {
    const { deps, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    api.open();
    setMode(null);
    const scheduled = (deps.setTimeout as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as () => void;
    scheduled();
    expect(api.isOpen).toBe(false);
  });

  it("clicking the home-mark button opens the brand page", () => {
    const { deps, realDoc, setMode } = createDeps();
    const prompt = realDoc.createElement("div");
    prompt.className = "pk-metre-prompt";
    realDoc.body.append(prompt);
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    const scheduled = (deps.setTimeout as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as () => void;
    scheduled();
    const btn = prompt.querySelector<HTMLButtonElement>(".pk-metre-home-mark");
    btn?.click();
    expect(api.isOpen).toBe(true);
  });
});

describe("createMetreBrand(): keydown/visibilitychange/resize handlers", () => {
  it("Escape closes the open page and stops the keydown event from propagating", () => {
    const { deps, docAddEventListener, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    api.open();
    const handler = getListener(docAddEventListener, "keydown") as (e: KeyboardEvent) => void;
    const event = { key: "Escape", stopPropagation: vi.fn() } as unknown as KeyboardEvent;
    handler(event);
    expect(api.isOpen).toBe(false);
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it("Escape is a no-op when the page is not open", () => {
    const { deps, docAddEventListener, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    const handler = getListener(docAddEventListener, "keydown") as (e: KeyboardEvent) => void;
    const event = { key: "Escape", stopPropagation: vi.fn() } as unknown as KeyboardEvent;
    expect(() => handler(event)).not.toThrow();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("a non-Escape key is ignored even while the page is open", () => {
    const { deps, docAddEventListener, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    api.open();
    const handler = getListener(docAddEventListener, "keydown") as (e: KeyboardEvent) => void;
    const event = { key: "Enter", stopPropagation: vi.fn() } as unknown as KeyboardEvent;
    handler(event);
    expect(api.isOpen).toBe(true);
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("onVisibilityChange cancels the animation frame once doc.hidden becomes true", () => {
    const { deps, docAddEventListener, setMode, setHidden } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    api.open();
    (deps.cancelAnimationFrame as ReturnType<typeof vi.fn>).mockClear();
    setHidden(true);
    const handler = getListener(docAddEventListener, "visibilitychange") as () => void;
    handler();
    expect(deps.cancelAnimationFrame).toHaveBeenCalled();
  });

  it("onVisibilityChange restarts the animation frame loop once the tab becomes visible again while open", () => {
    const { deps, docAddEventListener, setMode, setHidden } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    api.open();
    setHidden(true);
    const handler = getListener(docAddEventListener, "visibilitychange") as () => void;
    handler();
    (deps.requestAnimationFrame as ReturnType<typeof vi.fn>).mockClear();
    setHidden(false);
    handler();
    expect(deps.requestAnimationFrame).toHaveBeenCalled();
  });

  it("onResize re-lays out and redraws only while the page is open", () => {
    const { deps, winAddEventListener, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.start();
    const handler = getListener(winAddEventListener, "resize") as () => void;
    expect(() => handler()).not.toThrow();
    api.open();
    expect(() => handler()).not.toThrow();
  });
});

describe("createMetreBrand(): prefers-reduced-motion degrades the animation loop", () => {
  it("does not enter the rAF loop when data-pinkie-reduce-motion is set on the root", () => {
    const { deps, setMode, setReduceAttr } = createDeps();
    setMode("metre");
    setReduceAttr(true);
    const api = createMetreBrand(deps);
    api.open();
    expect(deps.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("does not enter the rAF loop when matchMedia reports prefers-reduced-motion", () => {
    const { deps, setMode, setMatchMediaReduced } = createDeps();
    setMode("metre");
    setMatchMediaReduced(true);
    const api = createMetreBrand(deps);
    api.open();
    expect(deps.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("enters the rAF loop normally when motion is not reduced", () => {
    const { deps, setMode } = createDeps();
    setMode("metre");
    const api = createMetreBrand(deps);
    api.open();
    expect(deps.requestAnimationFrame).toHaveBeenCalled();
  });
});

/* TESTS_PLACEHOLDER */
