// Identity adapter tests cover descriptor defaults, entry normalization, matching, and subjects.
import { describe, expect, it, vi } from "vitest";
import {
  createIdentityAdapter,
  createIdentitySubject,
  defineStableChannelIngressIdentity,
} from "./runtime-identity.js";

const lower = (value: string) => value.toLowerCase();

describe("defineStableChannelIngressIdentity", () => {
  it("splits descriptor options from the primary field", () => {
    const isWildcardEntry = vi.fn();
    const identity = defineStableChannelIngressIdentity({
      key: "id",
      normalize: lower,
      isWildcardEntry,
    } as never);
    expect(identity.primary).toMatchObject({ key: "id" });
    expect(identity.isWildcardEntry).toBe(isWildcardEntry);
    expect(identity.resolveEntryId).toBeUndefined();
  });

  it("derives resolveEntryId from entryIdPrefix", () => {
    const identity = defineStableChannelIngressIdentity({ entryIdPrefix: "acl" } as never);
    expect(
      identity.resolveEntryId?.({
        entry: "x",
        entryIndex: 2,
        fieldKey: "k",
        fieldIndex: 0,
      } as never),
    ).toBe("acl-3");
  });

  it("prefers an explicit resolveEntryId over the prefix", () => {
    const resolveEntryId = vi.fn(() => "custom");
    const identity = defineStableChannelIngressIdentity({
      entryIdPrefix: "acl",
      resolveEntryId,
    } as never);
    expect(identity.resolveEntryId).toBe(resolveEntryId);
  });

  it("accepts no params", () => {
    expect(defineStableChannelIngressIdentity().primary).toEqual({});
  });
});

describe("createIdentityAdapter.normalizeEntries", () => {
  const identity = defineStableChannelIngressIdentity({
    normalize: lower,
    aliases: [{ key: "handle", normalize: lower }],
  } as never);
  const adapter = createIdentityAdapter(identity);
  const normalize = (entries: string[]) =>
    adapter.normalizeEntries({ entries, context: {} } as never) as any;

  it("emits one entry per field with default kinds and fallback ids", () => {
    const result = normalize(["Alice"]);
    expect(result.invalid).toEqual([]);
    expect(result.disabled).toEqual([]);
    expect(result.matchable).toEqual([
      expect.objectContaining({
        opaqueEntryId: "entry-1:stableId",
        kind: "stable-id",
        value: "alice",
      }),
      expect.objectContaining({
        opaqueEntryId: "entry-1:handle",
        kind: "plugin:handle",
        value: "alice",
      }),
    ]);
  });

  it("maps the default wildcard to a single wildcard entry", () => {
    const result = normalize(["*"]);
    expect(result.matchable).toHaveLength(1);
    expect(result.matchable[0]).toMatchObject({
      opaqueEntryId: "entry-1:wildcard",
      kind: "stable-id",
      value: "*",
    });
  });

  it("honors a custom wildcard predicate", () => {
    const custom = createIdentityAdapter(
      defineStableChannelIngressIdentity({ isWildcardEntry: (v: string) => v === "any" } as never),
    );
    const result = custom.normalizeEntries({ entries: ["any", "*"], context: {} } as never) as any;
    // "any" is the custom wildcard (-> "*"); the literal "*" is a normal value here.
    expect(result.matchable[0]).toMatchObject({ opaqueEntryId: "entry-1:wildcard", value: "*" });
    expect(result.matchable[1]).toMatchObject({ opaqueEntryId: "entry-2:stableId", value: "*" });
  });

  it("drops entries that normalize to empty or null", () => {
    const adapterWithNull = createIdentityAdapter(
      defineStableChannelIngressIdentity({
        normalize: (v: string) => (v === "skip" ? null : v),
      } as never),
    );
    const result = adapterWithNull.normalizeEntries({
      entries: ["skip", "   ", "keep"],
      context: {},
    } as never) as any;
    expect(result.matchable.map((e: any) => e.value)).toEqual(["keep"]);
  });

  it("uses normalizeEntry over normalize for entries", () => {
    const a = createIdentityAdapter(
      defineStableChannelIngressIdentity({
        normalize: (v: string) => `n:${v}`,
        normalizeEntry: (v: string) => `e:${v}`,
      } as never),
    );
    const result = a.normalizeEntries({ entries: ["x"], context: {} } as never) as any;
    expect(result.matchable[0].value).toBe("e:x");
  });

  it("uses resolveEntryId and dangerous flags", () => {
    const a = createIdentityAdapter(
      defineStableChannelIngressIdentity({
        entryIdPrefix: "acl",
        dangerous: (v: string) => v.startsWith("@"),
        sensitivity: "pii",
      } as never),
    );
    const result = a.normalizeEntries({ entries: ["@bob", "bob"], context: {} } as never) as any;
    expect(result.matchable[0]).toMatchObject({
      opaqueEntryId: "acl-1",
      dangerous: true,
      sensitivity: "pii",
    });
    expect(result.matchable[1]).toMatchObject({ opaqueEntryId: "acl-2", dangerous: false });
  });
});

