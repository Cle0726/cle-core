// Tests Claude model identity resolution and capability predicates.
import { describe, expect, it } from "vitest";
import {
  CLAUDE_FABLE_5_THINKING_PROFILE,
  CLAUDE_SONNET_5_THINKING_PROFILE,
  requiresClaudeDefaultSampling,
  requiresClaudeMandatoryAdaptiveThinking,
  resolveClaudeFable5ModelIdentity,
  resolveClaudeModelIdentity,
  resolveClaudeMythos5ModelIdentity,
  resolveClaudeNativeThinkingLevelMap,
  resolveClaudeSonnet5ModelIdentity,
  supportsClaudeAdaptiveThinking,
  supportsClaudeNativeMaxEffort,
  supportsClaudeNativeXhighEffort,
} from "./anthropic.js";

describe("resolveClaudeModelIdentity", () => {
  it("lowercases, trims, strips the anthropic/ prefix and normalizes separators", () => {
    expect(resolveClaudeModelIdentity({ id: "  Anthropic/Claude_Opus.4 7 " })).toBe(
      "claude-opus-4-7",
    );
  });

  it("returns an empty string when no id is given", () => {
    expect(resolveClaudeModelIdentity({})).toBe("");
  });

  it("prefers params.canonicalModelId over id", () => {
    expect(
      resolveClaudeModelIdentity({
        id: "deployment-1",
        params: { canonicalModelId: "claude-sonnet-5" },
      }),
    ).toBe("claude-sonnet-5");
  });

  it("ignores a non-string canonicalModelId", () => {
    expect(
      resolveClaudeModelIdentity({ id: "claude-opus-4-6", params: { canonicalModelId: 5 } }),
    ).toBe("claude-opus-4-6");
  });

  it("strips cloud route prefixes before claude-", () => {
    expect(resolveClaudeModelIdentity({ id: "us/claude-opus-4-7" })).toBe("claude-opus-4-7");
  });

  it("leaves ids without a claude- segment normalized but unchanged", () => {
    expect(resolveClaudeModelIdentity({ id: "GPT_5" })).toBe("gpt-5");
  });
});

describe("family identity resolvers", () => {
  it("resolves Fable 5 through prefixed ids", () => {
    expect(resolveClaudeFable5ModelIdentity({ id: "claude-fable-5" })).toBe("claude-fable-5");
    expect(resolveClaudeFable5ModelIdentity({ id: "vendor-claude-fable-5-20260101" })).toBe(
      "claude-fable-5-20260101",
    );
    expect(resolveClaudeFable5ModelIdentity({ id: "claude-fable-50" })).toBeUndefined();
    expect(resolveClaudeFable5ModelIdentity({ id: "claude-sonnet-5" })).toBeUndefined();
  });

  it("resolves Mythos 5 but not the preview", () => {
    expect(resolveClaudeMythos5ModelIdentity({ id: "claude-mythos-5" })).toBe("claude-mythos-5");
    expect(resolveClaudeMythos5ModelIdentity({ id: "claude-mythos-preview" })).toBeUndefined();
  });

  it("resolves Sonnet 5 but not Sonnet 4.6", () => {
    expect(resolveClaudeSonnet5ModelIdentity({ id: "claude-sonnet-5" })).toBe("claude-sonnet-5");
    expect(resolveClaudeSonnet5ModelIdentity({ id: "claude-sonnet-4-6" })).toBeUndefined();
  });
});

describe("capability predicates", () => {
  const table: Array<{
    id: string;
    adaptive: boolean;
    mandatory: boolean;
    max: boolean;
    xhigh: boolean;
    defaultSampling: boolean;
  }> = [
    {
      id: "claude-fable-5",
      adaptive: true,
      mandatory: true,
      max: true,
      xhigh: true,
      defaultSampling: true,
    },
    {
      id: "claude-mythos-5",
      adaptive: true,
      mandatory: true,
      max: true,
      xhigh: true,
      defaultSampling: true,
    },
    {
      id: "claude-mythos-preview",
      adaptive: true,
      mandatory: true,
      max: false,
      xhigh: false,
      defaultSampling: true,
    },
    {
      id: "claude-opus-4-6",
      adaptive: true,
      mandatory: false,
      max: true,
      xhigh: false,
      defaultSampling: false,
    },
    {
      id: "claude-opus-4-7",
      adaptive: true,
      mandatory: false,
      max: true,
      xhigh: true,
      defaultSampling: true,
    },
    {
      id: "claude-opus-4-8",
      adaptive: true,
      mandatory: false,
      max: true,
      xhigh: true,
      defaultSampling: true,
    },
    {
      id: "claude-sonnet-5",
      adaptive: true,
      mandatory: false,
      max: true,
      xhigh: true,
      defaultSampling: true,
    },
    {
      id: "claude-sonnet-4-6",
      adaptive: true,
      mandatory: false,
      max: true,
      xhigh: false,
      defaultSampling: false,
    },
    {
      id: "claude-opus-4-5",
      adaptive: false,
      mandatory: false,
      max: false,
      xhigh: false,
      defaultSampling: false,
    },
    {
      id: "gpt-5",
      adaptive: false,
      mandatory: false,
      max: false,
      xhigh: false,
      defaultSampling: false,
    },
  ];

  it.each(table)("$id", (row) => {
    const ref = { id: row.id };
    expect(supportsClaudeAdaptiveThinking(ref)).toBe(row.adaptive);
    expect(requiresClaudeMandatoryAdaptiveThinking(ref)).toBe(row.mandatory);
    expect(supportsClaudeNativeMaxEffort(ref)).toBe(row.max);
    expect(supportsClaudeNativeXhighEffort(ref)).toBe(row.xhigh);
    expect(requiresClaudeDefaultSampling(ref)).toBe(row.defaultSampling);
  });
});

describe("resolveClaudeNativeThinkingLevelMap", () => {
  it("returns a provider-published map untouched", () => {
    const map = { high: "high" };
    expect(
      resolveClaudeNativeThinkingLevelMap({ id: "claude-opus-4-7", thinkingLevelMap: map }),
    ).toBe(map);
  });

  it("returns undefined when native max effort is unsupported", () => {
    expect(resolveClaudeNativeThinkingLevelMap({ id: "claude-opus-4-5" })).toBeUndefined();
  });

  it("maps xhigh natively when supported", () => {
    expect(resolveClaudeNativeThinkingLevelMap({ id: "claude-opus-4-7" })).toEqual({
      xhigh: "xhigh",
      max: "max",
    });
  });

  it("nulls xhigh when only max is supported", () => {
    expect(resolveClaudeNativeThinkingLevelMap({ id: "claude-opus-4-6" })).toEqual({
      xhigh: null,
      max: "max",
    });
  });
});

describe("thinking profiles", () => {
  it("share the same levels and default high", () => {
    expect(CLAUDE_FABLE_5_THINKING_PROFILE.levels).toEqual(CLAUDE_SONNET_5_THINKING_PROFILE.levels);
    expect(CLAUDE_FABLE_5_THINKING_PROFILE.defaultLevel).toBe("high");
    expect(CLAUDE_SONNET_5_THINKING_PROFILE.defaultLevel).toBe("high");
  });

  it("only the Fable profile preserves thinking when catalog reasoning is false", () => {
    expect(CLAUDE_FABLE_5_THINKING_PROFILE.preserveWhenCatalogReasoningFalse).toBe(true);
    expect("preserveWhenCatalogReasoningFalse" in CLAUDE_SONNET_5_THINKING_PROFILE).toBe(false);
  });
});
