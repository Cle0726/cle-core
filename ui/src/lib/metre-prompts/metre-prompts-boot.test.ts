import { describe, expect, it } from "vitest";
import { installMetrePrompts } from "./metre-prompts-boot.ts";
import { METRE_PROMPTS_DATA } from "./metre-prompts.ts";

describe("legacy Metre home prompt bridge", () => {
  it("publishes the exact complete prompt data before the legacy home reads it", () => {
    const target: Record<string, unknown> = {};
    const bridge = installMetrePrompts(target)!;
    expect(Object.keys(target)).toEqual(["LaolaoMetrePrompts"]);
    expect(target.LaolaoMetrePrompts).toBe(bridge);
    expect(bridge).toEqual(METRE_PROMPTS_DATA);
    expect(bridge.categories).not.toBe(METRE_PROMPTS_DATA.categories);
    expect(bridge.categories[0]?.user).not.toBe(METRE_PROMPTS_DATA.categories[0]?.user);
    expect(installMetrePrompts(target)).toBeNull();
  });

  it("does not overwrite the legacy data in either load order", () => {
    const legacy = { note: "fixture", categories: [] };
    const first: Record<string, unknown> = { LaolaoMetrePrompts: legacy };
    expect(installMetrePrompts(first)).toBeNull();
    expect(first.LaolaoMetrePrompts).toBe(legacy);
    const second: Record<string, unknown> = {};
    installMetrePrompts(second);
    second.LaolaoMetrePrompts = legacy;
    expect(second.LaolaoMetrePrompts).toBe(legacy);
    expect(installMetrePrompts(second)).toBeNull();
  });
});
