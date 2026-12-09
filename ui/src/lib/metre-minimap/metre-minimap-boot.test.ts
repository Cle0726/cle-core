// @vitest-environment jsdom

// K6 metre-minimap boot: native replacement for laolao-metre-minimap.js. Covers
// the inert path when a legacy injection already owns Pinkie.metreMinimap, the
// published contract, attach/detach wiring and the DOMContentLoaded decision.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMetreMinimap,
  startMetreMinimap,
  type MetreMinimapTarget,
} from "./metre-minimap-boot.ts";
import { label, layout } from "./metre-minimap.ts";

type Pinkie = Record<string, unknown>;

const WINDOW_EVENTS = ["resize", "laolao:modechange", "pinkie:session-selected"] as const;

function makeHarness(options: { pinkie?: unknown; readyState?: DocumentReadyState } = {}) {
  const doc = document.implementation.createHTMLDocument("metre-minimap-boot");
  let readyState: DocumentReadyState = options.readyState ?? "complete";
  Object.defineProperty(doc, "readyState", { configurable: true, get: () => readyState });

  const frames: FrameRequestCallback[] = [];
  const listeners = new Map<string, EventListener[]>();
  const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => frames.push(callback));
  const addEventListener = vi.fn((type: string, listener: EventListener) => {
    listeners.set(type, [...(listeners.get(type) ?? []), listener]);
  });
  const removeEventListener = vi.fn((type: string, listener: EventListener) => {
    listeners.set(
      type,
      (listeners.get(type) ?? []).filter((fn) => fn !== listener),
    );
  });
  const target: MetreMinimapTarget = {
    document: doc,
    requestAnimationFrame,
    setTimeout: vi.fn(() => 0 as unknown as ReturnType<typeof setTimeout>),
    clearTimeout: vi.fn(),
    addEventListener,
    removeEventListener,
  };
  if ("pinkie" in options) {
    target.Pinkie = options.pinkie;
  }

  return {
    target,
    doc,
    requestAnimationFrame,
    addEventListener,
    removeEventListener,
    pinkie: () => target.Pinkie as Pinkie,
    count: (type: string) => listeners.get(type)?.length ?? 0,
    fire: (type: string) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(new Event(type));
      }
    },
    flush: () => {
      for (const callback of frames.splice(0)) {
        callback(0);
      }
    },
    setReadyState: (state: DocumentReadyState) => {
      readyState = state;
    },
    domContentLoaded: () => {
      doc.dispatchEvent(new Event("DOMContentLoaded"));
    },
  };
}

function makeDomWatch() {
  return { watch: vi.fn(), unwatch: vi.fn() };
}

