import { clampThinkingLevel, getSupportedThinkingLevels } from "@openclaw/ai/internal/runtime";
import { describe, expect, it } from "vitest";
import type { Model } from "./types.js";

function makeModel(
  thinkingLevelMap: Model["thinkingLevelMap"],
  overrides: Partial<Model> = {},
): Model {
  return {
    id: "test-model",
    name: "Test Model",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://example.com",
    reasoning: true,
    thinkingLevelMap,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 4096,
    ...overrides,
  };
}

describe("clampThinkingLevel", () => {
  it("downgrades explicit extended-level opt-outs", () => {
    expect(clampThinkingLevel(makeModel({ xhigh: null, max: "max" }), "xhigh")).toBe("high");
  });

  it("keeps upward clamping for lower-level map holes", () => {
    expect(clampThinkingLevel(makeModel({ minimal: null }), "minimal")).toBe("low");
  });

  it("honors canonical Fable capabilities when catalog reasoning is stale", () => {
    const model = makeModel(undefined, {
      id: "company-fable",
      api: "anthropic-messages",
      provider: "microsoft-foundry",
      reasoning: false,
      params: { canonicalModelId: "claude-fable-5" },
    });

    expect(getSupportedThinkingLevels(model)).toContain("max");
    expect(clampThinkingLevel(model, "max")).toBe("max");
  });
});

// Super Pinkie patch apply-thinking-capabilities (K3 #20): SDK-side clamping.
describe("C.le. SDK capability clamping (apply-thinking-capabilities)", () => {
  const base = {
    id: "gpt-6.1",
    name: "GPT 6.1",
    api: "openai-completions",
    provider: "custom-relay",
    baseUrl: "https://relay.test/v1",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 200_000,
    maxTokens: 32_000,
  } as unknown as Model<"openai-completions">;

  it("keeps explicitly declared xhigh and max", () => {
    expect(
      getSupportedThinkingLevels({
        ...base,
        compat: { supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"] },
      } as unknown as Model<"openai-completions">),
    ).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });

  it("a thinkingLevelMap null still removes a declared level", () => {
    expect(
      getSupportedThinkingLevels({
        ...base,
        compat: { supportedReasoningEfforts: ["none", "low", "xhigh"] },
        thinkingLevelMap: { xhigh: null },
      } as unknown as Model<"openai-completions">),
    ).toEqual(["off", "low"]);
  });

  it("without a declaration the upstream levels are unchanged (guard)", () => {
    expect(getSupportedThinkingLevels(base)).toEqual(
      getSupportedThinkingLevels({ ...base, compat: {} } as unknown as Model<"openai-completions">),
    );
    expect(getSupportedThinkingLevels(base)).not.toContain("max");
  });
});
