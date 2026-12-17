// Pure-function tests for the sidebar's reasoning-tier / effort-choice
// decisions (K6-26, laolao-sidebar.js: reasoningTier/effortChoice/effortLevel).
// Written red-first. localStorage access itself stays the caller's job --
// these functions take the raw stored string and decide, so there is no
// window/localStorage global in this module.

import { describe, expect, it } from "vitest";
import {
  isReasoningEligibleSessionKey,
  parseEffortChoice,
  parseReasoningTier,
  resolveEffortLevel,
} from "./sidebar-effort.ts";

describe("isReasoningEligibleSessionKey", () => {
  it("accepts every agent mode that supports reasoning tiers", () => {
    for (const mode of ["main", "project", "thinking", "learning", "unrestricted", "metre"]) {
      expect(isReasoningEligibleSessionKey(`agent:${mode}:dashboard:abc`)).toBe(true);
    }
  });

  it("rejects an unrecognized mode or a malformed key", () => {
    expect(isReasoningEligibleSessionKey("agent:chat:dashboard:abc")).toBe(false);
    expect(isReasoningEligibleSessionKey("")).toBe(false);
    expect(isReasoningEligibleSessionKey(undefined)).toBe(false);
  });
});

describe("parseReasoningTier", () => {
  it("accepts only max or ultra", () => {
    expect(parseReasoningTier("max")).toBe("max");
    expect(parseReasoningTier("ultra")).toBe("ultra");
  });

  it("rejects any other value, missing key, or corrupt storage", () => {
    expect(parseReasoningTier("adaptive")).toBe("");
    expect(parseReasoningTier(null)).toBe("");
    expect(parseReasoningTier("")).toBe("");
  });
});

describe("parseEffortChoice", () => {
  it("parses a valid JSON choice payload", () => {
    expect(parseEffortChoice('{"tier":"adaptive","backend":"adaptive"}')).toEqual({
      tier: "adaptive",
      backend: "adaptive",
    });
  });

  it("returns null for missing, corrupt, or non-object storage", () => {
    expect(parseEffortChoice(null)).toBeNull();
    expect(parseEffortChoice("not json")).toBeNull();
    expect(parseEffortChoice("null")).toBeNull();
    expect(parseEffortChoice("42")).toBeNull();
  });
});

describe("resolveEffortLevel", () => {
  it("is empty for a session key outside the eligible modes, regardless of storage", () => {
    expect(resolveEffortLevel("agent:chat:dashboard:abc", "max", '{"tier":"fast"}')).toBe("");
  });

  it("prefers an active reasoning-tier override (max/ultra) over the effort choice", () => {
    expect(resolveEffortLevel("agent:main:dashboard:abc", "ultra", '{"tier":"fast"}')).toBe(
      "ultra",
    );
  });

  it("falls back to the effort choice tier when there is no reasoning-tier override", () => {
    expect(
      resolveEffortLevel(
        "agent:main:dashboard:abc",
        null,
        '{"tier":"adaptive","backend":"adaptive"}',
      ),
    ).toBe("adaptive");
  });

  it("is empty when there is no choice stored at all", () => {
    expect(resolveEffortLevel("agent:main:dashboard:abc", null, null)).toBe("");
  });

  it("is empty when the backend already matches the chosen tier (nothing to flag)", () => {
    expect(
      resolveEffortLevel("agent:main:dashboard:abc", null, '{"tier":"high","backend":"high"}'),
    ).toBe("");
  });

  it("surfaces the chosen tier when the backend had to compensate up or down", () => {
    expect(
      resolveEffortLevel("agent:main:dashboard:abc", null, '{"tier":"xhigh","backend":"high"}'),
    ).toBe("xhigh");
  });
});
