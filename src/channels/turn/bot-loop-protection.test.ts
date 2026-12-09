// Bot-loop-protection tests cover the shared channel bot-pair loop guard wrapper.
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearChannelBotPairLoopGuardForTests,
  recordChannelBotPairLoopAndCheckSuppression,
  type ChannelBotLoopProtectionFacts,
} from "./bot-loop-protection.js";

function facts(
  overrides: Partial<ChannelBotLoopProtectionFacts> = {},
): ChannelBotLoopProtectionFacts {
  return {
    scopeId: "scope-1",
    conversationId: "conv-1",
    senderId: "bot-a",
    receiverId: "bot-b",
    defaultEnabled: true,
    config: { maxEventsPerWindow: 2, windowSeconds: 10, cooldownSeconds: 30 },
    nowMs: 1_000,
    ...overrides,
  };
}

describe("recordChannelBotPairLoopAndCheckSuppression", () => {
  beforeEach(() => {
    clearChannelBotPairLoopGuardForTests();
  });

  it("suppresses once the event threshold is exceeded and reports the cooldown end", () => {
    expect(recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 1_000 }))).toEqual({
      suppressed: false,
    });
    expect(recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 2_000 }))).toEqual({
      suppressed: false,
    });
    const result = recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 3_000 }));
    expect(result.suppressed).toBe(true);
    if (result.suppressed) {
      expect(result.cooldownUntilMs).toBe(3_000 + 30_000);
    }
  });

  it("never suppresses when the channel gate defaultEnabled is false", () => {
    for (let i = 0; i < 6; i += 1) {
      expect(
        recordChannelBotPairLoopAndCheckSuppression(
          facts({ defaultEnabled: false, nowMs: 1_000 + i }),
        ),
      ).toEqual({ suppressed: false });
    }
  });

  it("never suppresses when config disables protection", () => {
    for (let i = 0; i < 6; i += 1) {
      expect(
        recordChannelBotPairLoopAndCheckSuppression(
          facts({ config: { enabled: false }, nowMs: 1_000 + i }),
        ),
      ).toEqual({ suppressed: false });
    }
  });

  it("counts A->B and B->A as the same pair", () => {
    recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 1_000 }));
    recordChannelBotPairLoopAndCheckSuppression(
      facts({ senderId: "bot-b", receiverId: "bot-a", nowMs: 2_000 }),
    );
    const result = recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 3_000 }));
    expect(result.suppressed).toBe(true);
  });

  it("keeps different conversations and scopes isolated", () => {
    recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 1_000 }));
    recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 2_000 }));
    expect(
      recordChannelBotPairLoopAndCheckSuppression(
        facts({ conversationId: "conv-2", nowMs: 3_000 }),
      ),
    ).toEqual({ suppressed: false });
    expect(
      recordChannelBotPairLoopAndCheckSuppression(facts({ scopeId: "scope-2", nowMs: 3_000 })),
    ).toEqual({ suppressed: false });
  });

  it("falls back to defaultsConfig when config does not override", () => {
    const base = {
      config: undefined,
      defaultsConfig: { maxEventsPerWindow: 1, windowSeconds: 10, cooldownSeconds: 5 },
    };
    expect(recordChannelBotPairLoopAndCheckSuppression(facts({ ...base, nowMs: 1_000 }))).toEqual({
      suppressed: false,
    });
    expect(
      recordChannelBotPairLoopAndCheckSuppression(facts({ ...base, nowMs: 2_000 })).suppressed,
    ).toBe(true);
  });

  it("clearChannelBotPairLoopGuardForTests resets recorded state", () => {
    recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 1_000 }));
    recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 2_000 }));
    clearChannelBotPairLoopGuardForTests();
    expect(recordChannelBotPairLoopAndCheckSuppression(facts({ nowMs: 3_000 }))).toEqual({
      suppressed: false,
    });
  });
});
