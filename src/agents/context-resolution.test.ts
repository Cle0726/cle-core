/** Tests context window resolution: fixed Anthropic contracts, config caps, overrides and cache fallbacks. */
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { providerContextTokenCacheKey } from "./context-cache.js";
import {
  ANTHROPIC_CONTEXT_1M_TOKENS,
  ANTHROPIC_FABLE_CONTEXT_TOKENS,
  ANTHROPIC_MYTHOS_5_CONTEXT_TOKENS,
  ANTHROPIC_VERTEX_CONTEXT_1M_TOKENS,
  resolveAnthropicFixedContextWindow,
  resolveContextTokensForModelFromCache,
} from "./context-resolution.js";

const none = () => undefined;

describe("resolveAnthropicFixedContextWindow", () => {
  it("returns the 1M contract for GA 1M anthropic models", () => {
    expect(resolveAnthropicFixedContextWindow("anthropic", "claude-opus-4-6")).toBe(
      ANTHROPIC_CONTEXT_1M_TOKENS,
    );
    expect(resolveAnthropicFixedContextWindow("anthropic", "claude-sonnet-4.6")).toBe(
      ANTHROPIC_CONTEXT_1M_TOKENS,
    );
    expect(resolveAnthropicFixedContextWindow("claude-cli", "claude-opus-4-7")).toBe(
      ANTHROPIC_CONTEXT_1M_TOKENS,
    );
  });

  it("uses the smaller vertex contract for anthropic-vertex", () => {
    expect(resolveAnthropicFixedContextWindow("anthropic-vertex", "claude-opus-4-8")).toBe(
      ANTHROPIC_VERTEX_CONTEXT_1M_TOKENS,
    );
  });

  it("strips a provider prefix and is case-insensitive on the model id", () => {
    expect(resolveAnthropicFixedContextWindow("anthropic", "anthropic/Claude-Opus-4-6")).toBe(
      ANTHROPIC_CONTEXT_1M_TOKENS,
    );
  });

  it("returns the fable and mythos contracts only for anthropic and vertex", () => {
    expect(resolveAnthropicFixedContextWindow("anthropic", "claude-fable-5")).toBe(
      ANTHROPIC_FABLE_CONTEXT_TOKENS,
    );
    expect(resolveAnthropicFixedContextWindow("anthropic-vertex", "claude-mythos-5-20260101")).toBe(
      ANTHROPIC_MYTHOS_5_CONTEXT_TOKENS,
    );
    expect(resolveAnthropicFixedContextWindow("claude-cli", "claude-fable-5")).toBeUndefined();
  });

  it("does not match a longer alphanumeric suffix on fable/mythos ids", () => {
    expect(resolveAnthropicFixedContextWindow("anthropic", "claude-fable-5x")).toBeUndefined();
  });

  it("returns undefined for non-anthropic providers and unlisted models", () => {
    expect(resolveAnthropicFixedContextWindow("openai", "claude-opus-4-6")).toBeUndefined();
    expect(resolveAnthropicFixedContextWindow("anthropic", "claude-3-haiku")).toBeUndefined();
  });
});

function cfgWith(providers: Record<string, unknown>): OpenClawConfig {
  return { models: { providers } } as unknown as OpenClawConfig;
}

