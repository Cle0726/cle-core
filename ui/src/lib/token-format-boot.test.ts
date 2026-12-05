/* @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { installTokenFormat } from "./token-format-boot.ts";
import { TOKEN_FORMAT } from "./token-format.ts";

describe("installTokenFormat", () => {
  it("installs the frozen API on window.Pinkie.tokenFormat", () => {
    const target: Record<string, unknown> = {};
    expect(installTokenFormat(target)).toBe(true);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.tokenFormat).toBe(TOKEN_FORMAT);
    expect(Object.isFrozen(TOKEN_FORMAT)).toBe(true);
  });

  it("preserves other window.Pinkie keys", () => {
    const target: Record<string, unknown> = { Pinkie: { runState: { x: 1 } } };
    installTokenFormat(target);
    expect((target.Pinkie as Record<string, unknown>).runState).toEqual({ x: 1 });
  });

  it("never overwrites a foreign tokenFormat bridge", () => {
    const existing = { tokens: () => "legacy" };
    const target: Record<string, unknown> = { Pinkie: { tokenFormat: existing } };
    expect(installTokenFormat(target)).toBe(false);
    expect((target.Pinkie as Record<string, unknown>).tokenFormat).toBe(existing);
  });
});
