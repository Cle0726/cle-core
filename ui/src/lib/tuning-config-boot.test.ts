/* @vitest-environment jsdom */

// K6-17 tuning boot: behaviour contract of the native PinkieTuning store
// (laolao-tuning.js): precedence, persistence, events, ease overlay, bridge.
import { describe, expect, it } from "vitest";
import { installPageWarmup } from "./page-warmup-boot.ts";
import { createPinkieTuning, installPinkieTuning } from "./tuning-config-boot.ts";

const KEY = "pinkie.tuning.v1";

function makeTarget(stored?: unknown, dpr = 3) {
  const store = new Map<string, string>();
  if (stored !== undefined) {
    store.set(KEY, typeof stored === "string" ? stored : JSON.stringify(stored));
  }
  const events: CustomEvent[] = [];
  const listeners: Array<(event: { key: string | null }) => void> = [];
  const target: Record<string, unknown> = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
    devicePixelRatio: dpr,
    addEventListener: (_type: string, fn: (event: { key: string | null }) => void) =>
      listeners.push(fn),
    dispatchEvent: (event: CustomEvent) => {
      events.push(event);
      return true;
    },
  };
  return { target, store, events, listeners };
}

describe("createPinkieTuning", () => {
  it("standard level with nothing stored returns the caller fallback / default", () => {
    const { target } = makeTarget();
    const t = createPinkieTuning(target as never);
    expect(t.level).toBe("standard");
    expect(t.get("history.maxChars", 111)).toBe(111);
    expect(t.get("history.maxChars")).toBe(240000);
    expect(t.num("warmup.maxRoutes", 8)).toBe(8);
    expect(t.num("nope", 7)).toBe(7);
  });

  it("level presets apply, manual overrides win, and bad stored data is ignored", () => {
    const { target } = makeTarget({
      version: 1,
      level: "saver",
      values: { "history.maxChars": 500000, "bogus.key": 1, "warmup.maxRoutes": 5 },
    });
    const t = createPinkieTuning(target as never);
    expect(t.level).toBe("saver");
    expect(t.get("effects.ambientFps", 30)).toBe(20);
    expect(t.get("history.maxChars", 1)).toBe(500000);
    expect(t.overrides).toEqual({ "history.maxChars": 500000 });
    expect(createPinkieTuning(makeTarget("not json").target as never).level).toBe("standard");
    expect(createPinkieTuning(makeTarget({ version: 2, level: "max" }).target as never).level).toBe(
      "standard",
    );
  });

  it("setLevel persists, clears manual values and reports changed keys", () => {
    const { target, store, events } = makeTarget();
    const t = createPinkieTuning(target as never);
    t.setLevel("max");
    expect(JSON.parse(store.get(KEY) as string)).toEqual({ version: 1, level: "max", values: {} });
    expect(events).toHaveLength(1);
    const detail = events[0].detail as { keys: string[]; level: string };
    expect(detail.level).toBe("max");
    expect(detail.keys).toContain("history.maxChars");
    t.setLevel("nope");
    expect(t.level).toBe("max");
  });

  it("set validates, stores an override, and drops it when equal to the level value", () => {
    const { target, store } = makeTarget();
    const t = createPinkieTuning(target as never);
    expect(t.set("history.maxChars", 12345)).toBe(false);
    expect(t.set("nope", 1)).toBe(false);
    expect(t.set("history.maxChars", 500000)).toBe(true);
    expect(t.overrides).toEqual({ "history.maxChars": 500000 });
    expect(t.set("history.maxChars", 240000)).toBe(true);
    expect(t.overrides).toEqual({});
    expect(store.has(KEY)).toBe(false);
  });

  it("reset returns to standard and removes the stored key", () => {
    const { target, store } = makeTarget({ version: 1, level: "max", values: {}, auto: true });
    const t = createPinkieTuning(target as never);
    expect(t.auto).toBe(true);
    t.reset();
    expect(t.level).toBe("standard");
    expect(t.auto).toBe(false);
    expect(store.has(KEY)).toBe(false);
  });

  it("only writes `auto` when switched on", () => {
    const { target, store } = makeTarget();
    const t = createPinkieTuning(target as never);
    t.setAuto(true);
    expect(JSON.parse(store.get(KEY) as string)).toEqual({
      version: 1,
      level: "standard",
      values: {},
      auto: true,
    });
    t.setAuto(false);
    expect(store.has(KEY)).toBe(false);
  });

  it("ease overlay applies only on standard + auto, never beats manual values, only steps down", () => {
    const { target, events } = makeTarget();
    const t = createPinkieTuning(target as never);
    expect(t.setEase({ "effects.ambientFps": 20 })).toEqual([]);
    expect(t.get("effects.ambientFps", 30)).toBe(30);
    // The overlay is remembered while auto is off and takes effect once it is on.
    t.setAuto(true);
    expect(t.get("effects.ambientFps", 30)).toBe(20);
    const last = events.at(-1);
    expect(last ? (last.detail as { keys: string[] }).keys : []).toEqual(["effects.ambientFps"]);
    events.length = 0;
    // Values above the default (particles 2) are rejected; unknown keys too.
    expect(t.setEase({ "effects.ambientFps": 20, "effects.particles": 2, bad: 1 })).toEqual([]);
    expect(t.get("effects.particles", 1)).toBe(1);
    expect(t.easing).toEqual({ "effects.ambientFps": 20 });
    expect(events).toHaveLength(0);
    expect(t.setEase({})).toEqual(["effects.ambientFps"]);
    expect(t.get("effects.ambientFps", 30)).toBe(30);
    expect(events).toHaveLength(1);
    t.setEase({ "effects.ambientFps": 20 });
    t.set("effects.ambientFps", 60);
    expect(t.get("effects.ambientFps", 30)).toBe(60);
  });

  it("pixelRatio follows the render.pixelRatio choice", () => {
    const t = createPinkieTuning(makeTarget(undefined, 3).target as never);
    expect(t.pixelRatio()).toBe(2);
    expect(t.pixelRatio(1.5)).toBe(1.5);
    t.set("render.pixelRatio", "native");
    expect(t.pixelRatio()).toBe(3);
    t.set("render.pixelRatio", "low");
    expect(t.pixelRatio()).toBe(1);
  });

  it("follows cross-tab storage events for its own key only", () => {
    const { target, store, events, listeners } = makeTarget();
    const t = createPinkieTuning(target as never);
    store.set(KEY, JSON.stringify({ version: 1, level: "max", values: {} }));
    listeners[0]({ key: "other" });
    expect(t.level).toBe("standard");
    listeners[0]({ key: KEY });
    expect(t.level).toBe("max");
    expect(events).toHaveLength(1);
  });

  it("snapshot lists every spec key", () => {
    const t = createPinkieTuning(makeTarget().target as never);
    expect(Object.keys(t.snapshot())).toHaveLength(12);
    expect(Object.isFrozen(t)).toBe(true);
  });
});