describe("createIdentityAdapter.matchSubject", () => {
  const identity = defineStableChannelIngressIdentity({
    normalize: lower,
    aliases: [{ key: "handle", normalize: lower }],
  } as never);
  const adapter = createIdentityAdapter(identity);
  const entries = (
    adapter.normalizeEntries({ entries: ["Alice", "*"], context: {} } as never) as any
  ).matchable;

  it("matches by normalized kind:value", () => {
    const subject = createIdentitySubject(identity, { stableId: "ALICE" } as never);
    const result = adapter.matchSubject({ subject, entries, context: {} } as never) as any;
    expect(result.matched).toBe(true);
    expect(result.matchedEntryIds).toContain("entry-1:stableId");
    expect(result.matchedEntryIds).toContain("entry-2:wildcard");
  });

  it("matches nothing for unknown identifier kinds and non-wildcard entries", () => {
    const onlyAlice = entries.filter((e: any) => e.value !== "*");
    const subject = { identifiers: [{ opaqueId: "z", kind: "mystery", value: "alice" }] };
    const result = adapter.matchSubject({
      subject,
      entries: onlyAlice,
      context: {},
    } as never) as any;
    expect(result).toEqual({ matched: false, matchedEntryIds: [] });
  });

  it("lets matchEntry override the default comparison", () => {
    const custom = createIdentityAdapter(
      defineStableChannelIngressIdentity({ matchEntry: () => true } as never),
    );
    const result = custom.matchSubject({
      subject: { identifiers: [] },
      entries: [{ opaqueEntryId: "e1", kind: "stable-id", value: "nope" }],
      context: {},
    } as never) as any;
    expect(result.matchedEntryIds).toEqual(["e1"]);
  });

  it("falls back to the default when matchEntry returns nullish", () => {
    const custom = createIdentityAdapter(
      defineStableChannelIngressIdentity({ matchEntry: () => undefined } as never),
    );
    const result = custom.matchSubject({
      subject: { identifiers: [{ opaqueId: "stableId", kind: "stable-id", value: "a" }] },
      entries: [
        { opaqueEntryId: "e1", kind: "stable-id", value: "a" },
        { opaqueEntryId: "e2", kind: "stable-id", value: "b" },
      ],
      context: {},
    } as never) as any;
    expect(result.matchedEntryIds).toEqual(["e1"]);
  });
});

describe("createIdentitySubject", () => {
  const identity = defineStableChannelIngressIdentity({
    key: "uid",
    kind: "stable-id",
    sensitivity: "pii",
    aliases: [
      { key: "handle", dangerous: true },
      { key: "email", kind: "email" },
    ],
  } as never);

  it("builds identifiers from stableId and present aliases", () => {
    const subject = createIdentitySubject(identity, {
      stableId: 42,
      aliases: { handle: "bob" },
    } as never);
    expect(subject.identifiers).toEqual([
      { opaqueId: "uid", kind: "stable-id", value: "42", dangerous: undefined, sensitivity: "pii" },
      {
        opaqueId: "handle",
        kind: "plugin:handle",
        value: "bob",
        dangerous: true,
        sensitivity: undefined,
      },
    ]);
  });

  it("skips nullish values", () => {
    const subject = createIdentitySubject(identity, { stableId: null, aliases: {} } as never);
    expect(subject.identifiers).toEqual([]);
  });

  it("uses the default stableId key when none is configured", () => {
    const subject = createIdentitySubject(defineStableChannelIngressIdentity(), {
      stableId: "s",
    } as never);
    expect(subject.identifiers[0]).toMatchObject({ opaqueId: "stableId", kind: "stable-id" });
  });
});
