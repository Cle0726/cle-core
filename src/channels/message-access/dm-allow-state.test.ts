// DM allow state tests cover config/store merging for audit prompts.
import { describe, expect, it, vi } from "vitest";
import { resolveDmAllowAuditState } from "./dm-allow-state.js";

describe("resolveDmAllowAuditState", () => {
  it("counts unique config and store entries", async () => {
    const readStore = vi.fn(async () => ["b", "c"]);
    const state = await resolveDmAllowAuditState({
      provider: "telegram",
      accountId: "a",
      allowFrom: ["a", "b"],
      dmPolicy: "pairing",
      readStore,
    });
    expect(state.allowCount).toBe(3);
    expect(state.hasWildcard).toBe(false);
    expect(state.isMultiUserDm).toBe(true);
  });

  it("treats a wildcard as multi-user and excludes it from the count", async () => {
    const state = await resolveDmAllowAuditState({
      provider: "telegram",
      accountId: "a",
      allowFrom: ["*"],
      dmPolicy: "allowlist",
    });
    expect(state.hasWildcard).toBe(true);
    expect(state.allowCount).toBe(0);
    expect(state.isMultiUserDm).toBe(true);
  });

  it("applies normalizeEntry before dedupe", async () => {
    const state = await resolveDmAllowAuditState({
      provider: "telegram",
      accountId: "a",
      allowFrom: ["A"],
      dmPolicy: "pairing",
      normalizeEntry: (v) => v.toLowerCase(),
      readStore: async () => ["a"],
    });
    expect(state.allowCount).toBe(1);
    expect(state.isMultiUserDm).toBe(false);
  });

  it("handles missing allowFrom", async () => {
    const state = await resolveDmAllowAuditState({
      provider: "telegram",
      accountId: "a",
      allowFrom: null,
      dmPolicy: "open",
    });
    expect(state.configAllowFrom).toEqual([]);
    expect(state.allowCount).toBe(0);
  });
});
