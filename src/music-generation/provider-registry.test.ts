// Tests music-generation provider registry aliases and plugin capability integration.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../config/types.js";
import type { MusicGenerationProviderPlugin } from "../plugins/types.js";

type ProviderRegistryModule = typeof import("./provider-registry.js");

const resolvePluginCapabilityProvidersMock = vi.hoisted(() =>
  vi.fn<(params: unknown) => MusicGenerationProviderPlugin[]>(() => []),
);
vi.mock("../plugins/capability-provider-runtime.js", () => ({
  resolvePluginCapabilityProviders: resolvePluginCapabilityProvidersMock,
}));

function createProvider(
  params: Pick<MusicGenerationProviderPlugin, "id"> & Partial<MusicGenerationProviderPlugin>,
): MusicGenerationProviderPlugin {
  return {
    label: params.id,
    capabilities: {},
    generateMusic: async () => ({
      tracks: [{ buffer: Buffer.from("audio"), mimeType: "audio/mpeg" }],
    }),
    ...params,
  };
}

async function loadProviderRegistry(): Promise<ProviderRegistryModule> {
  vi.resetModules();
  return import("./provider-registry.js");
}

describe("music-generation provider registry", () => {
  beforeEach(() => {
    vi.resetModules();
    resolvePluginCapabilityProvidersMock.mockReset();
    resolvePluginCapabilityProvidersMock.mockReturnValue([]);
  });

  it("delegates provider resolution to the capability provider boundary", async () => {
    const cfg = {} as OpenClawConfig;
    const { listMusicGenerationProviders } = await loadProviderRegistry();
    expect(listMusicGenerationProviders(cfg)).toEqual([]);
    expect(resolvePluginCapabilityProvidersMock).toHaveBeenCalledWith({
      key: "musicGenerationProviders",
      cfg,
    });
  });

  it("lists plugin providers and resolves them by id", async () => {
    const provider = createProvider({ id: "acme-music" });
    resolvePluginCapabilityProvidersMock.mockReturnValue([provider]);
    const registry = await loadProviderRegistry();
    expect(registry.listMusicGenerationProviders()).toEqual([provider]);
    expect(registry.getMusicGenerationProvider("acme-music")).toBe(provider);
  });

  it("resolves providers by alias and normalizes casing and whitespace", async () => {
    const provider = createProvider({ id: "acme-music", aliases: ["acme-song"] });
    resolvePluginCapabilityProvidersMock.mockReturnValue([provider]);
    const registry = await loadProviderRegistry();
    expect(registry.getMusicGenerationProvider("acme-song")).toBe(provider);
    expect(registry.getMusicGenerationProvider("  ACME-Music ")).toBe(provider);
  });

  it("returns undefined for missing, blank, or unknown provider ids", async () => {
    resolvePluginCapabilityProvidersMock.mockReturnValue([createProvider({ id: "acme-music" })]);
    const registry = await loadProviderRegistry();
    expect(registry.getMusicGenerationProvider(undefined)).toBeUndefined();
    expect(registry.getMusicGenerationProvider("   ")).toBeUndefined();
    expect(registry.getMusicGenerationProvider("other")).toBeUndefined();
  });

  it("does not resolve inherited object keys as providers", async () => {
    resolvePluginCapabilityProvidersMock.mockReturnValue([createProvider({ id: "acme-music" })]);
    const registry = await loadProviderRegistry();
    expect(registry.getMusicGenerationProvider("__proto__")).toBeUndefined();
    expect(registry.getMusicGenerationProvider("constructor")).toBeUndefined();
  });
});