describe("resolveContextTokensForModelFromCache", () => {
  it("falls back to the override, then fallback, when nothing is cached", () => {
    expect(
      resolveContextTokensForModelFromCache(
        { model: "m", contextTokensOverride: 5000 },
        none,
        none,
      ),
    ).toBe(5000);
    expect(
      resolveContextTokensForModelFromCache(
        { model: "m", fallbackContextTokens: 7000 },
        none,
        none,
      ),
    ).toBe(7000);
    expect(resolveContextTokensForModelFromCache({ model: "m" }, none, none)).toBeUndefined();
  });

  it("ignores non-positive overrides", () => {
    expect(
      resolveContextTokensForModelFromCache(
        { model: "m", contextTokensOverride: 0, fallbackContextTokens: 9 },
        none,
        none,
      ),
    ).toBe(9);
  });

  it("caps a bare-model cache hit with the override (min wins)", () => {
    const lookup = (id?: string) => (id === "m" ? 8000 : undefined);
    expect(resolveContextTokensForModelFromCache({ model: "m" }, lookup, none)).toBe(8000);
    expect(
      resolveContextTokensForModelFromCache(
        { model: "m", contextTokensOverride: 4000 },
        lookup,
        none,
      ),
    ).toBe(4000);
    expect(
      resolveContextTokensForModelFromCache(
        { model: "m", contextTokensOverride: 9000 },
        lookup,
        none,
      ),
    ).toBe(8000);
  });

  it("uses the provider-scoped cache key when a provider is given", () => {
    const key = providerContextTokenCacheKey("openai", "gpt-x");
    const lookup = (id?: string) => (id === key ? 64000 : undefined);
    expect(
      resolveContextTokensForModelFromCache({ provider: "openai", model: "gpt-x" }, lookup, none),
    ).toBe(64000);
  });

  it("uses the raw cache key for a provider/model ref without an explicit provider", () => {
    const lookup = (id?: string) => (id === "openai/gpt-x" ? 1234 : undefined);
    expect(resolveContextTokensForModelFromCache({ model: "openai/gpt-x" }, lookup, none)).toBe(
      1234,
    );
  });

  it("lets configured contextTokens beat the cache and still honor the override cap", () => {
    const cfg = cfgWith({ acme: { models: [{ id: "big", contextTokens: 50000 }] } });
    const lookup = () => 10000;
    expect(
      resolveContextTokensForModelFromCache(
        { cfg, provider: "acme", model: "big" },
        lookup,
        lookup,
      ),
    ).toBe(50000);
    expect(
      resolveContextTokensForModelFromCache(
        { cfg, provider: "acme", model: "big", contextTokensOverride: 20000 },
        lookup,
        lookup,
      ),
    ).toBe(20000);
  });

  it("caps a configured contextWindow by the runtime cache when no fixed contract applies", () => {
    const cfg = cfgWith({ acme: { models: [{ id: "m1", contextWindow: 200000 }] } });
    const key = providerContextTokenCacheKey("acme", "m1");
    const lookup = (id?: string) => (id === key ? 32000 : undefined);
    expect(
      resolveContextTokensForModelFromCache({ cfg, provider: "acme", model: "m1" }, lookup, none),
    ).toBe(32000);
  });

  it("applies the fixed anthropic contract when the config only has a defaulted window", () => {
    const cfg = cfgWith({
      anthropic: { models: [{ id: "claude-opus-4-6", contextWindow: 200000 }] },
    });
    const sourceCfg = cfgWith({ anthropic: { models: [{ id: "claude-opus-4-6" }] } });
    expect(
      resolveContextTokensForModelFromCache(
        { cfg, sourceCfg, provider: "anthropic", model: "claude-opus-4-6" },
        none,
        none,
      ),
    ).toBe(ANTHROPIC_CONTEXT_1M_TOKENS);
  });

  it("lets an authored contextWindow lower the fixed anthropic contract", () => {
    const cfg = cfgWith({
      anthropic: { models: [{ id: "claude-opus-4-6", contextWindow: 200000 }] },
    });
    expect(
      resolveContextTokensForModelFromCache(
        { cfg, sourceCfg: cfg, provider: "anthropic", model: "claude-opus-4-6" },
        none,
        none,
      ),
    ).toBe(200000);
  });

  it("returns the fixed anthropic contract with no config or cache data", () => {
    expect(
      resolveContextTokensForModelFromCache(
        { provider: "anthropic", model: "claude-sonnet-4-6" },
        none,
        none,
      ),
    ).toBe(ANTHROPIC_CONTEXT_1M_TOKENS);
  });

  it("does not let an ambiguous slash id lower an override via the raw cache", () => {
    const lookup = (id?: string) => (id === "vendor/model" ? 1000 : undefined);
    expect(
      resolveContextTokensForModelFromCache(
        { provider: "acme", model: "vendor/model", contextTokensOverride: 5000 },
        lookup,
        none,
      ),
    ).toBe(5000);
  });
});
