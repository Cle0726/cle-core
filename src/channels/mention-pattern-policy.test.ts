// Mention-pattern policy tests cover provider allow/deny resolution per conversation.
import { describe, expect, it } from "vitest";
import { resolveMentionPatternPolicy } from "./mention-pattern-policy.js";

describe("resolveMentionPatternPolicy", () => {
  it("defaults to allow mode and enabled with no policy", () => {
    expect(resolveMentionPatternPolicy({ conversationId: "c1" })).toEqual({
      effectiveMode: "allow",
      allowMatched: false,
      denyMatched: false,
      enabled: true,
    });
  });

  it("allow mode disables only explicitly denied conversations", () => {
    const providerPolicy = { mode: "allow" as const, denyIn: ["c2"] };
    expect(resolveMentionPatternPolicy({ providerPolicy, conversationId: "c1" }).enabled).toBe(
      true,
    );
    const denied = resolveMentionPatternPolicy({ providerPolicy, conversationId: "c2" });
    expect(denied.denyMatched).toBe(true);
    expect(denied.enabled).toBe(false);
  });

  it("deny mode enables only explicitly allowed conversations", () => {
    const providerPolicy = { mode: "deny" as const, allowIn: ["c1"] };
    const allowed = resolveMentionPatternPolicy({ providerPolicy, conversationId: "c1" });
    expect(allowed).toMatchObject({ effectiveMode: "deny", allowMatched: true, enabled: true });
    expect(resolveMentionPatternPolicy({ providerPolicy, conversationId: "c9" }).enabled).toBe(
      false,
    );
  });

  it("deny wins over allow when a conversation is in both lists", () => {
    const providerPolicy = { mode: "deny" as const, allowIn: ["c1"], denyIn: ["c1"] };
    const result = resolveMentionPatternPolicy({ providerPolicy, conversationId: "c1" });
    expect(result.allowMatched).toBe(true);
    expect(result.denyMatched).toBe(true);
    expect(result.enabled).toBe(false);
  });

  it("trims ids and ignores blank entries", () => {
    const providerPolicy = { mode: "deny" as const, allowIn: ["  c1  ", "", "   "] };
    expect(resolveMentionPatternPolicy({ providerPolicy, conversationId: " c1 " }).enabled).toBe(
      true,
    );
  });

  it("treats missing conversation id as unmatched", () => {
    const providerPolicy = { mode: "deny" as const, allowIn: ["c1"] };
    expect(resolveMentionPatternPolicy({ providerPolicy, conversationId: null }).enabled).toBe(
      false,
    );
  });

  it("falls back to allow mode for unknown mode values", () => {
    const providerPolicy = { mode: "bogus" } as never;
    expect(
      resolveMentionPatternPolicy({ providerPolicy, conversationId: "c1" }).effectiveMode,
    ).toBe("allow");
  });

  it("reads the provider policy from cfg.channels when not passed directly", () => {
    const cfg = {
      channels: { telegram: { mentionPatterns: { mode: "deny", allowIn: ["c1"] } } },
    } as never;
    expect(
      resolveMentionPatternPolicy({ cfg, provider: "telegram", conversationId: "c1" }).enabled,
    ).toBe(true);
    expect(
      resolveMentionPatternPolicy({ cfg, provider: "telegram", conversationId: "c2" }).enabled,
    ).toBe(false);
    expect(
      resolveMentionPatternPolicy({ cfg, provider: "slack", conversationId: "c2" }).enabled,
    ).toBe(true);
  });
});
