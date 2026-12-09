// Runtime resolver tests cover orchestration only; collaborators are mocked and asserted by arguments.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  decideChannelIngress: vi.fn(),
  resolveChannelIngressState: vi.fn(),
  readStore: vi.fn(),
  resolveAccessGroups: vi.fn(),
}));

vi.mock("./decision.js", () => ({ decideChannelIngress: m.decideChannelIngress }));
vi.mock("./state.js", () => ({ resolveChannelIngressState: m.resolveChannelIngressState }));
vi.mock("./store-allow-from.js", () => ({
  readChannelIngressStoreAllowFromForDmPolicy: m.readStore,
}));
vi.mock("./runtime-access-groups.js", () => ({
  allReferencedAccessGroupNames: () => [],
  normalizeEffectiveEntries: async (p: { entries: unknown[] }) => p.entries,
  resolveRuntimeAccessGroupMembershipFacts: m.resolveAccessGroups,
}));
vi.mock("./runtime-identity.js", () => ({
  createIdentityAdapter: () => ({ adapter: true }),
  createIdentitySubject: () => ({ subject: true }),
  defineStableChannelIngressIdentity: (x: unknown) => ({ stable: x }),
}));

import {
  channelIngressRoutes,
  createChannelIngressResolver,
  resolveChannelMessageIngress,
} from "./runtime.js";

const emptyState = { allowlists: { dm: [], group: [] } };
const emptyIngress = { graph: { gates: [] } };

function baseParams(overrides: Record<string, unknown> = {}) {
  return {
    channelId: "demo",
    accountId: "acc",
    identity: {},
    subject: {},
    conversation: { kind: "direct" },
    event: { kind: "message", authMode: "inbound", mayPair: true },
    policy: { dmPolicy: "pairing", groupPolicy: "disabled" },
    ...overrides,
  } as never;
}

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.resolveChannelIngressState.mockResolvedValue(emptyState);
  m.decideChannelIngress.mockReturnValue(emptyIngress);
  m.resolveAccessGroups.mockResolvedValue([]);
  m.readStore.mockResolvedValue([]);
});

describe("channelIngressRoutes", () => {
  it("drops falsy entries and keeps order", () => {
    const a = { id: "a" } as never;
    const b = { id: "b" } as never;
    expect(channelIngressRoutes(a, false, null, undefined, b)).toEqual([a, b]);
  });

  it("returns an empty list for no routes", () => {
    expect(channelIngressRoutes()).toEqual([]);
  });
});

describe("resolveChannelMessageIngress", () => {
  it("rejects a blank channel id", async () => {
    await expect(resolveChannelMessageIngress(baseParams({ channelId: "  " }))).rejects.toThrow(
      "Channel ingress channel id must be non-empty.",
    );
  });

  it("returns state and ingress from the collaborators", async () => {
    const result = await resolveChannelMessageIngress(baseParams());
    expect(result.state).toBe(emptyState);
    expect(result.ingress).toBe(emptyIngress);
  });

  it("trims the channel id passed to state resolution", async () => {
    await resolveChannelMessageIngress(baseParams({ channelId: " demo " }));
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0]).toMatchObject({ channelId: "demo" });
  });

  it("does not read the pairing store for allowlist/open dm policy or groups", async () => {
    const readStoreAllowFrom = vi.fn().mockResolvedValue(["x"]);
    for (const dmPolicy of ["allowlist", "open"]) {
      await resolveChannelMessageIngress(
        baseParams({ readStoreAllowFrom, policy: { dmPolicy, groupPolicy: "open" } }),
      );
    }
    await resolveChannelMessageIngress(
      baseParams({ readStoreAllowFrom, conversation: { kind: "group" } }),
    );
    expect(readStoreAllowFrom).not.toHaveBeenCalled();
  });

  it("reads the custom store for pairing dm and passes entries to the state", async () => {
    const readStoreAllowFrom = vi.fn().mockResolvedValue(["u1", 2]);
    await resolveChannelMessageIngress(baseParams({ readStoreAllowFrom }));
    expect(readStoreAllowFrom).toHaveBeenCalledWith({
      channelId: "demo",
      accountId: "acc",
      dmPolicy: "pairing",
    });
    const arg = m.resolveChannelIngressState.mock.calls[0]?.[0];
    expect(arg.allowlists.pairingStore).toEqual(["u1", "2"]);
  });

  it("swallows custom store read failures", async () => {
    const readStoreAllowFrom = vi.fn().mockRejectedValue(new Error("boom"));
    await resolveChannelMessageIngress(baseParams({ readStoreAllowFrom }));
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0].allowlists.pairingStore).toEqual([]);
  });

  it("uses the default pairing store only when requested", async () => {
    m.readStore.mockResolvedValue(["p1"]);
    await resolveChannelMessageIngress(baseParams());
    expect(m.readStore).not.toHaveBeenCalled();
    await resolveChannelMessageIngress(baseParams({ useDefaultPairingStore: true }));
    expect(m.readStore).toHaveBeenCalledWith({
      provider: "demo",
      accountId: "acc",
      dmPolicy: "pairing",
    });
    expect(m.resolveChannelIngressState.mock.calls[1]?.[0].allowlists.pairingStore).toEqual(["p1"]);
  });

  it("adds the command to the policy given to the decision", async () => {
    const command = { useAccessGroups: true, allowTextCommands: false, hasControlCommand: true };
    await resolveChannelMessageIngress(baseParams({ command }));
    expect(m.decideChannelIngress.mock.calls[0]?.[1]).toMatchObject({ command });
    await resolveChannelMessageIngress(baseParams());
    expect(m.decideChannelIngress.mock.calls[1]?.[1]).not.toHaveProperty("command");
  });
});

