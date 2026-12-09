// Ingress allowlist tests cover failure reasons, redaction, mutable-id policy, and group sender resolution.
import { describe, expect, it } from "vitest";
import {
  allowlistFailureReason,
  applyMutableIdentifierPolicy,
  effectiveGroupSenderAllowlist,
  redactedAllowlistDiagnostics,
} from "./allowlist.js";

function groups(over: Record<string, string[]> = {}) {
  return { referenced: [], matched: [], missing: [], unsupported: [], failed: [], ...over };
}

function allowlist(over: Record<string, unknown> = {}): any {
  return {
    rawEntryCount: 0,
    normalizedEntries: [],
    invalidEntries: [],
    disabledEntries: [],
    matchedEntryIds: [],
    hasConfiguredEntries: false,
    hasMatchableEntries: false,
    hasWildcard: false,
    accessGroups: groups(),
    match: { matched: false, matchedEntryIds: [] },
    ...over,
  };
}

function entry(id: string, dangerous = false) {
  return { opaqueEntryId: id, dangerous };
}

describe("allowlistFailureReason", () => {
  it("returns null when no access group problems exist", () => {
    expect(allowlistFailureReason(allowlist())).toBeNull();
  });

  it("prioritizes failed, then unsupported, then missing", () => {
    const all = allowlist({
      accessGroups: groups({ failed: ["f"], unsupported: ["u"], missing: ["m"] }),
    });
    expect(allowlistFailureReason(all)).toBe("access_group_failed");
    const noFailed = allowlist({ accessGroups: groups({ unsupported: ["u"], missing: ["m"] }) });
    expect(allowlistFailureReason(noFailed)).toBe("access_group_unsupported");
    const onlyMissing = allowlist({ accessGroups: groups({ missing: ["m"] }) });
    expect(allowlistFailureReason(onlyMissing)).toBe("access_group_missing");
  });
});

describe("redactedAllowlistDiagnostics", () => {
  it("projects counts and ids without raw entries", () => {
    const list = allowlist({
      hasConfiguredEntries: true,
      invalidEntries: [{ opaqueEntryId: "i1" }],
      disabledEntries: [{ opaqueEntryId: "d1" }, { opaqueEntryId: "d2" }],
      matchedEntryIds: ["e1"],
      match: { matched: true, matchedEntryIds: ["e1"] },
    });
    expect(redactedAllowlistDiagnostics(list, "sender_allowed" as never)).toEqual({
      configured: true,
      matched: true,
      reasonCode: "sender_allowed",
      matchedEntryIds: ["e1"],
      invalidEntryCount: 1,
      disabledEntryCount: 2,
      accessGroups: list.accessGroups,
    });
  });
});

describe("applyMutableIdentifierPolicy", () => {
  const list = allowlist({
    normalizedEntries: [entry("safe"), entry("user", true)],
    matchedEntryIds: ["safe", "user"],
    hasMatchableEntries: true,
    match: { matched: true, matchedEntryIds: ["safe", "user"] },
  });

  it("returns the same object when mutable matching is enabled", () => {
    expect(
      applyMutableIdentifierPolicy(list, { mutableIdentifierMatching: "enabled" } as never),
    ).toBe(list);
  });

  it("returns the same object when no entry is dangerous", () => {
    const safe = allowlist({ normalizedEntries: [entry("a")] });
    expect(applyMutableIdentifierPolicy(safe, {} as never)).toBe(safe);
  });

  it("drops dangerous matches and records them as disabled", () => {
    const result = applyMutableIdentifierPolicy(list, {} as never);
    expect(result.matchedEntryIds).toEqual(["safe"]);
    expect(result.disabledEntries).toEqual([
      { opaqueEntryId: "user", reasonCode: "mutable_identifier_disabled" },
    ]);
    expect(result.match).toEqual({ matched: true, matchedEntryIds: ["safe"] });
  });

  it("clears matchability when only dangerous entries remain", () => {
    const only = allowlist({
      normalizedEntries: [entry("user", true)],
      matchedEntryIds: ["user"],
      hasMatchableEntries: true,
      match: { matched: true, matchedEntryIds: ["user"] },
    });
    const result = applyMutableIdentifierPolicy(only, {} as never);
    expect(result.hasMatchableEntries).toBe(false);
    expect(result.match.matched).toBe(false);
  });
});

describe("effectiveGroupSenderAllowlist", () => {
  const dm = allowlist({ hasConfiguredEntries: true, rawEntryCount: 1, matchedEntryIds: ["dm"] });
  const group = allowlist({ hasConfiguredEntries: true, rawEntryCount: 2, matchedEntryIds: ["g"] });
  const emptyGroup = allowlist();
  const policy = { mutableIdentifierMatching: "enabled" } as never;

  it("uses the group allowlist by default", () => {
    const state = { allowlists: { dm, group }, routeFacts: [] } as never;
    expect(effectiveGroupSenderAllowlist({ state, policy })).toBe(group);
  });

  it("falls back to the DM allowlist only when group is unconfigured and fallback is on", () => {
    const state = { allowlists: { dm, group: emptyGroup }, routeFacts: [] } as never;
    const withFallback = {
      mutableIdentifierMatching: "enabled",
      groupAllowFromFallbackToAllowFrom: true,
    } as never;
    expect(effectiveGroupSenderAllowlist({ state, policy: withFallback })).toBe(dm);
    expect(effectiveGroupSenderAllowlist({ state, policy })).toBe(emptyGroup);
  });

  it("ignores unmatched routes and routes without a sender allowlist", () => {
    const state = {
      allowlists: { dm, group },
      routeFacts: [
        { gate: "blocked", senderAllowlist: allowlist(), senderPolicy: "replace" },
        { gate: "matched", senderPolicy: "replace" },
      ],
    } as never;
    expect(effectiveGroupSenderAllowlist({ state, policy })).toBe(group);
  });

  it("merges inherit routes and replaces for other policies", () => {
    const routeList = allowlist({
      rawEntryCount: 5,
      matchedEntryIds: ["r"],
      hasConfiguredEntries: true,
    });
    const inherit = {
      allowlists: { dm, group },
      routeFacts: [{ gate: "matched", senderPolicy: "inherit", senderAllowlist: routeList }],
    } as never;
    const merged = effectiveGroupSenderAllowlist({ state: inherit, policy });
    expect(merged.rawEntryCount).toBe(7);
    expect(merged.matchedEntryIds).toEqual(["g", "r"]);

    const replace = {
      allowlists: { dm, group },
      routeFacts: [{ gate: "matched", senderPolicy: "replace", senderAllowlist: routeList }],
    } as never;
    expect(effectiveGroupSenderAllowlist({ state: replace, policy })).toBe(routeList);
  });
});
