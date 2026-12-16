// Web search runtime export tests cover provider listing, configured checks, and provider id resolution.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../config/config.js";
import type { PluginWebSearchProviderEntry } from "../plugins/web-provider-types.js";
import { createWebSearchTestProvider } from "../test-utils/web-provider-runtime.test-helpers.js";

const { resolvePluginWebSearchProvidersMock, resolveRuntimeWebSearchProvidersMock } = vi.hoisted(
  () => ({
    resolvePluginWebSearchProvidersMock: vi.fn(
      (_params?: { config?: OpenClawConfig }): PluginWebSearchProviderEntry[] => [],
    ),
    resolveRuntimeWebSearchProvidersMock: vi.fn(
      (_params?: { config?: OpenClawConfig }): PluginWebSearchProviderEntry[] => [],
    ),
  }),
);

vi.mock("../plugins/web-search-providers.runtime.js", () => ({
  resolvePluginWebSearchProviders: resolvePluginWebSearchProvidersMock,
  resolveRuntimeWebSearchProviders: resolveRuntimeWebSearchProvidersMock,
}));

function makeProvider(
  id: string,
  overrides: Partial<Parameters<typeof createWebSearchTestProvider>[0]> = {},
): PluginWebSearchProviderEntry {
  return createWebSearchTestProvider({
    pluginId: id,
    id,
    credentialPath: `tools.web.search.${id}.credential`,
    autoDetectOrder: 1,
    ...overrides,
  });
}

function configWithSearchProvider(provider: string): OpenClawConfig {
  return { tools: { web: { search: { provider } } } } as OpenClawConfig;
}

describe("web search runtime exports", () => {
  let listWebSearchProviders: typeof import("./runtime.js").listWebSearchProviders;
  let listConfiguredWebSearchProviders: typeof import("./runtime.js").listConfiguredWebSearchProviders;
  let isWebSearchProviderConfigured: typeof import("./runtime.js").isWebSearchProviderConfigured;
  let resolveWebSearchProviderId: typeof import("./runtime.js").resolveWebSearchProviderId;

  beforeAll(async () => {
    ({
      listWebSearchProviders,
      listConfiguredWebSearchProviders,
      isWebSearchProviderConfigured,
      resolveWebSearchProviderId,
    } = await import("./runtime.js"));
  });

  beforeEach(() => {
    resolvePluginWebSearchProvidersMock.mockReset();
    resolveRuntimeWebSearchProvidersMock.mockReset();
    resolvePluginWebSearchProvidersMock.mockReturnValue([]);
    resolveRuntimeWebSearchProvidersMock.mockReturnValue([]);
  });

  it("lists runtime providers through the runtime resolver only", () => {
    const runtimeProvider = makeProvider("runtime-one");
    resolveRuntimeWebSearchProvidersMock.mockReturnValue([runtimeProvider]);

    expect(listWebSearchProviders()).toEqual([runtimeProvider]);
    expect(resolveRuntimeWebSearchProvidersMock).toHaveBeenCalledTimes(1);
    expect(resolvePluginWebSearchProvidersMock).not.toHaveBeenCalled();
  });

  it("lists configured providers through the plugin resolver only", () => {
    const pluginProvider = makeProvider("plugin-one");
    resolvePluginWebSearchProvidersMock.mockReturnValue([pluginProvider]);

    expect(listConfiguredWebSearchProviders()).toEqual([pluginProvider]);
    expect(resolvePluginWebSearchProvidersMock).toHaveBeenCalledTimes(1);
    expect(resolveRuntimeWebSearchProvidersMock).not.toHaveBeenCalled();
  });

  it("forwards the caller config to the resolvers", () => {
    const config = configWithSearchProvider("anything");
    listWebSearchProviders({ config });
    listConfiguredWebSearchProviders({ config });

    expect(resolveRuntimeWebSearchProvidersMock.mock.calls[0]?.[0]?.config).toBeDefined();
    expect(resolvePluginWebSearchProvidersMock.mock.calls[0]?.[0]?.config).toBeDefined();
  });

  it("reports a provider as configured only when a credential value resolves", () => {
    const withCredential = makeProvider("with", {
      getConfiguredCredentialValue: () => "secret",
    });
    const withoutCredential = makeProvider("without", {
      getConfiguredCredentialValue: () => undefined,
    });

    expect(isWebSearchProviderConfigured({ provider: withCredential })).toBe(true);
    expect(isWebSearchProviderConfigured({ provider: withoutCredential })).toBe(false);
  });

  it("returns an explicitly configured provider id when it is registered", () => {
    const providers = [makeProvider("alpha"), makeProvider("beta")];
    expect(
      resolveWebSearchProviderId({
        config: configWithSearchProvider("beta"),
        providers,
      }),
    ).toBe("beta");
  });

  it("normalizes the configured provider id before matching", () => {
    const providers = [makeProvider("alpha"), makeProvider("beta")];
    expect(
      resolveWebSearchProviderId({
        config: configWithSearchProvider("  BETA "),
        providers,
      }),
    ).toBe("beta");
  });

  it("prefers an explicit search override over the config provider", () => {
    const providers = [makeProvider("alpha"), makeProvider("beta")];
    expect(
      resolveWebSearchProviderId({
        config: configWithSearchProvider("alpha"),
        search: { provider: "beta" } as never,
        providers,
      }),
    ).toBe("beta");
  });

  it("auto-detects the lowest autoDetectOrder provider that has a credential", () => {
    const providers = [
      makeProvider("late", { autoDetectOrder: 5, getConfiguredCredentialValue: () => "k" }),
      makeProvider("early", { autoDetectOrder: 1, getConfiguredCredentialValue: () => "k" }),
      makeProvider("nocred", { autoDetectOrder: 0, getConfiguredCredentialValue: () => undefined }),
    ];
    expect(resolveWebSearchProviderId({ providers })).toBe("early");
  });

  it("returns an empty id when nothing is configured or detectable", () => {
    const providers = [makeProvider("nocred", { getConfiguredCredentialValue: () => undefined })];
    expect(resolveWebSearchProviderId({ providers })).toBe("");
    expect(resolveWebSearchProviderId({ providers: [] })).toBe("");
  });

  it("returns an empty id when the configured provider is unknown", () => {
    const providers = [makeProvider("alpha", { getConfiguredCredentialValue: () => "k" })];
    expect(
      resolveWebSearchProviderId({
        config: configWithSearchProvider("missing"),
        providers,
      }),
    ).toBe("");
  });

  it("falls back to the plugin resolver when no providers are passed", () => {
    resolvePluginWebSearchProvidersMock.mockReturnValue([
      makeProvider("from-plugins", { getConfiguredCredentialValue: () => "k" }),
    ]);
    expect(resolveWebSearchProviderId({})).toBe("from-plugins");
    expect(resolvePluginWebSearchProvidersMock).toHaveBeenCalledTimes(1);
  });
});
