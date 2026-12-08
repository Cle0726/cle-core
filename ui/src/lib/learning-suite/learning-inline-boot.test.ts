// learning-inline boot: wiring to the page (legacy global, namespace, start timing, siblings).
import { afterEach, describe, expect, it } from "vitest";
import { installLearningInline } from "./learning-inline-boot.ts";

const SESSION = "agent:learning:s1";
const LEGACY = "__pinkieLearningInline";
const ref = (id: string, kind = "process_flow") => ({
  v: 1,
  sessionKey: SESSION,
  kind,
  id,
  title: id,
});

function makeTarget(extra: Record<string, unknown> = {}, readyState = "complete") {
  const doc = document.implementation.createHTMLDocument("t");
  Object.defineProperty(doc, "readyState", { value: readyState, configurable: true });
  const events = new EventTarget();
  const calls: Array<[string, unknown, unknown]> = [];
  const target: Record<string, any> = {
    document: doc,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    location: window.location,
    localStorage,
    crypto: { randomUUID: () => "uuid" },
    __laolaoSidebar: {
      gwRequest: async (method: string, params: unknown, timeout: unknown) => {
        calls.push([method, params, timeout]);
        return {
          activity: null,
          visual: { definition: { steps: [{ id: "x", label: "读入" }] }, state: {}, revision: 1 },
        };
      },
    },
    ...extra,
  };
  const addSlot = (cards: unknown[]) => {
    const slot = doc.createElement("div") as HTMLElement & Record<string, unknown>;
    slot.setAttribute("data-pinkie-learning-slot", "t");
    slot.pinkieLearningSession = SESSION;
    slot.pinkieLearningCards = cards;
    doc.body.append(slot);
    return slot;
  };
  return { target, doc, calls, addSlot };
}
const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
const cards = (doc: Document) => doc.querySelectorAll(".pinkie-learning-inline").length;

const bridges: Array<{ dispose: () => void }> = [];
afterEach(() => {
  for (const bridge of bridges.splice(0)) {
    bridge.dispose();
  }
});
const install = (target: Record<string, any>) => {
  const bridge = installLearningInline(target);
  if (bridge) {
    bridges.push(bridge);
  }
  return bridge;
};

describe("installLearningInline", () => {
  it("stays inert while the legacy injection or another owner is there", () => {
    expect(install(makeTarget({ __pinkieLearningInline: {} }).target)).toBeNull();
    expect(install(makeTarget({ Pinkie: { learning: { inline: {} } } }).target)).toBeNull();
    expect(install(makeTarget({ Pinkie: 1 }).target)).toBeNull();
    expect(installLearningInline({})).toBeNull();
  });

  it("publishes Pinkie.learning.inline, mounts existing slots and reads the gateway per call", async () => {
    const { target, doc, calls, addSlot } = makeTarget({ Pinkie: { learning: { practice: {} } } });
    addSlot([ref("p1")]);
    const bridge = install(target);
    expect(target.Pinkie.learning.inline).toBe(bridge);
    expect(Object.keys(target.Pinkie.learning).toSorted()).toEqual(["inline", "practice"]);
    expect(target[LEGACY]).toBeUndefined();
    await tick();
    await tick();
    expect(cards(doc)).toBe(1);
    expect(calls[0]).toEqual(["pinkie.learning.inline.get", ref("p1"), 16000]);
    expect(bridge?.hasActivity(SESSION, "p1")).toBe(true);
    bridge?.dispose();
    expect(cards(doc)).toBe(0);
    expect("inline" in target.Pinkie.learning).toBe(false);
  });

  it("scans only after DOMContentLoaded, and steps aside if the legacy injection ran first", async () => {
    const late = makeTarget({}, "loading");
    late.addSlot([ref("p1")]);
    install(late.target);
    await tick();
    expect(cards(late.doc)).toBe(0);
    late.doc.dispatchEvent(new Event("DOMContentLoaded"));
    await tick();
    expect(cards(late.doc)).toBe(1);

    const legacy = makeTarget({}, "loading");
    legacy.addSlot([ref("p1")]);
    install(legacy.target);
    legacy.target[LEGACY] = { mount() {} };
    legacy.doc.dispatchEvent(new Event("DOMContentLoaded"));
    await tick();
    expect(cards(legacy.doc)).toBe(0);
    expect(legacy.target.Pinkie.learning.inline).toBeUndefined();
  });

  it("removes its cards when the legacy injection mounts later", async () => {
    const { target, doc, addSlot } = makeTarget();
    addSlot([ref("p1")]);
    install(target);
    await tick();
    expect(cards(doc)).toBe(1);
    target[LEGACY] = {};
    target.dispatchEvent(new CustomEvent("pinkie:learning-inline-mounted", { detail: ref("p1") }));
    expect(cards(doc)).toBe(0);
    expect(target.Pinkie.learning.inline).toBeUndefined();
  });

  it("prefers native sibling renderers over the legacy globals", async () => {
    const used: string[] = [];
    const renderer = (name: string) => ({ render: () => void used.push(name) });
    const { target, addSlot } = makeTarget({
      Pinkie: { learning: { practice: renderer("native") } },
      __pinkieLearningPractice: renderer("legacy"),
      __pinkieLearningExplore: renderer("legacy-explore"),
    });
    addSlot([ref("c1", "c_program"), ref("e1", "logic_lab")]);
    install(target);
    await tick();
    await tick();
    expect(used.toSorted()).toEqual(["legacy-explore", "native"]);
  });

  it("finds slots added later through Pinkie.domWatch", async () => {
    const { target, doc, addSlot } = makeTarget({
      Pinkie: {
        domWatch: {
          createObserver: (cb: MutationCallback) => {
            const mo = new MutationObserver(cb);
            return {
              watch: (node: Node) => mo.observe(node, { childList: true, subtree: true }),
              disconnect: () => mo.disconnect(),
            };
          },
        },
      },
    });
    install(target);
    await tick();
    addSlot([ref("p2")]);
    await tick();
    await tick();
    expect(cards(doc)).toBe(1);
  });
});
