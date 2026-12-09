// Ingress decision tests cover gate ordering: route, sender, command, event, activation.
import { describe, expect, it } from "vitest";
import { decideChannelIngress } from "./decision.js";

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
  hasMatchableEntries: true,
  matchedEntryIds: ["e"],
  match: { matched: true, matchedEntryIds: ["e"] },
});
const unmatched = list({ hasConfiguredEntries: true, hasMatchableEntries: true });

function state(over: Record<string, unknown> = {}): any {
  const { allowlists, event, ...rest } = over as any;
  return {
    channelId: "demo",
    accountId: "acct",
    conversationKind: "direct",
    routeFacts: [],
    event: {
      kind: "message",
      authMode: "inbound",
      mayPair: false,
      hasOriginSubject: false,
      originSubjectMatched: false,
      ...event,
    },
    allowlists: {
      dm: list(),
      group: list(),
      pairingStore: list(),
      commandOwner: list(),
      commandGroup: list(),
      ...allowlists,
    },
    ...rest,
  };
}

function policy(over: Record<string, unknown> = {}): any {
  return {
    dmPolicy: "allowlist",
    groupPolicy: "allowlist",
    mutableIdentifierMatching: "enabled",
    ...over,
  };
}

describe("decideChannelIngress", () => {
  it("dispatches an allowlisted direct sender", () => {
    const d = decideChannelIngress(state({ allowlists: { dm: matched } }), policy());
    expect(d).toMatchObject({
      admission: "dispatch",
      decision: "allow",
      decisiveGateId: "activation",
      reasonCode: "activation_allowed",
    });
    expect(d.graph.gates.map((g) => g.id)).toEqual(["sender:dm", "command", "event", "activation"]);
  });

  it("drops a direct sender that is not allowlisted", () => {
    const d = decideChannelIngress(state({ allowlists: { dm: unmatched } }), policy());
    expect(d.admission).toBe("drop");
    expect(d.decision).toBe("block");
    expect(d.decisiveGateId).toBe("sender:dm");
  });

  it("requires pairing for unknown senders under the pairing policy", () => {
    const d = decideChannelIngress(
      state({ event: { mayPair: true } }),
      policy({ dmPolicy: "pairing" }),
    );
    expect(d.admission).toBe("pairing-required");
    expect(d.decision).toBe("pairing");
    expect(d.reasonCode).toBe("dm_policy_pairing_required");
  });

  it("blocks on a block-dispatch route before any sender gate", () => {
    const d = decideChannelIngress(
      state({
        routeFacts: [
          {
            id: "r1",
            kind: "route",
            gate: "matched",
            effect: "block-dispatch",
            precedence: 0,
            senderPolicy: "ignore",
          },
        ],
        allowlists: { dm: matched },
      }),
      policy(),
    );
    expect(d).toMatchObject({
      admission: "drop",
      decisiveGateId: "r1",
      reasonCode: "route_blocked",
    });
    expect(d.graph.gates).toHaveLength(1);
  });

  it("keeps allow routes in the graph and continues", () => {
    const d = decideChannelIngress(
      state({
        routeFacts: [
          {
            id: "r1",
            kind: "route",
            gate: "matched",
            effect: "allow",
            precedence: 0,
            senderPolicy: "ignore",
          },
        ],
        allowlists: { dm: matched },
      }),
      policy(),
    );
    expect(d.admission).toBe("dispatch");
    expect(d.graph.gates[0]).toMatchObject({ id: "r1", allowed: true, reasonCode: "allowed" });
  });

  it("blocks a matched deny-when-empty route without sender entries", () => {
    const d = decideChannelIngress(
      state({
        routeFacts: [
          {
            id: "r1",
            kind: "route",
            gate: "matched",
            effect: "allow",
            precedence: 0,
            senderPolicy: "deny-when-empty",
          },
        ],
        allowlists: { dm: matched },
      }),
      policy(),
    );
    expect(d).toMatchObject({
      admission: "drop",
      decisiveGateId: "r1:sender",
      reasonCode: "route_sender_empty",
    });
  });

  it("drops unauthorized control commands", () => {
    const d = decideChannelIngress(
      state({ allowlists: { dm: matched, commandOwner: unmatched } }),
      policy({ command: { allowTextCommands: true, hasControlCommand: true } }),
    );
    expect(d).toMatchObject({
      admission: "drop",
      decisiveGateId: "command",
      reasonCode: "control_command_unauthorized",
    });
  });

  it("allows authorized control commands", () => {
    const d = decideChannelIngress(
      state({ allowlists: { dm: matched, commandOwner: matched } }),
      policy({ command: { allowTextCommands: true, hasControlCommand: true } }),
    );
    expect(d.admission).toBe("dispatch");
    const gate = d.graph.gates.find((g) => g.id === "command");
    expect(gate).toMatchObject({ allowed: true, reasonCode: "command_authorized" });
    expect(gate?.match?.matchedEntryIds).toEqual(["e"]);
  });

  it("drops command-auth events when the command gate denies", () => {
    const d = decideChannelIngress(
      state({
        event: { kind: "button", authMode: "command" },
        allowlists: { dm: matched, commandOwner: unmatched },
      }),
      policy({ command: { allowTextCommands: false, hasControlCommand: true } }),
    );
    expect(d).toMatchObject({
      admission: "drop",
      decisiveGateId: "event",
      reasonCode: "event_unauthorized",
    });
  });

  it("origin-subject events need a subject and a match", () => {
    const run = (event: Record<string, unknown>) =>
      decideChannelIngress(
        state({
          event: { kind: "button", authMode: "origin-subject", ...event },
          allowlists: { dm: matched },
        }),
        policy(),
      );
    expect(run({ hasOriginSubject: false }).reasonCode).toBe("origin_subject_missing");
    expect(run({ hasOriginSubject: true, originSubjectMatched: false }).reasonCode).toBe(
      "origin_subject_not_matched",
    );
    expect(run({ hasOriginSubject: true, originSubjectMatched: true }).admission).toBe("dispatch");
  });

  it("skips group messages that do not mention the bot when mention is required", () => {
    const d = decideChannelIngress(
      state({
        conversationKind: "group",
        allowlists: { group: matched },
        mentionFacts: { canDetectMention: true, wasMentioned: false },
      }),
      policy({
        groupPolicy: "open",
        activation: { requireMention: true, allowTextCommands: false },
      }),
    );
    expect(d).toMatchObject({ admission: "skip", decision: "allow", decisiveGateId: "activation" });
  });

  it("dispatches mentioned group messages", () => {
    const d = decideChannelIngress(
      state({
        conversationKind: "group",
        allowlists: { group: matched },
        mentionFacts: { canDetectMention: true, wasMentioned: true },
      }),
      policy({
        groupPolicy: "open",
        activation: { requireMention: true, allowTextCommands: false },
      }),
    );
    expect(d.admission).toBe("dispatch");
  });

  it("evaluates activation before sender when ordered that way", () => {
    const d = decideChannelIngress(
      state({
        conversationKind: "group",
        allowlists: { group: unmatched },
        mentionFacts: { canDetectMention: true, wasMentioned: false },
      }),
      policy({
        activation: { requireMention: true, allowTextCommands: false, order: "before-sender" },
      }),
    );
    expect(d).toMatchObject({ admission: "skip", decisiveGateId: "activation" });
    expect(d.graph.gates.map((g) => g.id)).toEqual(["activation"]);
  });

  it("allows without mention facts when activation is configured", () => {
    const d = decideChannelIngress(
      state({ allowlists: { dm: matched } }),
      policy({ activation: { requireMention: true, allowTextCommands: false } }),
    );
    expect(d.admission).toBe("dispatch");
    expect(d.graph.gates.at(-1)?.activation).toMatchObject({
      hasMentionFacts: false,
      requireMention: true,
    });
  });
});
