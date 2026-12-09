// Ingress state tests cover allowlist resolution, access groups, route facts, and origin subjects.
import { describe, expect, it } from "vitest";
import { ACCESS_GROUP_ALLOW_FROM_PREFIX } from "../allow-from.js";
import {
  createIdentityAdapter,
  createIdentitySubject,
  defineStableChannelIngressIdentity,
} from "./runtime-identity.js";
import { resolveChannelIngressState } from "./state.js";

const ref = (name: string) => `${ACCESS_GROUP_ALLOW_FROM_PREFIX}${name}`;
const identity = defineStableChannelIngressIdentity({
  normalize: (v: string) => v.toLowerCase(),
  entryIdPrefix: "e",
} as never);
const adapter = createIdentityAdapter(identity);
const subjectFor = (id: string) => createIdentitySubject(identity, { stableId: id } as never);

function makeInput(over: Record<string, any> = {}): any {
  const { allowlists, event, conversation, ...rest } = over;
  return {
    channelId: "demo",
    accountId: "acct",
    adapter,
    subject: subjectFor("alice"),
    conversation: { kind: "direct", id: "c1", ...conversation },
    event: { kind: "message", authMode: "inbound", mayPair: false, ...event },
    allowlists: { ...allowlists },
    ...rest,
  };
}

describe("resolveChannelIngressState allowlists", () => {
  it("returns empty unconfigured allowlists when nothing is provided", async () => {
    const state = await resolveChannelIngressState(makeInput());
    expect(state).toMatchObject({
      channelId: "demo",
      accountId: "acct",
      conversationKind: "direct",
      routeFacts: [],
    });
    expect(state.allowlists.dm).toMatchObject({
      rawEntryCount: 0,
      hasConfiguredEntries: false,
      hasMatchableEntries: false,
      hasWildcard: false,
      match: { matched: false, matchedEntryIds: [] },
    });
  });

  it("matches the subject against direct entries and redacts entry values", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ allowlists: { dm: ["ALICE", "bob"] } }),
    );
    const dm = state.allowlists.dm;
    expect(dm.rawEntryCount).toBe(2);
    expect(dm.hasConfiguredEntries).toBe(true);
    expect(dm.hasMatchableEntries).toBe(true);
    expect(dm.match.matched).toBe(true);
    expect(dm.matchedEntryIds).toEqual(["e-1"]);
    expect(dm.normalizedEntries).toHaveLength(2);
    expect(JSON.stringify(dm.normalizedEntries)).not.toContain("alice");
  });

  it("does not match other subjects and reports wildcards", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ subject: subjectFor("carol"), allowlists: { dm: ["alice"], group: ["*"] } }),
    );
    expect(state.allowlists.dm.match.matched).toBe(false);
    expect(state.allowlists.group.hasWildcard).toBe(true);
    expect(state.allowlists.group.match.matched).toBe(true);
  });

  it("resolves each allowlist independently", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        allowlists: {
          dm: ["alice"],
          pairingStore: ["zed"],
          group: ["alice"],
          commandOwner: ["alice"],
          commandGroup: [],
        },
      }),
    );
    expect(state.allowlists.dm.match.matched).toBe(true);
    expect(state.allowlists.pairingStore.match.matched).toBe(false);
    expect(state.allowlists.group.match.matched).toBe(true);
    expect(state.allowlists.commandOwner.match.matched).toBe(true);
    expect(state.allowlists.commandGroup.hasConfiguredEntries).toBe(false);
  });
});

