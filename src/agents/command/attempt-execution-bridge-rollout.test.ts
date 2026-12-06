// Verifies the default-OFF bridge-v1 rollout gate in isolation from
// attempt-execution.ts's wider dispatch wiring.
import { describe, expect, it } from "vitest";
import type { SessionEntry } from "../../config/sessions/types.js";
import { isBridgeV1RolloutEnabled } from "./attempt-execution-bridge-rollout.js";

describe("isBridgeV1RolloutEnabled", () => {
  it("defaults to disabled for a brand-new session with no env override", () => {
    expect(isBridgeV1RolloutEnabled({ sessionEntry: undefined, env: {} })).toBe(false);
    expect(isBridgeV1RolloutEnabled({ sessionEntry: {} as SessionEntry, env: {} })).toBe(false);
  });

  it("stays disabled when the env var is set to anything other than the literal '1'", () => {
    expect(
      isBridgeV1RolloutEnabled({
        sessionEntry: undefined,
        env: { PINKIE_AGENTS_BRIDGE_V1: "true" },
      }),
    ).toBe(false);
    expect(
      isBridgeV1RolloutEnabled({
        sessionEntry: undefined,
        env: { PINKIE_AGENTS_BRIDGE_V1: "0" },
      }),
    ).toBe(false);
  });

  it("enables for a new session when the opt-in env var is exactly '1'", () => {
    expect(
      isBridgeV1RolloutEnabled({
        sessionEntry: undefined,
        env: { PINKIE_AGENTS_BRIDGE_V1: "1" },
      }),
    ).toBe(true);
  });

  it("always enables for a session already stamped bridge-v1, even with the switch off", () => {
    const entry = { agentRuntimeGeneration: "bridge-v1" } as SessionEntry;
    expect(isBridgeV1RolloutEnabled({ sessionEntry: entry, env: {} })).toBe(true);
    expect(
      isBridgeV1RolloutEnabled({
        sessionEntry: entry,
        env: { PINKIE_AGENTS_BRIDGE_V1: "0" },
      }),
    ).toBe(true);
  });

  it("falls back to the real process.env when no env override is passed", () => {
    const original = process.env.PINKIE_AGENTS_BRIDGE_V1;
    try {
      delete process.env.PINKIE_AGENTS_BRIDGE_V1;
      expect(isBridgeV1RolloutEnabled({ sessionEntry: undefined })).toBe(false);
      process.env.PINKIE_AGENTS_BRIDGE_V1 = "1";
      expect(isBridgeV1RolloutEnabled({ sessionEntry: undefined })).toBe(true);
    } finally {
      if (original === undefined) {
        delete process.env.PINKIE_AGENTS_BRIDGE_V1;
      } else {
        process.env.PINKIE_AGENTS_BRIDGE_V1 = original;
      }
    }
  });
});
