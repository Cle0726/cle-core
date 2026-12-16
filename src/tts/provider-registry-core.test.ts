// TTS provider registry core tests cover alias lookup and ID canonicalization.
import { describe, expect, it, vi } from "vitest";
import type { SpeechProviderPlugin } from "../plugins/types.js";
import {
  createSpeechProviderRegistry,
  normalizeSpeechProviderId,
} from "./provider-registry-core.js";

function provider(id: string, aliases?: string[]): SpeechProviderPlugin {
  return { id, aliases } as unknown as SpeechProviderPlugin;
}

function makeRegistry(providers: SpeechProviderPlugin[]) {
  const getProvider = vi.fn((id: string) => providers.find((p) => p.id === id));
  const listProviders = vi.fn(() => providers);
  return { registry: createSpeechProviderRegistry({ getProvider, listProviders }), getProvider };
}

describe("normalizeSpeechProviderId", () => {
  it("returns undefined for empty input", () => {
    expect(normalizeSpeechProviderId(undefined)).toBeUndefined();
    expect(normalizeSpeechProviderId("  ")).toBeUndefined();
  });

  it("trims and lowercases ids", () => {
    expect(normalizeSpeechProviderId(" OpenAI ")).toBe("openai");
  });
});

describe("createSpeechProviderRegistry", () => {
  const openai = provider("openai", ["oai"]);
  const eleven = provider("elevenlabs");

  it("lists canonical providers once each", () => {
    const { registry } = makeRegistry([openai, eleven]);
    expect(registry.listSpeechProviders()).toEqual([openai, eleven]);
  });

  it("resolves providers directly and via alias", () => {
    const { registry } = makeRegistry([openai, eleven]);
    expect(registry.getSpeechProvider("OpenAI")).toBe(openai);
    expect(registry.getSpeechProvider("oai")).toBe(openai);
    expect(registry.getSpeechProvider("missing")).toBeUndefined();
  });

  it("returns undefined for empty provider ids without calling the resolver", () => {
    const { registry, getProvider } = makeRegistry([openai]);
    expect(registry.getSpeechProvider(undefined)).toBeUndefined();
    expect(registry.getSpeechProvider("")).toBeUndefined();
    expect(getProvider).not.toHaveBeenCalled();
  });

  it("canonicalizes aliases and falls back to the normalized id", () => {
    const { registry } = makeRegistry([openai]);
    expect(registry.canonicalizeSpeechProviderId("OAI")).toBe("openai");
    expect(registry.canonicalizeSpeechProviderId(" Unknown ")).toBe("unknown");
    expect(registry.canonicalizeSpeechProviderId(undefined)).toBeUndefined();
  });
});