describe("resolveChannelIngressState access groups", () => {
  const senders = (members: Record<string, string[]>) => ({ type: "message.senders", members });

  it("expands message.senders groups for the current channel and wildcard members", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        allowlists: { dm: [ref("admins")] },
        accessGroups: { admins: senders({ "*": ["zed"], demo: ["alice"], other: ["bob"] }) },
      }),
    );
    const dm = state.allowlists.dm;
    expect(dm.accessGroups).toMatchObject({ referenced: ["admins"], matched: ["admins"] });
    expect(dm.match.matched).toBe(true);
    expect(dm.normalizedEntries).toHaveLength(2);
  });

  it("does not match when the subject is not a group member", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        allowlists: { dm: [ref("admins")] },
        accessGroups: { admins: senders({ demo: ["bob"] }) },
      }),
    );
    expect(state.allowlists.dm.accessGroups.matched).toEqual([]);
    expect(state.allowlists.dm.match.matched).toBe(false);
  });

  it("reports missing and unsupported groups", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        allowlists: { dm: [ref("ghost"), ref("dyn")] },
        accessGroups: { dyn: { type: "discord.channelAudience" } },
      }),
    );
    expect(state.allowlists.dm.accessGroups).toMatchObject({
      referenced: ["ghost", "dyn"],
      missing: ["ghost"],
      unsupported: ["dyn"],
    });
  });

  it("honors precomputed membership facts", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        allowlists: { dm: [ref("a"), ref("b"), ref("c"), ref("d")] },
        accessGroupMembership: [
          {
            kind: "matched",
            groupName: "a",
            source: "dynamic",
            matchedEntryIds: ["access-group:a"],
          },
          { kind: "not-matched", groupName: "b", source: "dynamic" },
          { kind: "failed", groupName: "c", source: "dynamic", reasonCode: "access_group_failed" },
          { kind: "missing", groupName: "d", source: "static", reasonCode: "access_group_missing" },
        ],
      }),
    );
    const dm = state.allowlists.dm;
    expect(dm.accessGroups.matched).toEqual(["a"]);
    expect(dm.accessGroups.failed).toEqual(["c"]);
    expect(dm.accessGroups.missing).toEqual(["d"]);
    expect(dm.matchedEntryIds).toEqual(["access-group:a"]);
    expect(dm.match.matched).toBe(true);
  });
});

describe("resolveChannelIngressState route facts", () => {
  const route = (over: Record<string, unknown>) => ({
    id: "r",
    kind: "route",
    gate: "matched",
    effect: "allow",
    precedence: 0,
    senderPolicy: "ignore",
    ...over,
  });

  it("sorts by precedence then id", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        routeFacts: [route({ id: "b", precedence: 1 }), route({ id: "z" }), route({ id: "a" })],
      }),
    );
    expect(state.routeFacts.map((r) => r.id)).toEqual(["a", "z", "b"]);
    expect(state.routeFacts[0].senderAllowlist).toBeUndefined();
  });

  it("resolves explicit and effective sender allowlists", async () => {
    const state = await resolveChannelIngressState(
      makeInput({
        allowlists: { dm: ["alice"], group: ["bob"] },
        routeFacts: [
          route({ id: "explicit", senderAllowFrom: ["alice"] }),
          route({ id: "dm", senderAllowFromSource: "effective-dm" }),
          route({ id: "group", senderAllowFromSource: "effective-group" }),
        ],
      }),
    );
    const byId = Object.fromEntries(state.routeFacts.map((r) => [r.id, r]));
    expect(byId.explicit.senderAllowlist?.match.matched).toBe(true);
    expect(byId.dm.senderAllowlist?.match.matched).toBe(true);
    expect(byId.group.senderAllowlist?.match.matched).toBe(false);
  });
});

describe("resolveChannelIngressState events", () => {
  it("reports no origin subject by default", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ event: { authMode: "origin-subject" } }),
    );
    expect(state.event).toEqual({
      kind: "message",
      authMode: "origin-subject",
      mayPair: false,
      hasOriginSubject: false,
      originSubjectMatched: false,
    });
  });

  it("matches an origin subject with the same identifier", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ event: { originSubject: subjectFor("alice") } }),
    );
    expect(state.event).toMatchObject({ hasOriginSubject: true, originSubjectMatched: true });
  });

  it("matches an origin subject after adapter normalization", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ event: { originSubject: subjectFor("ALICE") } }),
    );
    expect(state.event.originSubjectMatched).toBe(true);
  });

  it("does not match a different origin subject", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ event: { originSubject: subjectFor("mallory") } }),
    );
    expect(state.event).toMatchObject({ hasOriginSubject: true, originSubjectMatched: false });
  });

  it("never treats a wildcard origin subject as a match", async () => {
    const state = await resolveChannelIngressState(
      makeInput({ event: { originSubject: subjectFor("*") } }),
    );
    expect(state.event.originSubjectMatched).toBe(false);
  });

  it("passes mention facts and conversation kind through", async () => {
    const mentionFacts = { canDetectMention: true, wasMentioned: true };
    const state = await resolveChannelIngressState(
      makeInput({ conversation: { kind: "group" }, mentionFacts }),
    );
    expect(state.conversationKind).toBe("group");
    expect(state.mentionFacts).toBe(mentionFacts);
  });
});
