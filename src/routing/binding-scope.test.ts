// Binding scope tests cover route binding id/role normalization and scope matching.
import { describe, expect, it } from "vitest";
import type { AgentRouteBinding } from "../config/types.agents.js";
import {
  normalizeRouteBindingChannelId,
  normalizeRouteBindingId,
  normalizeRouteBindingRoles,
  resolveNormalizedRouteBindingMatch,
  routeBindingScopeMatches,
} from "./binding-scope.js";

describe("normalizeRouteBindingId", () => {
  it("trims strings and stringifies numbers and bigints", () => {
    expect(normalizeRouteBindingId("  g1 ")).toBe("g1");
    expect(normalizeRouteBindingId(42)).toBe("42");
    expect(normalizeRouteBindingId(10n)).toBe("10");
  });

  it("returns empty string for other values", () => {
    expect(normalizeRouteBindingId(undefined)).toBe("");
    expect(normalizeRouteBindingId(null)).toBe("");
    expect(normalizeRouteBindingId({})).toBe("");
  });
});

describe("normalizeRouteBindingRoles", () => {
  it("returns null for empty or missing roles", () => {
    expect(normalizeRouteBindingRoles(undefined)).toBeNull();
    expect(normalizeRouteBindingRoles(null)).toBeNull();
    expect(normalizeRouteBindingRoles([])).toBeNull();
  });

  it("returns the same non-empty list", () => {
    const roles = ["a", "b"];
    expect(normalizeRouteBindingRoles(roles)).toBe(roles);
  });
});

describe("normalizeRouteBindingChannelId", () => {
  it("returns null for empty input", () => {
    expect(normalizeRouteBindingChannelId(undefined)).toBeNull();
    expect(normalizeRouteBindingChannelId(null)).toBeNull();
    expect(normalizeRouteBindingChannelId("   ")).toBeNull();
  });

  it("falls back to lowercase for unknown channels", () => {
    expect(normalizeRouteBindingChannelId("  My-Custom-Chan ")).toBe("my-custom-chan");
  });
});

describe("resolveNormalizedRouteBindingMatch", () => {
  const make = (match: Record<string, unknown>, agentId = "Main") =>
    ({ agentId, match }) as unknown as AgentRouteBinding;

  it("resolves concrete account matches", () => {
    const resolved = resolveNormalizedRouteBindingMatch(
      make({ channel: "custom-chan", accountId: " Work " }),
    );
    expect(resolved).toEqual({ agentId: "main", accountId: "work", channelId: "custom-chan" });
  });

  it("ignores wildcard, blank, and missing account ids", () => {
    expect(resolveNormalizedRouteBindingMatch(make({ channel: "x", accountId: "*" }))).toBeNull();
    expect(resolveNormalizedRouteBindingMatch(make({ channel: "x", accountId: "  " }))).toBeNull();
    expect(resolveNormalizedRouteBindingMatch(make({ channel: "x" }))).toBeNull();
  });

  it("ignores missing channel and malformed bindings", () => {
    expect(resolveNormalizedRouteBindingMatch(make({ accountId: "a" }))).toBeNull();
    expect(resolveNormalizedRouteBindingMatch(null as unknown as AgentRouteBinding)).toBeNull();
    expect(
      resolveNormalizedRouteBindingMatch({ agentId: "a" } as unknown as AgentRouteBinding),
    ).toBeNull();
  });
});

describe("routeBindingScopeMatches", () => {
  it("matches when no constraints are set", () => {
    expect(routeBindingScopeMatches({}, {})).toBe(true);
  });

  it("requires guild and team ids to equal the scope", () => {
    expect(routeBindingScopeMatches({ guildId: "g1" }, { guildId: "g1" })).toBe(true);
    expect(routeBindingScopeMatches({ guildId: "g1" }, { guildId: "g2" })).toBe(false);
    expect(routeBindingScopeMatches({ teamId: "t1" }, { teamId: " t1 " })).toBe(true);
    expect(routeBindingScopeMatches({ teamId: "t1" }, {})).toBe(false);
  });

  it("lets groupSpace satisfy guild and team constraints", () => {
    expect(routeBindingScopeMatches({ guildId: "s1" }, { groupSpace: "s1" })).toBe(true);
    expect(routeBindingScopeMatches({ teamId: "s1" }, { groupSpace: "s1" })).toBe(true);
  });

  it("requires any listed role when roles are constrained", () => {
    const constraint = { roles: ["admin", "mod"] };
    expect(routeBindingScopeMatches(constraint, { memberRoleIds: new Set(["mod"]) })).toBe(true);
    expect(routeBindingScopeMatches(constraint, { memberRoleIds: ["mod"] })).toBe(true);
    expect(routeBindingScopeMatches(constraint, { memberRoleIds: ["user"] })).toBe(false);
    expect(routeBindingScopeMatches(constraint, { memberRoleIds: null })).toBe(false);
    expect(routeBindingScopeMatches(constraint, {})).toBe(false);
  });

  it("ignores empty roles constraint", () => {
    expect(routeBindingScopeMatches({ roles: [] }, {})).toBe(true);
  });
});
