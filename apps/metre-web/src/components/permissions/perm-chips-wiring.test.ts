import { describe, expect, it } from "vitest";
import { resolvePermChipsWiring } from "./perm-chips-wiring.js";

const SAFETY = { maxRuntimeMode: "approval-required" } as const;

describe("resolvePermChipsWiring", () => {
  it("built-in engine: three tiers, no runtime policy", () => {
    expect(resolvePermChipsWiring({ selectedEngineId: "built-in", shellDisabled: false, safetyRuntimePolicy: SAFETY })).toEqual({
      disabled: false,
      runtimePolicy: null,
    });
  });
  it("null/undefined engine id is treated as built-in", () => {
    expect(resolvePermChipsWiring({ selectedEngineId: null, shellDisabled: false, safetyRuntimePolicy: SAFETY }).runtimePolicy).toBeNull();
    expect(resolvePermChipsWiring({ selectedEngineId: undefined, shellDisabled: false, safetyRuntimePolicy: SAFETY }).runtimePolicy).toBeNull();
  });
  it("external engine stays enabled and carries the safety policy", () => {
    expect(resolvePermChipsWiring({ selectedEngineId: "claude", shellDisabled: false, safetyRuntimePolicy: SAFETY })).toEqual({
      disabled: false,
      runtimePolicy: SAFETY,
    });
  });
  it("antigravity is capped to full-access regardless of the safety policy", () => {
    expect(resolvePermChipsWiring({ selectedEngineId: "antigravity", shellDisabled: false, safetyRuntimePolicy: SAFETY }).runtimePolicy).toEqual({
      maxRuntimeMode: "full-access",
    });
  });
  it("shell disabled propagates for both kinds", () => {
    expect(resolvePermChipsWiring({ selectedEngineId: "built-in", shellDisabled: true, safetyRuntimePolicy: SAFETY }).disabled).toBe(true);
    expect(resolvePermChipsWiring({ selectedEngineId: "codex", shellDisabled: true, safetyRuntimePolicy: SAFETY }).disabled).toBe(true);
  });
  it("external engine without a safety policy stays disabled (null would mean built-in tiers)", () => {
    for (const safetyRuntimePolicy of [undefined, null]) {
      expect(resolvePermChipsWiring({ selectedEngineId: "codex", shellDisabled: false, safetyRuntimePolicy })).toEqual({
        disabled: true,
        runtimePolicy: null,
      });
    }
  });
});
