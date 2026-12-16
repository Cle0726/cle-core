/* @vitest-environment jsdom */

// K6 cle-signature boot: publishing contract for the legacy window.CleSignature bridge.
import { describe, expect, it } from "vitest";
import { installCleSignature } from "./cle-signature-boot.ts";
import { CLE_SIGNATURE } from "./signature-geometry.ts";

const KEYS = ["centerline", "outline", "skew", "strokes", "view", "width"];

describe("installCleSignature", () => {
  it("yields when a legacy injection already owns window.CleSignature", () => {
    const legacy = { view: { w: 1, h: 1 } };
    const target: Record<string, unknown> = { CleSignature: legacy };
    expect(installCleSignature({ target })).toBeNull();
    expect(target.CleSignature).toBe(legacy);
    expect(target.Pinkie).toBeUndefined();
  });

  it("installs a non-configurable CleSignature and Pinkie.cleSignature with exactly 6 keys", () => {
    const pinkie = { other: 1 };
    const target: Record<string, unknown> = { Pinkie: pinkie };
    const api = installCleSignature({ target });
    expect(api).toBe(CLE_SIGNATURE);
    expect(target.CleSignature).toBe(api);
    expect(target.Pinkie).toBe(pinkie);
    expect((target.Pinkie as { cleSignature: unknown }).cleSignature).toBe(api);
    expect(Object.keys(api ?? {}).toSorted()).toEqual(KEYS);

    const desc = Object.getOwnPropertyDescriptor(target, "CleSignature");
    expect(desc?.configurable).toBe(false);
    expect(desc?.enumerable).toBe(true);
    expect(typeof desc?.get).toBe("function");

    // ES modules run in strict mode: the legacy script's late assignment must not throw.
    expect(() => {
      target.CleSignature = { view: { w: 0, h: 0 } };
    }).not.toThrow();
    expect(target.CleSignature).toBe(api);
    expect(installCleSignature({ target })).toBeNull();
  });

  it("creates window.Pinkie when it is missing", () => {
    const target: Record<string, unknown> = {};
    const api = installCleSignature({ target });
    expect((target.Pinkie as { cleSignature: unknown }).cleSignature).toBe(api);
  });

  it("matches CLE_SIGNATURE for outline / skew / width / strokes", () => {
    const target: Record<string, unknown> = {};
    const api = installCleSignature({ target });
    expect(api).not.toBeNull();
    if (!api) {
      return;
    }
    expect(api.view).toEqual({ w: 200, h: 96 });
    expect(api.strokes).toBe(CLE_SIGNATURE.strokes);
    expect(api.strokes.map((s) => s.id)).toEqual(["C", "d1", "le", "d2"]);
    expect(api.skew(10, 20)).toEqual(CLE_SIGNATURE.skew(10, 20));
    expect(api.skew(0, 64)).toEqual({ x: 0, y: 64 });
    expect(api.width(5.2, 0.5, 0.4, false)).toBe(CLE_SIGNATURE.width(5.2, 0.5, 0.4, false));
    expect(api.width(4.6, -1, 0.99, true)).toBe(CLE_SIGNATURE.width(4.6, -1, 0.99, true));

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const paths = api.outline(svg);
    expect(paths).toEqual(CLE_SIGNATURE.outline(svg));
    expect(paths).toHaveLength(4);
    for (const d of paths) {
      expect(d).toMatch(/^M.+Z$/);
    }
    // The host is only used for measuring: outline leaves no path behind.
    expect(svg.childNodes).toHaveLength(0);
  });
});
