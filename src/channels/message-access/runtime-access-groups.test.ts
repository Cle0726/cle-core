// Runtime access-group tests cover reference discovery, entry normalization, and dynamic membership.
import { describe, expect, it, vi } from "vitest";
import { ACCESS_GROUP_ALLOW_FROM_PREFIX } from "../allow-from.js";
import {
  allReferencedAccessGroupNames,
  normalizeEffectiveEntries,
  resolveRuntimeAccessGroupMembershipFacts,
} from "./runtime-access-groups.js";

const ref = (name: string) => `${ACCESS_GROUP_ALLOW_FROM_PREFIX}${name}`;

describe("allReferencedAccessGroupNames", () => {
  it("collects unique names across entry groups and ignores plain entries", () => {
    expect(
      allReferencedAccessGroupNames([
        [ref("admins"), "alice", 42],
        [ref("admins"), ref("ops")],
        [],
      ]),
    ).toEqual(["admins", "ops"]);
  });

  it("ignores a prefix with an empty name", () => {
    expect(
      allReferencedAccessGroupNames([[ACCESS_GROUP_ALLOW_FROM_PREFIX, ` ${ref(" ")}`]]),
    ).toEqual([]);
  });

  it("returns an empty list for no input", () => {
    expect(allReferencedAccessGroupNames([])).toEqual([]);
  });
});

describe("normalizeEffectiveEntries", () => {
  function makeAdapter() {
    return {
      normalizeEntries: vi.fn(async ({ entries }: { entries: string[] }) => ({
        matchable: entries.map((value) => ({
          opaqueEntryId: `id-${value}`,
          kind: "stable-id",
          value: value.toUpperCase(),
        })),
        invalid: [],
        disabled: [],
      })),
    };
  }

  it("returns access-group references without calling the adapter", async () => {
    const adapter = makeAdapter();
    const result = await normalizeEffectiveEntries({
      adapter: adapter as never,
      accountId: "acct",
      entries: [ref("admins")],
      context: "dm",
    });
    expect(result).toEqual([ref("admins")]);
    expect(adapter.normalizeEntries).not.toHaveBeenCalled();
  });

  it("normalizes direct entries through the adapter and keeps references first", async () => {
    const adapter = makeAdapter();
    const result = await normalizeEffectiveEntries({
      adapter: adapter as never,
      accountId: "acct",
      entries: ["alice", ref("admins"), 7, "alice"],
      context: "group",
    });
    expect(result).toEqual([ref("admins"), "ALICE", "7"]);
    expect(adapter.normalizeEntries).toHaveBeenCalledWith(
      expect.objectContaining({ context: "group", accountId: "acct" }),
    );
  });

  it("returns an empty list for empty input", async () => {
    const adapter = makeAdapter();
    expect(
      await normalizeEffectiveEntries({
        adapter: adapter as never,
        accountId: "acct",
        entries: [],
        context: "route",
      }),
    ).toEqual([]);
  });
});

describe("resolveRuntimeAccessGroupMembershipFacts", () => {
  const dynamicGroup = { type: "discord.channelAudience" } as never;
  const staticGroup = { type: "message.senders" } as never;
  const subject = { stableId: "u1" };

  function run(input: Record<string, unknown>, names: string[]) {
    return resolveRuntimeAccessGroupMembershipFacts({
      input: { accountId: "acct", subject, ...input } as never,
      channelId: "demo" as never,
      names,
    });
  }

  it("returns nothing without a resolver or without names", async () => {
    expect(await run({ accessGroups: { a: dynamicGroup } }, ["a"])).toEqual([]);
    expect(
      await run({ accessGroups: { a: dynamicGroup }, resolveAccessGroupMembership: vi.fn() }, []),
    ).toEqual([]);
  });

  it("skips unknown and static message.senders groups", async () => {
    const resolve = vi.fn(async () => true);
    const facts = await run(
      { accessGroups: { s: staticGroup }, resolveAccessGroupMembership: resolve },
      ["s", "missing"],
    );
    expect(facts).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("reports matched and not-matched dynamic groups", async () => {
    const resolve = vi.fn(async ({ name }: { name: string }) => name === "yes");
    const facts = await run(
      {
        accessGroups: { yes: dynamicGroup, no: dynamicGroup },
        resolveAccessGroupMembership: resolve,
      },
      ["yes", "no"],
    );
    expect(facts).toEqual([
      {
        kind: "matched",
        groupName: "yes",
        source: "dynamic",
        matchedEntryIds: ["access-group:yes"],
      },
      { kind: "not-matched", groupName: "no", source: "dynamic" },
    ]);
    expect(resolve).toHaveBeenCalledWith({
      name: "yes",
      group: dynamicGroup,
      channelId: "demo",
      accountId: "acct",
      subject,
    });
  });

  it("turns resolver errors into failed facts and keeps going", async () => {
    const resolve = vi.fn(async ({ name }: { name: string }) => {
      if (name === "boom") {
        throw new Error("nope");
      }
      return true;
    });
    const facts = await run(
      {
        accessGroups: { boom: dynamicGroup, ok: dynamicGroup },
        resolveAccessGroupMembership: resolve,
      },
      ["boom", "ok"],
    );
    expect(facts[0]).toEqual({
      kind: "failed",
      groupName: "boom",
      source: "dynamic",
      reasonCode: "access_group_failed",
      diagnosticId: "access-group:boom",
    });
    expect(facts[1]).toMatchObject({ kind: "matched", groupName: "ok" });
  });
});
