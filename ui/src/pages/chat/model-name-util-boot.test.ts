/* @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { joinVersionDigits, normalizeModelLabel } from "./model-display.ts";
import { installModelNameUtil } from "./model-name-util-boot.ts";

describe("installModelNameUtil", () => {
  it("installs the frozen API on window.Pinkie.modelNameUtil", () => {
    const target: Record<string, unknown> = {};
    expect(installModelNameUtil(target)).toBe(true);
    const pinkie = target.Pinkie as Record<string, unknown>;
    const util = pinkie.modelNameUtil as Record<string, unknown>;
    expect(util.joinVersionDigits).toBe(joinVersionDigits);
    expect(util.normalizeLabel).toBe(normalizeModelLabel);
    expect(Object.isFrozen(util)).toBe(true);
  });

  it("matches the legacy injection's joinVersionDigits behavior", () => {
    const target: Record<string, unknown> = {};
    installModelNameUtil(target);
    const util = (target.Pinkie as Record<string, unknown>).modelNameUtil as Record<
      string,
      unknown
    >;
    const join = util.joinVersionDigits as typeof joinVersionDigits;
    expect(join(["claude", "opus", "5", "5"])).toEqual(["claude", "opus", "5.5"]);
    // Long numeric tails (dates) are left alone, exactly like the injection.
    expect(join(["claude", "opus", "4", "20250514"])).toEqual(["claude", "opus", "4", "20250514"]);
  });

  it("matches the legacy injection's normalizeLabel behavior", () => {
    const target: Record<string, unknown> = {};
    installModelNameUtil(target);
    const util = (target.Pinkie as Record<string, unknown>).modelNameUtil as Record<
      string,
      unknown
    >;
    const normalize = util.normalizeLabel as typeof normalizeModelLabel;
    expect(normalize("Claude Opus 5 5")).toBe("Claude Opus 5.5");
    expect(normalize("Claude Opus 4.6 20260514")).toBe("Claude Opus 4.6");
    expect(normalize("Claude Opus 4.6 20260514", true)).toBe("Claude Opus 4.6 20260514");
  });

  it("preserves other window.Pinkie keys", () => {
    const target: Record<string, unknown> = { Pinkie: { runState: { x: 1 } } };
    installModelNameUtil(target);
    expect((target.Pinkie as Record<string, unknown>).runState).toEqual({ x: 1 });
  });

  it("never overwrites a foreign modelNameUtil bridge (legacy injection already loaded)", () => {
    const existing = { joinVersionDigits: () => [], normalizeLabel: (s: string) => s };
    const target: Record<string, unknown> = { Pinkie: { modelNameUtil: existing } };
    expect(installModelNameUtil(target)).toBe(false);
    expect((target.Pinkie as Record<string, unknown>).modelNameUtil).toBe(existing);
  });

  it("does nothing when window.Pinkie is a non-object primitive", () => {
    const target: Record<string, unknown> = { Pinkie: "legacy-string-marker" };
    expect(installModelNameUtil(target)).toBe(false);
    expect(target.Pinkie).toBe("legacy-string-marker");
  });

  it("survives a legacy injection script re-assigning Pinkie.modelNameUtil after native installs (C7 #432)", () => {
    const target: Record<string, unknown> = {};
    installModelNameUtil(target);
    const pinkie = target.Pinkie as Record<string, unknown>;
    const legacyLateUtil = { joinVersionDigits: () => [], normalizeLabel: (s: string) => s };
    expect(() => {
      pinkie.modelNameUtil = legacyLateUtil;
    }).not.toThrow();
    // Native installed first, so it keeps winning; the late write is silently swallowed.
    expect(pinkie.modelNameUtil).toBe(pinkie.modelNameUtil as Record<string, unknown>);
    expect((pinkie.modelNameUtil as { joinVersionDigits: unknown }).joinVersionDigits).not.toBe(
      legacyLateUtil.joinVersionDigits,
    );
  });
});
