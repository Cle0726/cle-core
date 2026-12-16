// learning-library boot: wiring to the page (legacy global, namespace, start timing, tick routing).
import { afterEach, describe, expect, it } from "vitest";
import { installLearningLibrary } from "./learning-library-boot.ts";

const LEGACY = "__pinkieLibrary";
const QUIET = "__pinkieQuiet";
const SIDEBAR = "__laolaoSidebar";

function makeTarget(extra: Record<string, unknown> = {}, readyState = "complete") {
  const doc = document.implementation.createHTMLDocument("t");
  Object.defineProperty(doc, "readyState", { value: readyState, configurable: true });
  doc.documentElement.dataset.laolaoMode = "learning";
  doc.body.innerHTML = '<div class="agent-chat__composer-actions"></div>';
  const events = new EventTarget();
  const intervals: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  const target: Record<string, any> = {
    document: doc,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    location: window.location,
    crypto: { randomUUID: () => "uuid" },
    setInterval: (fn: () => void, ms: number) => {
      intervals.push({ fn, ms, cleared: false });
      return intervals.length - 1;
    },
    clearInterval: (id: number) => {
      intervals[id].cleared = true;
    },
    ...extra,
  };
  const entry = () => doc.querySelector(".pinkie-library-entry");
  return { target, doc, intervals, entry };
}

const bridges: Array<{ dispose: () => void }> = [];
afterEach(() => {
  for (const bridge of bridges.splice(0)) {
    bridge.dispose();
  }
});
const install = (target: Record<string, any>, importModule?: (url: string) => Promise<unknown>) => {
  const bridge = installLearningLibrary(target, importModule);
  if (bridge) {
    bridges.push(bridge);
  }
  return bridge;
};

describe("installLearningLibrary", () => {
  it("stays inert while the legacy injection or another owner is there", () => {
    expect(install(makeTarget({ [LEGACY]: {} }).target)).toBeNull();
    expect(install(makeTarget({ Pinkie: { learning: { library: {} } } }).target)).toBeNull();
    expect(install(makeTarget({ Pinkie: 1 }).target)).toBeNull();
    expect(installLearningLibrary({})).toBeNull();
  });

  it("publishes Pinkie.learning.library with the injection's API and mounts the entry", () => {
    const { target, entry, intervals } = makeTarget({ Pinkie: { learning: { inline: {} } } });
    const bridge = install(target);
    expect(target.Pinkie.learning.library).toBe(bridge);
    expect(Object.getOwnPropertyDescriptor(target.Pinkie.learning, "library")).toMatchObject({
      writable: true,
      enumerable: true,
      configurable: true,
    });
    expect(Object.keys(target.Pinkie.learning).toSorted()).toEqual(["inline", "library"]);
    expect(Object.keys(bridge ?? {}).toSorted()).toEqual(
      [
        "askSelection",
        "chooseFile",
        "closeReader",
        "dispose",
        "go",
        "highlight",
        "importFile",
        "open",
        "saveSelection",
        "selectionSource",
        "shelf",
        "state",
      ].toSorted(),
    );
    expect(target[LEGACY]).toBeUndefined();
    expect(entry()?.textContent).toBe("资料");
    expect(intervals.map((i) => i.ms)).toEqual([1200]);
    bridge?.dispose();
    expect(entry()).toBeNull();
    expect(intervals[0].cleared).toBe(true);
    expect("library" in target.Pinkie.learning).toBe(false);
  });

  it("lets a later script assign Pinkie.learning.library without throwing (#427)", () => {
    const { target } = makeTarget();
    const bridge = install(target);
    const other = { open() {} };
    expect(() => {
      target.Pinkie.learning.library = other;
    }).not.toThrow();
    expect(target.Pinkie.learning.library).toBe(other);
    bridge?.dispose();
    expect(target.Pinkie.learning.library).toBe(other);
  });

  it("starts only after DOMContentLoaded and steps aside if the legacy injection ran first", () => {
    const late = makeTarget({}, "loading");
    install(late.target);
    expect(late.entry()).toBeNull();
    late.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(late.entry()).not.toBeNull();

    const legacy = makeTarget({}, "loading");
    install(legacy.target);
    legacy.target[LEGACY] = {};
    legacy.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(legacy.entry()).toBeNull();
    expect(legacy.target.Pinkie.learning.library).toBeUndefined();
  });

  it("removes itself on the next tick when the legacy injection turns up later", () => {
    const { target, entry, intervals } = makeTarget();
    install(target);
    expect(entry()).not.toBeNull();
    target[LEGACY] = {};
    intervals[0].fn();
    expect(entry()).toBeNull();
    expect(target.Pinkie.learning.library).toBeUndefined();
  });

  it("hands the tick to the quiet scheduler, else the shared domWatch.poll", () => {
    const quietCalls: Array<[string, number]> = [];
    const quiet = makeTarget({
      [QUIET]: {
        interval: (name: string, _fn: () => void, ms: number) => quietCalls.push([name, ms]),
      },
    });
    install(quiet.target);
    expect(quietCalls).toEqual([["learning-library", 1200]]);
    expect(quiet.intervals).toHaveLength(0);

    let stopped = false;
    const polls: number[] = [];
    const watched = makeTarget({
      Pinkie: {
        domWatch: {
          poll: (_fn: () => void, ms: number) => {
            polls.push(ms);
            return { stop: () => void (stopped = true) };
          },
        },
      },
    });
    install(watched.target)?.dispose();
    expect(polls).toEqual([1200]);
    expect(stopped).toBe(true);
    expect(watched.intervals).toHaveLength(0);
  });

  it("reads the gateway per call and loads vendor modules through __pinkieAsset", async () => {
    const calls: string[] = [];
    const loaded: string[] = [];
    const { target } = makeTarget({ __pinkieAsset: (path: string) => `/cdn${path}` });
    const bridge = install(target, async (url) => {
      loaded.push(url);
      throw new Error("stop here");
    });
    await expect(bridge?.shelf()).resolves.toBeUndefined();
    target[SIDEBAR] = {
      gwRequest: async (method: string) => {
        calls.push(method);
        return method.endsWith(".book")
          ? { book: { id: "p", title: "p", type: "pdf", bytes: 0, locations: 1 }, locations: [] }
          : {};
      },
    };
    target.document.body.append(
      Object.assign(target.document.createElement("div"), { className: "chat-split-container" }),
    );
    await expect(bridge?.open("p")).rejects.toThrow("stop here");
    expect(calls[0]).toBe("pinkie.learning.library.book");
    expect(loaded).toEqual(["/cdn/laolao-vendor-pdf-compat.js"]);
  });
});
