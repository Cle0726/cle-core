// Effective allow-from tests cover merging of DM, group, and store lists.
import { describe, expect, it } from "vitest";
import { resolveChannelIngressEffectiveAllowFromLists } from "./effective-allow-from.js";

describe("resolveChannelIngressEffectiveAllowFromLists", () => {
  it("merges config and store entries for DM allow-from", () => {
    const result = resolveChannelIngressEffectiveAllowFromLists({
      allowFrom: [" a ", 1],
      storeAllowFrom: ["b"],
    });
    expect(result.effectiveAllowFrom).toEqual(["a", "1", "b"]);
  });

  it("excludes store entries when dmPolicy is allowlist", () => {
    const result = resolveChannelIngressEffectiveAllowFromLists({
      allowFrom: ["a"],
      storeAllowFrom: ["b"],
      dmPolicy: "allowlist",
    });
    expect(result.effectiveAllowFrom).toEqual(["a"]);
  });

  it("uses groupAllowFrom when provided", () => {
    const result = resolveChannelIngressEffectiveAllowFromLists({
      allowFrom: ["a"],
      groupAllowFrom: ["g"],
    });
    expect(result.effectiveGroupAllowFrom).toEqual(["g"]);
  });

  it("falls back to allowFrom for groups only when requested", () => {
    const on = resolveChannelIngressEffectiveAllowFromLists({
      allowFrom: ["a"],
      groupAllowFromFallbackToAllowFrom: true,
    });
    expect(on.effectiveGroupAllowFrom).toEqual(["a"]);
  });

  it("ignores non-array inputs", () => {
    const result = resolveChannelIngressEffectiveAllowFromLists({
      allowFrom: null,
      groupAllowFrom: null,
      storeAllowFrom: null,
    });
    expect(result.effectiveAllowFrom).toEqual([]);
    expect(result.effectiveGroupAllowFrom).toEqual([]);
  });
});
