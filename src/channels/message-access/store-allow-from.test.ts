// Store allow-from tests cover pairing-store fallback gating by DM policy.
import { describe, expect, it, vi } from "vitest";
import { readChannelIngressStoreAllowFromForDmPolicy } from "./store-allow-from.js";

describe("readChannelIngressStoreAllowFromForDmPolicy", () => {
  it.each(["allowlist", "open"])("skips the store when dmPolicy is %s", async (dmPolicy) => {
    const readStore = vi.fn(async () => ["x"]);
    const result = await readChannelIngressStoreAllowFromForDmPolicy({
      provider: "telegram",
      accountId: "a",
      dmPolicy,
      readStore,
    });
    expect(result).toEqual([]);
    expect(readStore).not.toHaveBeenCalled();
  });

  it("skips the store when shouldRead is false", async () => {
    const readStore = vi.fn(async () => ["x"]);
    const result = await readChannelIngressStoreAllowFromForDmPolicy({
      provider: "telegram",
      accountId: "a",
      dmPolicy: "pairing",
      shouldRead: false,
      readStore,
    });
    expect(result).toEqual([]);
    expect(readStore).not.toHaveBeenCalled();
  });

  it("reads the store for pairing policy and passes provider/account", async () => {
    const readStore = vi.fn(async () => ["u1", "u2"]);
    const result = await readChannelIngressStoreAllowFromForDmPolicy({
      provider: "telegram",
      accountId: "acct",
      dmPolicy: "pairing",
      readStore,
    });
    expect(result).toEqual(["u1", "u2"]);
    expect(readStore).toHaveBeenCalledWith("telegram", "acct");
  });

  it("returns an empty list when the store read rejects", async () => {
    const readStore = vi.fn(async () => {
      throw new Error("boom");
    });
    const result = await readChannelIngressStoreAllowFromForDmPolicy({
      provider: "telegram",
      accountId: "a",
      dmPolicy: undefined,
      readStore,
    });
    expect(result).toEqual([]);
  });
});
