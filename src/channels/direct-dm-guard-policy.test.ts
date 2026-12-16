// Direct-DM pre-crypto guard policy tests cover defaults and override merging.
import { describe, expect, it } from "vitest";
import { createDirectDmPreCryptoGuardPolicy } from "./direct-dm-guard-policy.js";

describe("createDirectDmPreCryptoGuardPolicy", () => {
  it("returns conservative defaults", () => {
    expect(createDirectDmPreCryptoGuardPolicy()).toEqual({
      allowedKinds: [4],
      maxFutureSkewSec: 120,
      maxCiphertextBytes: 16 * 1024,
      maxPlaintextBytes: 8 * 1024,
      rateLimit: {
        windowMs: 60_000,
        maxPerSenderPerWindow: 20,
        maxGlobalPerWindow: 200,
        maxTrackedSenderKeys: 4096,
      },
    });
  });

  it("applies top-level overrides", () => {
    const policy = createDirectDmPreCryptoGuardPolicy({
      allowedKinds: [4, 1059],
      maxFutureSkewSec: 30,
      maxCiphertextBytes: 2048,
      maxPlaintextBytes: 1024,
    });
    expect(policy.allowedKinds).toEqual([4, 1059]);
    expect(policy.maxFutureSkewSec).toBe(30);
    expect(policy.maxCiphertextBytes).toBe(2048);
    expect(policy.maxPlaintextBytes).toBe(1024);
  });

  it("merges partial rateLimit overrides with defaults", () => {
    const policy = createDirectDmPreCryptoGuardPolicy({
      rateLimit: { maxPerSenderPerWindow: 5 },
    });
    expect(policy.rateLimit).toEqual({
      windowMs: 60_000,
      maxPerSenderPerWindow: 5,
      maxGlobalPerWindow: 200,
      maxTrackedSenderKeys: 4096,
    });
  });

  it("allows a zero future skew but clamps size and rate limits to at least 1", () => {
    const policy = createDirectDmPreCryptoGuardPolicy({
      maxFutureSkewSec: 0,
      maxCiphertextBytes: 0,
      maxPlaintextBytes: -5,
      rateLimit: { windowMs: 0, maxGlobalPerWindow: -1 },
    });
    expect(policy.maxFutureSkewSec).toBe(0);
    expect(policy.maxCiphertextBytes).toBeGreaterThanOrEqual(1);
    expect(policy.maxPlaintextBytes).toBeGreaterThanOrEqual(1);
    expect(policy.rateLimit.windowMs).toBeGreaterThanOrEqual(1);
    expect(policy.rateLimit.maxGlobalPerWindow).toBeGreaterThanOrEqual(1);
  });

  it("does not share the default allowedKinds array between calls", () => {
    const a = createDirectDmPreCryptoGuardPolicy();
    const b = createDirectDmPreCryptoGuardPolicy();
    expect(a.allowedKinds).toEqual(b.allowedKinds);
    expect(a).not.toBe(b);
  });
});