describe("startMetreMinimap", () => {
  it("stays inert when a legacy injection already owns Pinkie.metreMinimap", () => {
    const legacy = { paint: vi.fn() };
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { metreMinimap: legacy, domWatch };
    const h = makeHarness({ pinkie });

    expect(startMetreMinimap(h.target)).toBeNull();
    expect(h.target.Pinkie).toBe(pinkie);
    expect(pinkie.metreMinimap).toBe(legacy);
    expect(domWatch.watch).not.toHaveBeenCalled();
    expect(h.addEventListener).not.toHaveBeenCalled();
  });

  it("treats an own metreMinimap key as owned even when its value is undefined", () => {
    const pinkie: Pinkie = { metreMinimap: undefined };
    const h = makeHarness({ pinkie });

    expect(startMetreMinimap(h.target)).toBeNull();
    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(true);
    expect(pinkie.metreMinimap).toBeUndefined();
    expect(h.addEventListener).not.toHaveBeenCalled();
  });

  it.each([
    ["string", "pinkie"],
    ["number", 42],
    ["boolean", true],
  ])("stays inert when Pinkie is a %s primitive", (_kind, value) => {
    const h = makeHarness({ pinkie: value });

    expect(startMetreMinimap(h.target)).toBeNull();
    expect(h.target.Pinkie).toBe(value);
    expect(h.addEventListener).not.toHaveBeenCalled();
    expect(h.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", {}],
    ["null", { pinkie: null }],
  ])("creates Pinkie when it is %s and publishes the minimap there", (_kind, options) => {
    const h = makeHarness(options);

    const boot = startMetreMinimap(h.target);

    expect(boot).not.toBeNull();
    expect(h.pinkie()).toEqual({ metreMinimap: boot?.minimap });
  });

  it("reuses an existing Pinkie object and keeps its other members", () => {
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { domWatch, other: 1 };
    const h = makeHarness({ pinkie });

    const boot = startMetreMinimap(h.target);

    expect(h.target.Pinkie).toBe(pinkie);
    expect(pinkie.metreMinimap).toBe(boot?.minimap);
    expect(pinkie.domWatch).toBe(domWatch);
    expect(pinkie.other).toBe(1);
  });

  it("publishes the legacy-compatible contract", () => {
    const h = makeHarness({ pinkie: {} });

    const boot = startMetreMinimap(h.target);

    expect(boot?.minimap).toEqual({
      layout: expect.any(Function),
      label: expect.any(Function),
      paint: expect.any(Function),
      schedule: expect.any(Function),
      jump: expect.any(Function),
      attach: expect.any(Function),
      detach: expect.any(Function),
      remove: expect.any(Function),
    });
    expect(boot?.minimap.layout).toBe(layout);
    expect(boot?.minimap.label).toBe(label);
    expect(boot?.minimap.jump(0)).toBe(false);
  });

  it("attaches through Pinkie.domWatch with immediate + always and repaints via rAF", () => {
    const domWatch = makeDomWatch();
    const h = makeHarness({ pinkie: { domWatch } });

    const boot = startMetreMinimap(h.target);

    expect(domWatch.watch).toHaveBeenCalledTimes(1);
    expect(domWatch.watch).toHaveBeenCalledWith(".chat-thread", boot?.minimap.schedule, {
      immediate: true,
      always: true,
    });
    boot?.minimap.schedule();
    boot?.minimap.schedule();
    expect(h.requestAnimationFrame).toHaveBeenCalledTimes(1);
    h.flush();
    boot?.minimap.schedule();
    expect(h.requestAnimationFrame).toHaveBeenCalledTimes(2);
  });

  it("registers resize, laolao:modechange and pinkie:session-selected listeners", () => {
    const h = makeHarness({ pinkie: { domWatch: makeDomWatch() } });

    startMetreMinimap(h.target);

    expect(h.addEventListener.mock.calls.map(([type]) => type)).toEqual([...WINDOW_EVENTS]);
    WINDOW_EVENTS.forEach((type, i) => {
      expect(h.count(type)).toBe(1);
      h.fire(type);
      expect(h.requestAnimationFrame).toHaveBeenCalledTimes(i + 1);
      h.flush();
    });
  });

  it("still attaches its window listeners without a usable Pinkie.domWatch", () => {
    const h = makeHarness({ pinkie: { domWatch: { watch: "not-a-function" } } });

    const boot = startMetreMinimap(h.target);

    expect(boot).not.toBeNull();
    for (const type of WINDOW_EVENTS) {
      expect(h.count(type)).toBe(1);
    }
    expect(() => boot?.dispose()).not.toThrow();
  });

  it("resolves the pane from the target document, preferring the active chat pane", () => {
    const h = makeHarness({ pinkie: {} });
    h.doc.documentElement.setAttribute("data-laolao-mode", "metre");
    const plain = h.doc.createElement("openclaw-chat-pane");
    const active = h.doc.createElement("openclaw-chat-pane");
    active.setAttribute("active", "");
    h.doc.body.append(plain, active);
    const query = vi.spyOn(h.doc, "querySelector");
    const boot = startMetreMinimap(h.target);

    boot?.minimap.paint();
    expect(query.mock.calls.map(([selector]) => selector)).toEqual(["openclaw-chat-pane[active]"]);
    expect(query.mock.results[0]?.value).toBe(active);

    query.mockClear();
    active.removeAttribute("active");
    boot?.minimap.paint();
    expect(query.mock.calls.map(([selector]) => selector)).toEqual([
      "openclaw-chat-pane[active]",
      "openclaw-chat-pane",
    ]);
    expect(query.mock.results[1]?.value).toBe(plain);
  });

  it("dispose detaches every listener and removes Pinkie.metreMinimap", () => {
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { domWatch };
    const h = makeHarness({ pinkie });
    const boot = startMetreMinimap(h.target);

    boot?.dispose();

    expect(domWatch.unwatch).toHaveBeenCalledWith(".chat-thread", boot?.minimap.schedule);
    expect(h.removeEventListener.mock.calls).toEqual(h.addEventListener.mock.calls);
    for (const type of WINDOW_EVENTS) {
      expect(h.count(type)).toBe(0);
    }
    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
    expect(pinkie.domWatch).toBe(domWatch);
  });

  it("dispose leaves a Pinkie.metreMinimap it no longer owns", () => {
    const pinkie: Pinkie = {};
    const h = makeHarness({ pinkie });
    const boot = startMetreMinimap(h.target);
    const replacement = { paint: vi.fn() };
    pinkie.metreMinimap = replacement;

    boot?.dispose();

    expect(pinkie.metreMinimap).toBe(replacement);
    for (const type of WINDOW_EVENTS) {
      expect(h.count(type)).toBe(0);
    }
  });

  it("dispose is idempotent and allows a fresh start afterwards", () => {
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { domWatch };
    const h = makeHarness({ pinkie });
    const first = startMetreMinimap(h.target);

    first?.dispose();
    first?.dispose();
    expect(domWatch.unwatch).toHaveBeenCalledTimes(1);
    expect(h.removeEventListener).toHaveBeenCalledTimes(WINDOW_EVENTS.length);

    const second = startMetreMinimap(h.target);
    expect(second).not.toBeNull();
    expect(second?.minimap).not.toBe(first?.minimap);
    expect(pinkie.metreMinimap).toBe(second?.minimap);
    second?.dispose();
  });
});

describe("installMetreMinimap", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "Pinkie");
    Reflect.deleteProperty(document, "readyState");
  });

  it("defers the decision to DOMContentLoaded while the document is loading", () => {
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { domWatch };
    const h = makeHarness({ pinkie, readyState: "loading" });

    const cleanup = installMetreMinimap(h.target);

    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
    expect(domWatch.watch).not.toHaveBeenCalled();
    expect(h.addEventListener).not.toHaveBeenCalled();

    h.setReadyState("interactive");
    h.domContentLoaded();
    expect(pinkie.metreMinimap).toBeDefined();
    expect(domWatch.watch).toHaveBeenCalledTimes(1);
    h.domContentLoaded();
    expect(domWatch.watch).toHaveBeenCalledTimes(1);
    expect(h.count("resize")).toBe(1);

    cleanup();
    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
    expect(h.count("resize")).toBe(0);
  });

  it("lets a legacy script that claims Pinkie.metreMinimap before DOMContentLoaded win", () => {
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { domWatch };
    const h = makeHarness({ pinkie, readyState: "loading" });
    const cleanup = installMetreMinimap(h.target);
    const legacy = { paint: vi.fn() };

    pinkie.metreMinimap = legacy;
    h.setReadyState("interactive");
    h.domContentLoaded();

    expect(pinkie.metreMinimap).toBe(legacy);
    expect(domWatch.watch).not.toHaveBeenCalled();
    expect(h.addEventListener).not.toHaveBeenCalled();
    expect(h.requestAnimationFrame).not.toHaveBeenCalled();

    cleanup();
    expect(pinkie.metreMinimap).toBe(legacy);
  });

  it.each(["interactive", "complete"] as const)(
    "starts immediately when readyState is %s",
    (readyState) => {
      const pinkie: Pinkie = { domWatch: makeDomWatch() };
      const h = makeHarness({ pinkie, readyState });
      const docListen = vi.spyOn(h.doc, "addEventListener");

      const cleanup = installMetreMinimap(h.target);

      expect(pinkie.metreMinimap).toBeDefined();
      expect(h.count("resize")).toBe(1);
      expect(docListen).not.toHaveBeenCalled();

      cleanup();
      expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
      expect(h.count("resize")).toBe(0);
      cleanup();
    },
  );

  it("cancels installation when cleaned up before DOMContentLoaded", () => {
    const domWatch = makeDomWatch();
    const pinkie: Pinkie = { domWatch };
    const h = makeHarness({ pinkie, readyState: "loading" });
    const docListen = vi.spyOn(h.doc, "addEventListener");
    const docUnlisten = vi.spyOn(h.doc, "removeEventListener");

    const cleanup = installMetreMinimap(h.target);
    expect(docListen).toHaveBeenCalledWith("DOMContentLoaded", expect.any(Function), {
      once: true,
    });

    cleanup();
    expect(docUnlisten).toHaveBeenCalledWith("DOMContentLoaded", docListen.mock.calls[0]?.[1]);

    h.setReadyState("interactive");
    h.domContentLoaded();
    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
    expect(domWatch.watch).not.toHaveBeenCalled();
    expect(h.addEventListener).not.toHaveBeenCalled();
    cleanup();
    expect(docUnlisten).toHaveBeenCalledTimes(1);
  });

  it("returns a no-op cleanup when the target has no document", () => {
    const pinkie: Pinkie = {};
    const h = makeHarness({ pinkie });

    const noDocument = { ...h.target, document: undefined as unknown as Document };

    const cleanup = installMetreMinimap(noDocument);

    expect(cleanup).toBeTypeOf("function");
    expect(() => cleanup()).not.toThrow();
    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
    expect(h.addEventListener).not.toHaveBeenCalled();
  });

  it("falls back to the global window when no target is given", () => {
    Object.defineProperty(document, "readyState", { configurable: true, get: () => "complete" });
    const globalTarget = window as unknown as MetreMinimapTarget;

    const cleanup = installMetreMinimap();

    const pinkie = globalTarget.Pinkie as Pinkie;
    expect(pinkie.metreMinimap).toEqual(expect.objectContaining({ layout, label }));

    cleanup();
    expect(Object.hasOwn(pinkie, "metreMinimap")).toBe(false);
  });
});
