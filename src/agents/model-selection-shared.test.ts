/** Tests pure helpers of shared model selection: selection normalization, wildcard keys, allowlist matching and catalog dedupe. */
import { describe, expect, it } from "vitest";
import type { ModelCatalogEntry } from "./model-catalog.types.js";
import {
  dedupeModelCatalogEntries,
  isModelKeyAllowedBySet,
  normalizeModelSelection,
  providerWildcardModelKey,
} from "./model-selection-shared.js";

describe("normalizeModelSelection", () => {
  it("trims string values and drops blanks", () => {
    expect(normalizeModelSelection("  openai/gpt-5  ")).toBe("openai/gpt-5");
    expect(normalizeModelSelection("   ")).toBeUndefined();
    expect(normalizeModelSelection("")).toBeUndefined();
  });

  it("reads and trims the primary field of object values", () => {
    expect(normalizeModelSelection({ primary: " a/b " })).toBe("a/b");
    expect(normalizeModelSelection({ primary: "  " })).toBeUndefined();
    expect(normalizeModelSelection({ primary: 5 })).toBeUndefined();
    expect(normalizeModelSelection({})).toBeUndefined();
  });

  it("rejects non-string, non-object values", () => {
    expect(normalizeModelSelection(undefined)).toBeUndefined();
    expect(normalizeModelSelection(null)).toBeUndefined();
    expect(normalizeModelSelection(42)).toBeUndefined();
  });
});

describe("providerWildcardModelKey", () => {
  it("builds a normalized provider/* key", () => {
    expect(providerWildcardModelKey("OpenAI")).toBe("openai/*");
    expect(providerWildcardModelKey("  anthropic ")).toBe("anthropic/*");
  });
});

describe("isModelKeyAllowedBySet", () => {
  it("allows exact matches", () => {
    expect(isModelKeyAllowedBySet(new Set(["openai/gpt-5"]), "openai/gpt-5")).toBe(true);
    expect(isModelKeyAllowedBySet(new Set(["openai/gpt-5"]), "openai/gpt-4")).toBe(false);
  });

  it("allows any model under a provider wildcard", () => {
    const allowed = new Set(["openai/*"]);
    expect(isModelKeyAllowedBySet(allowed, "openai/gpt-5")).toBe(true);
    expect(isModelKeyAllowedBySet(allowed, "anthropic/claude")).toBe(false);
  });

  it("does not apply wildcards to keys without a provider separator", () => {
    expect(isModelKeyAllowedBySet(new Set(["openai/*"]), "gpt-5")).toBe(false);
    expect(isModelKeyAllowedBySet(new Set(["openai/*"]), "/gpt-5")).toBe(false);
  });
});

describe("dedupeModelCatalogEntries", () => {
  const entry = (provider: string, id: string, name: string): ModelCatalogEntry => ({
    provider,
    id,
    name,
  });

  it("keeps the first occurrence of each provider/id pair in order", () => {
    const result = dedupeModelCatalogEntries([
      entry("openai", "gpt-5", "first"),
      entry("anthropic", "claude", "c"),
      entry("openai", "gpt-5", "second"),
    ]);
    expect(result.map((e) => e.name)).toEqual(["first", "c"]);
  });

  it("returns an empty list for empty input", () => {
    expect(dedupeModelCatalogEntries([])).toEqual([]);
  });
});
