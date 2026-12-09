// Sender gate tests cover DM/group policy decisions and event auth mode relaxation.
import { describe, expect, it } from "vitest";
import {
  applyEventAuthModeToSenderGate,
  senderGateForDirect,
  senderGateForGroup,
} from "./sender-gates.js";

function list(over: Record<string, unknown> = {}): any {
  return {
    rawEntryCount: 0,
    normalizedEntries: [],
    invalidEntries: [],
    disabledEntries: [],
    matchedEntryIds: [],
    hasConfiguredEntries: false,
    hasMatchableEntries: false,
    hasWildcard: false,
    accessGroups: { referenced: [], matched: [], missing: [], unsupported: [], failed: [] },
    match: { matched: false, matchedEntryIds: [] },
    ...over,
  };
}

const matched = list({
  hasConfiguredEntries: true,
  matchedEntryIds: ["e"],
  match: { matched: true, matchedEntryIds: ["e"] },
});

function state(allowlists: Record<string, unknown> = {}, event: Record<string, unknown> = {}): any {
  return {
    allowlists: { dm: list(), group: list(), pairingStore: list(), ...allowlists },
    routeFacts: [],
    event: { authMode: "inbound", mayPair: false, ...event },
  };
}

const direct = (dmPolicy: string, s = state()) =>
  senderGateForDirect({
    state: s,
    policy: { dmPolicy, mutableIdentifierMatching: "enabled" } as never,
  });
const group = (groupPolicy: string, s = state()) =>
  senderGateForGroup({
    state: s,
    policy: { groupPolicy, mutableIdentifierMatching: "enabled" } as never,
  });

describe("senderGateForDirect", () => {
  it("blocks when dmPolicy is disabled", () => {
    expect(direct("disabled", state({ dm: matched }))).toMatchObject({
      allowed: false,
      effect: "block-dispatch",
      reasonCode: "dm_policy_disabled",
      id: "sender:dm",
    });
  });

  it("open policy allows wildcard, allows explicit matches, else blocks", () => {
    expect(direct("open", state({ dm: list({ hasWildcard: true }) })).reasonCode).toBe(
      "dm_policy_open",
    );
    expect(direct("open", state({ dm: matched })).reasonCode).toBe("dm_policy_allowlisted");
    expect(direct("open").reasonCode).toBe("dm_policy_not_allowlisted");
  });

  it("allowlist policy allows matches and blocks otherwise", () => {
    expect(direct("allowlist", state({ dm: matched })).allowed).toBe(true);
    expect(direct("allowlist").reasonCode).toBe("dm_policy_not_allowlisted");
  });

  it("surfaces access group failures for allowlist blocks", () => {
    const failing = list({
      accessGroups: { referenced: [], matched: [], missing: [], unsupported: [], failed: ["g"] },
    });
    expect(direct("allowlist", state({ dm: failing })).reasonCode).toBe("access_group_failed");
  });

  it("pairing policy accepts pairing-store matches", () => {
    const gate = direct("pairing", state({ pairingStore: matched }));
    expect(gate).toMatchObject({ allowed: true, reasonCode: "dm_policy_allowlisted" });
  });

  it("ignores the pairing store for non-pairing policies", () => {
    expect(direct("allowlist", state({ pairingStore: matched })).allowed).toBe(false);
  });

  it("pairing policy asks to pair when the event may pair, else rejects the event", () => {
    expect(direct("pairing", state({}, { mayPair: true })).reasonCode).toBe(
      "dm_policy_pairing_required",
    );
    expect(direct("pairing").reasonCode).toBe("event_pairing_not_allowed");
  });
});

describe("senderGateForGroup", () => {
  it("blocks when disabled and allows when open", () => {
    expect(group("disabled").reasonCode).toBe("group_policy_disabled");
    expect(group("open")).toMatchObject({
      allowed: true,
      reasonCode: "group_policy_open",
      id: "sender:group",
    });
  });

  it("blocks allowlist policy with no configured entries", () => {
    expect(group("allowlist").reasonCode).toBe("group_policy_empty_allowlist");
  });

  it("allows matched senders and blocks unmatched ones", () => {
    expect(group("allowlist", state({ group: matched })).reasonCode).toBe("group_policy_allowed");
    const unmatched = list({ hasConfiguredEntries: true });
    expect(group("allowlist", state({ group: unmatched })).reasonCode).toBe(
      "group_policy_not_allowlisted",
    );
  });
});

describe("applyEventAuthModeToSenderGate", () => {
  it("returns inbound or already-allowed gates unchanged", () => {
    const blocked = direct("disabled");
    expect(applyEventAuthModeToSenderGate({ state: state(), senderGate: blocked })).toBe(blocked);
    const allowed = direct("allowlist", state({ dm: matched }));
    const nonInbound = state({}, { authMode: "command" });
    expect(applyEventAuthModeToSenderGate({ state: nonInbound, senderGate: allowed })).toBe(
      allowed,
    );
  });

  it("relaxes a blocked sender gate for non-inbound events", () => {
    const blocked = direct("disabled");
    const relaxed = applyEventAuthModeToSenderGate({
      state: state({}, { authMode: "command" }),
      senderGate: blocked,
    });
    expect(relaxed).toMatchObject({
      effect: "ignore",
      allowed: true,
      reasonCode: "sender_not_required",
    });
    expect(relaxed.allowlist?.reasonCode).toBe("sender_not_required");
  });
});
