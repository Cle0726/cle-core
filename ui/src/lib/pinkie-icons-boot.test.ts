/* @vitest-environment jsdom */

// K6-17 icons boot: TDD contract for installing the frozen native icon set
// under the legacy window.PinkieIcons reading bridge, non-destructively.
import { describe, expect, it } from "vitest";
import { installPinkieIcons } from "./pinkie-icons-boot.ts";
import { PINKIE_ICONS } from "./pinkie-icons.ts";

describe("installPinkieIcons", () => {
  it("installs the frozen native object on a fresh target", () => {
    const target: Record<string, unknown> = {};
    expect(installPinkieIcons(target)).toBe(true);
    expect(target.PinkieIcons).toBe(PINKIE_ICONS);
    expect(Object.isFrozen(PINKIE_ICONS)).toBe(true);
  });

  it("never overwrites a foreign legacy PinkieIcons object", () => {
    const existing = Object.freeze({ markup: () => "legacy" });
    const target: Record<string, unknown> = { PinkieIcons: existing };
    expect(installPinkieIcons(target)).toBe(false);
    expect(target.PinkieIcons).toBe(existing);
  });

  it("is idempotent across repeated boots", () => {
    const target: Record<string, unknown> = {};
    expect(installPinkieIcons(target)).toBe(true);
    expect(installPinkieIcons(target)).toBe(false);
    expect(target.PinkieIcons).toBe(PINKIE_ICONS);
  });
});
