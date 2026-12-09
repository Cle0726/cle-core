import { describe, expect, it } from "vitest";
import { isToolAllowedByPolicies, isToolAllowedByPolicyName } from "./tool-policy-match.js";

describe("isToolAllowedByPolicyName", () => {
  it("allows everything when no policy is given", () => {
    expect(isToolAllowedByPolicyName("exec")).toBe(true);
  });

  it("allows everything when allow list is empty", () => {
    expect(isToolAllowedByPolicyName("exec", { allow: [], deny: [] })).toBe(true);
  });

  it("deny wins over allow", () => {
    expect(isToolAllowedByPolicyName("exec", { allow: ["exec"], deny: ["exec"] })).toBe(false);
  });

  it("blocks tools not in a non-empty allow list", () => {
    const policy = { allow: ["read"], deny: [] };
    expect(isToolAllowedByPolicyName("read", policy)).toBe(true);
    expect(isToolAllowedByPolicyName("exec", policy)).toBe(false);
  });

  it("matches names case-insensitively and supports globs", () => {
    const policy = { allow: ["mem*"], deny: [] };
    expect(isToolAllowedByPolicyName("MEMORY_SEARCH", policy)).toBe(true);
    expect(isToolAllowedByPolicyName("exec", policy)).toBe(false);
  });

  it("lets a write allow entry cover apply_patch", () => {
    expect(isToolAllowedByPolicyName("apply_patch", { allow: ["write"], deny: [] })).toBe(true);
    expect(isToolAllowedByPolicyName("apply_patch", { allow: ["read"], deny: [] })).toBe(false);
  });

  it("does not let write allow override an apply_patch deny", () => {
    expect(
      isToolAllowedByPolicyName("apply_patch", { allow: ["write"], deny: ["apply_patch"] }),
    ).toBe(false);
  });
});

describe("isToolAllowedByPolicies", () => {
  it("requires every defined policy to allow the tool", () => {
    const a = { allow: ["read", "exec"], deny: [] };
    const b = { allow: ["read"], deny: [] };
    expect(isToolAllowedByPolicies("read", [a, b])).toBe(true);
    expect(isToolAllowedByPolicies("exec", [a, b])).toBe(false);
  });

  it("ignores undefined policies and passes for an empty list", () => {
    expect(isToolAllowedByPolicies("exec", [undefined])).toBe(true);
    expect(isToolAllowedByPolicies("exec", [])).toBe(true);
  });
});