describe("installPinkieTuning", () => {
  it("publishes PinkieTuning and Pinkie.tuning", () => {
    const { target } = makeTarget();
    const api = installPinkieTuning(target as never);
    expect(target.PinkieTuning).toBe(api);
    expect((target.Pinkie as { tuning: unknown }).tuning).toBe(api);
  });

  it("is inert when a legacy PinkieTuning exists and keeps a foreign Pinkie", () => {
    const { target } = makeTarget();
    const legacy = Object.freeze({});
    target.PinkieTuning = legacy;
    expect(installPinkieTuning(target as never)).toBeNull();
    expect(target.PinkieTuning).toBe(legacy);
    const foreign = makeTarget().target;
    foreign.Pinkie = "legacy";
    expect(installPinkieTuning(foreign as never)).not.toBeNull();
    expect(foreign.Pinkie).toBe("legacy");
  });
});

it("publishes a saved non-default preset before the first native warmup consumer runs", () => {
  const { target } = makeTarget({
    version: 1,
    level: "saver",
    values: { "history.maxChars": 500000 },
  });
  const doc = document.implementation.createHTMLDocument("synthetic warmup");
  target.document = doc;
  target.location = new URL("http://fixture.test/overview");
  target.requestIdleCallback = () => 0;
  const api = installPinkieTuning(target as never)!;
  expect(api.pixelRatio(2)).toBe(1);
  expect(api.num("history.maxChars", 240000)).toBe(500000);
  const consumer = installPageWarmup(target as never)!;
  try {
    for (let i = 0; i < 8; i += 1) {
      consumer.warmRoute(`http://fixture.test/settings-${i}`);
    }
    // The native consumer uses the actual installed store from its very
    // first call, not a mock num() implementation or delayed change event.
    expect(consumer.warmedRoutes.size).toBe(4);
    expect(doc.querySelectorAll('link[rel="prefetch"]')).toHaveLength(4);
  } finally {
    consumer.dispose();
  }
});
