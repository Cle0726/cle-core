// Direct-DM access tests cover legacy policy resolution and the pre-crypto authorizer.
import { describe, expect, it, vi } from "vitest";
import {
  createPreCryptoDirectDmAuthorizer,
  resolveInboundDirectDmAccessWithRuntime,
} from "./direct-dm-access.js";

const cfg = {} as never;
const isSenderAllowed = (senderId: string, allowFrom: string[]) =>
  allowFrom.includes("*") || allowFrom.includes(senderId);

function baseParams(overrides: Record<string, unknown> = {}) {
  return {
    cfg,
    channel: "demo",
    accountId: "acct",
    senderId: "alice",
    rawBody: "hi",
    isSenderAllowed,
    runtime: { shouldComputeCommandAuthorized: () => false },
    readStoreAllowFrom: async () => [] as string[],
    ...overrides,
  } as never;
}

describe("resolveInboundDirectDmAccessWithRuntime", () => {
  it("allows an allowlisted sender under the allowlist policy", async () => {
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({ dmPolicy: "allowlist", allowFrom: ["alice"] }),
    );
    expect(result.access.decision).toBe("allow");
    expect(result.senderAllowedForCommands).toBe(true);
    expect(result.shouldComputeAuth).toBe(false);
    expect(result.commandAuthorized).toBeUndefined();
  });

  it("blocks a sender missing from the allowlist", async () => {
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({ dmPolicy: "allowlist", allowFrom: ["bob"] }),
    );
    expect(result.access.decision).toBe("block");
    expect(result.senderAllowedForCommands).toBe(false);
  });

  it("defaults to pairing and reads the pairing store", async () => {
    const readStoreAllowFrom = vi.fn(async () => ["alice"]);
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({ readStoreAllowFrom }),
    );
    expect(readStoreAllowFrom).toHaveBeenCalledWith("demo", "acct");
    expect(result.access.decision).toBe("allow");
  });

  it("requests pairing for an unknown sender under the default policy", async () => {
    const result = await resolveInboundDirectDmAccessWithRuntime(baseParams());
    expect(result.access.decision).toBe("pairing");
  });

  it("does not read the pairing store for non-pairing policies", async () => {
    const readStoreAllowFrom = vi.fn(async () => ["alice"]);
    await resolveInboundDirectDmAccessWithRuntime(
      baseParams({ dmPolicy: "allowlist", allowFrom: [], readStoreAllowFrom }),
    );
    expect(readStoreAllowFrom).not.toHaveBeenCalled();
  });

  it("allows everyone under the open policy with a wildcard", async () => {
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({ dmPolicy: "open", allowFrom: ["*"] }),
    );
    expect(result.access.decision).toBe("allow");
  });

  it("blocks everything when the policy is disabled", async () => {
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({ dmPolicy: "disabled", allowFrom: ["alice"] }),
    );
    expect(result.access.decision).toBe("block");
  });

  it("falls back to sender allowlist for commands when no authorizer is injected", async () => {
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({
        dmPolicy: "allowlist",
        allowFrom: ["alice"],
        runtime: { shouldComputeCommandAuthorized: () => true },
      }),
    );
    expect(result.shouldComputeAuth).toBe(true);
    expect(result.commandAuthorized).toBe(true);
  });

  it("delegates command authorization to the injected authorizer", async () => {
    const resolveCommandAuthorizedFromAuthorizers = vi.fn(() => false);
    const result = await resolveInboundDirectDmAccessWithRuntime(
      baseParams({
        dmPolicy: "allowlist",
        allowFrom: ["alice"],
        modeWhenAccessGroupsOff: "deny",
        runtime: {
          shouldComputeCommandAuthorized: () => true,
          resolveCommandAuthorizedFromAuthorizers,
        },
      }),
    );
    expect(result.commandAuthorized).toBe(false);
    expect(resolveCommandAuthorizedFromAuthorizers).toHaveBeenCalledWith({
      useAccessGroups: true,
      authorizers: [{ configured: true, allowed: true }],
      modeWhenAccessGroupsOff: "deny",
    });
  });

  it("passes useAccessGroups=false when commands config disables it", async () => {
    const resolveCommandAuthorizedFromAuthorizers = vi.fn(() => true);
    await resolveInboundDirectDmAccessWithRuntime(
      baseParams({
        cfg: { commands: { useAccessGroups: false } },
        dmPolicy: "allowlist",
        allowFrom: ["alice"],
        runtime: {
          shouldComputeCommandAuthorized: () => true,
          resolveCommandAuthorizedFromAuthorizers,
        },
      }),
    );
    expect(resolveCommandAuthorizedFromAuthorizers).toHaveBeenCalledWith(
      expect.objectContaining({ useAccessGroups: false }),
    );
  });
});

describe("createPreCryptoDirectDmAuthorizer", () => {
  const reply = vi.fn(async () => undefined);
  const access = (decision: "allow" | "block" | "pairing") => ({
    decision,
    reasonCode: "dm_policy_not_allowlisted",
    reason: "why",
    effectiveAllowFrom: [],
  });

  it("returns allow without side effects", async () => {
    const issuePairingChallenge = vi.fn();
    const onBlocked = vi.fn();
    const authorize = createPreCryptoDirectDmAuthorizer({
      resolveAccess: async () => ({ access: access("allow") }) as never,
      issuePairingChallenge,
      onBlocked,
    });
    await expect(authorize({ senderId: "a", reply })).resolves.toBe("allow");
    expect(issuePairingChallenge).not.toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it("issues a pairing challenge when requested", async () => {
    const issuePairingChallenge = vi.fn(async () => undefined);
    const authorize = createPreCryptoDirectDmAuthorizer({
      resolveAccess: async () => ({ access: access("pairing") }) as never,
      issuePairingChallenge,
    });
    await expect(authorize({ senderId: "a", reply })).resolves.toBe("pairing");
    expect(issuePairingChallenge).toHaveBeenCalledWith({ senderId: "a", reply });
  });

  it("returns pairing without a challenge hook", async () => {
    const authorize = createPreCryptoDirectDmAuthorizer({
      resolveAccess: async () => ({ access: access("pairing") }) as never,
    });
    await expect(authorize({ senderId: "a", reply })).resolves.toBe("pairing");
  });

  it("reports blocked senders and accepts a bare access object", async () => {
    const onBlocked = vi.fn();
    const authorize = createPreCryptoDirectDmAuthorizer({
      resolveAccess: async () => access("block") as never,
      onBlocked,
    });
    await expect(authorize({ senderId: "a", reply })).resolves.toBe("block");
    expect(onBlocked).toHaveBeenCalledWith({
      senderId: "a",
      reason: "why",
      reasonCode: "dm_policy_not_allowlisted",
    });
  });
});
