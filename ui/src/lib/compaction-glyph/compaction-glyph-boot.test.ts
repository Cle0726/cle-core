/* @vitest-environment jsdom */

// K6 compaction-glyph boot: publishing contract for the legacy bridge.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installCompactionGlyph } from "./compaction-glyph-boot.ts";

const LEGACY_KEY = "__pinkieCompactionGlyph";

// jsdom has no canvas: hand the renderer a permissive 2D context and Path2D.
const anyCall = (): object =>
  new Proxy(
    {},
    {
      get: () => vi.fn(anyCall),
      set: () => true,
    },
  );

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() =>
    anyCall()) as never);
  vi.stubGlobal("Path2D", function Path2DStub() {
    return anyCall();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeTarget(extra: Record<string, unknown> = {}) {
  const listeners = new Map<string, Array<() => void>>();
  const target: Record<string, unknown> = {
    document,
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    addEventListener: (type: string, fn: () => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    devicePixelRatio: 3,
    ...extra,
  };
  return { target, listeners };
}

describe("installCompactionGlyph", () => {
  it("publishes the renderer on __pinkieCompactionGlyph and Pinkie.compactionGlyph", () => {
    const { target } = makeTarget();
    const glyph = installCompactionGlyph(target as never);
    expect(target[LEGACY_KEY]).toBe(glyph);
    expect((target.Pinkie as { compactionGlyph: unknown }).compactionGlyph).toBe(glyph);
    for (const method of ["mount", "setVisible", "park", "dispose", "status"] as const) {
      expect(typeof glyph?.[method]).toBe("function");
    }
    expect(glyph?.status()).toMatchObject({ renderers: 0, phase: "idle" });
  });

  it("mount puts one 34px canvas into the target and park removes it", () => {
    const { target } = makeTarget();
    const glyph = installCompactionGlyph(target as never);
    const notice = document.createElement("div");
    document.body.append(notice);
    glyph?.mount(notice, "complete");
    expect(notice.querySelector("canvas")).not.toBeNull();
    expect(glyph?.status().renderers).toBe(1);
    expect(glyph?.status().mode).toBe("static");
    glyph?.park(notice);
    expect(notice.querySelector("canvas")).toBeNull();
    notice.remove();
  });

  it("uses PinkieTuning.pixelRatio when present", () => {
    const pixelRatio = vi.fn(() => 1);
    const { target } = makeTarget({ PinkieTuning: { pixelRatio } });
    // Like the injection, the ratio is read when the notice is laid out.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(240);
    const glyph = installCompactionGlyph(target as never);
    const notice = document.createElement("div");
    document.body.append(notice);
    glyph?.mount(notice, "complete");
    expect(pixelRatio).toHaveBeenCalledWith(2);
    glyph?.dispose();
    notice.remove();
  });

  it("follows the theme through the shared Pinkie.domWatch observer", () => {
    const observer = { watch: vi.fn(), disconnect: vi.fn() };
    const createObserver = vi.fn(() => observer);
    const { target } = makeTarget();
    const glyph = installCompactionGlyph(target as never);
    // Resolved when a notice first mounts, so dom-watch may install later.
    (target.Pinkie as Record<string, unknown>).domWatch = { createObserver };
    const notice = document.createElement("div");
    document.body.append(notice);
    glyph?.mount(notice, "complete");
    expect(createObserver).toHaveBeenCalledTimes(1);
    expect(observer.watch).toHaveBeenCalledWith(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-pinkie-night", "data-theme-mode"],
    });
    glyph?.dispose();
    expect(observer.disconnect).toHaveBeenCalled();
    notice.remove();
  });

  it("disposes on pagehide", () => {
    const { target, listeners } = makeTarget();
    const glyph = installCompactionGlyph(target as never);
    const notice = document.createElement("div");
    document.body.append(notice);
    glyph?.mount(notice, "complete");
    listeners.get("pagehide")?.forEach((fn) => fn());
    expect(glyph?.status().renderers).toBe(0);
    notice.remove();
  });

  it("is inert when a legacy renderer exists or there is no document", () => {
    const legacy = {};
    const { target } = makeTarget({ [LEGACY_KEY]: legacy });
    expect(installCompactionGlyph(target as never)).toBeNull();
    expect(target[LEGACY_KEY]).toBe(legacy);
    expect(installCompactionGlyph({})).toBeNull();
  });
});