describe("createChannelIngressResolver", () => {
  function make(extra: Record<string, unknown> = {}) {
    return createChannelIngressResolver({
      channelId: "demo",
      accountId: "acc",
      identity: {},
      ...extra,
    } as never);
  }
  const input = (extra: Record<string, unknown> = {}) =>
    ({ subject: {}, conversation: { kind: "direct" }, ...extra }) as never;

  it("message() defaults to inbound auth, pairing allowed in direct chats", async () => {
    await make().message(input());
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0].event).toEqual({
      kind: "message",
      authMode: "inbound",
      mayPair: true,
    });
  });

  it("message() disallows pairing in group chats", async () => {
    await make().message(input({ conversation: { kind: "group" } }));
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0].event.mayPair).toBe(false);
  });

  it("command() uses command authMode and never pairs", async () => {
    await make().command(input());
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0].event).toMatchObject({
      authMode: "command",
      mayPair: false,
    });
  });

  it("event() never pairs but keeps inbound auth", async () => {
    await make().event(input());
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0].event).toMatchObject({
      authMode: "inbound",
      mayPair: false,
    });
  });

  it("falls back to pairing/disabled default policies", async () => {
    await make().message(input());
    expect(m.decideChannelIngress.mock.calls[0]?.[1]).toMatchObject({
      dmPolicy: "pairing",
      groupPolicy: "disabled",
    });
  });

  it("prefers per-call policies over resolver defaults", async () => {
    const r = make({ defaultDmPolicy: "allowlist", defaultGroupPolicy: "open" });
    await r.message(input({ dmPolicy: "open", groupPolicy: "allowlist" }));
    expect(m.decideChannelIngress.mock.calls[0]?.[1]).toMatchObject({
      dmPolicy: "open",
      groupPolicy: "allowlist",
    });
  });

  it("merges base and per-call access group membership", async () => {
    const r = make({ accessGroupMembership: [{ n: 1 }] });
    await r.message(input({ accessGroupMembership: [{ n: 2 }] }));
    expect(m.resolveChannelIngressState.mock.calls[0]?.[0].accessGroupMembership).toEqual([
      { n: 1 },
      { n: 2 },
    ]);
  });

  it("command presets default to useAccessGroups on and text commands off", async () => {
    await make().message(input({ command: {} }));
    expect(m.decideChannelIngress.mock.calls[0]?.[1].command).toMatchObject({
      useAccessGroups: true,
      allowTextCommands: false,
      hasControlCommand: true,
    });
  });

  it("command: false or omitted yields no command policy", async () => {
    await make().message(input({ command: false }));
    await make().message(input());
    expect(m.decideChannelIngress.mock.calls[0]?.[1]).not.toHaveProperty("command");
    expect(m.decideChannelIngress.mock.calls[1]?.[1]).not.toHaveProperty("command");
  });

  it("turns off access groups when config says commands.useAccessGroups=false", async () => {
    const r = make({ cfg: { commands: { useAccessGroups: false } } });
    await r.message(input({ command: {} }));
    expect(m.decideChannelIngress.mock.calls[0]?.[1].command.useAccessGroups).toBe(false);
  });
});
