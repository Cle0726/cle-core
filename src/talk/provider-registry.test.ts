// Talk provider registry tests cover id normalization, alias lookup and canonicalization.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import type { RealtimeVoiceProviderPlugin } from "../plugins/types.js";

const resolveProvidersMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown[]>(() => []));
const resolveProviderMock = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => unknown>(() => undefined),
);
vi.mock("../plugins/capability-provider-runtime.js", () => ({
  resolvePluginCapabilityProviders: resolveProvidersMock,
  resolvePluginCapabilityProvider: resolveProviderMock,
}));

import {
  canonicalizeRealtimeVoiceProviderId,
  getRealtimeVoiceProvider,
  listRealtimeVoiceProviders,
  normalizeRealtimeVoiceProviderId,
} from "./provider-registry.js";

function createProvider(id: string, aliases?: string[]): RealtimeVoiceProviderPlugin {
  return { id, label: id, aliases } as unknown as RealtimeVoiceProviderPlugin;
}

describe("talk provider registry", () => {
  beforeEach(() => {
    resolveProvidersMock.mockReset();
    resolveProvidersMock.mockReturnValue([]);
    resolveProviderMock.mockReset();
    resolveProviderMock.mockReturnValue(undefined);
  });

  it("normalizes provider ids to trimmed lowercase and rejects blank or blocked keys", () => {
    expect(normalizeRealtimeVoiceProviderId("  OpenAI ")).toBe("openai");
    expect(normalizeRealtimeVoiceProviderId(undefined)).toBeUndefined();
    expect(normalizeRealtimeVoiceProviderId("   ")).toBeUndefined();
    expect(normalizeRealtimeVoiceProviderId("__proto__")).toBeUndefined();
  });

  it("lists canonical providers in registry order", () => {
    const a = createProvider("alpha");
    const b = createProvider("beta", ["b"]);
    resolveProvidersMock.mockReturnValue([a, b]);
    const cfg = {} as OpenClawConfig;
    expect(listRealtimeVoiceProviders(cfg)).toEqual([a, b]);
    expect(resolveProvidersMock).toHaveBeenCalledWith({ key: "realtimeVoiceProviders", cfg });
  });

  it("returns undefined for missing ids without querying the runtime", () => {
    expect(getRealtimeVoiceProvider(undefined)).toBeUndefined();
    expect(getRealtimeVoiceProvider("  ")).toBeUndefined();
    expect(resolveProviderMock).not.toHaveBeenCalled();
  });

  it("prefers the direct capability provider lookup", () => {
    const direct = createProvider("alpha");
    resolveProviderMock.mockReturnValue(direct);
    const cfg = {} as OpenClawConfig;
    expect(getRealtimeVoiceProvider("Alpha", cfg)).toBe(direct);
    expect(resolveProviderMock).toHaveBeenCalledWith({
      key: "realtimeVoiceProviders",
      providerId: "alpha",
      cfg,
    });
    expect(resolveProvidersMock).not.toHaveBeenCalled();
  });

  it("falls back to alias lookup when the direct lookup misses", () => {
    const beta = createProvider("beta", ["Bee"]);
    resolveProvidersMock.mockReturnValue([beta]);
    expect(getRealtimeVoiceProvider("bee")).toBe(beta);
    expect(getRealtimeVoiceProvider("nope")).toBeUndefined();
  });

  it("canonicalizes aliases and keeps unknown ids normalized", () => {
    const beta = createProvider("beta", ["bee"]);
    resolveProvidersMock.mockReturnValue([beta]);
    expect(canonicalizeRealtimeVoiceProviderId("BEE")).toBe("beta");
    expect(canonicalizeRealtimeVoiceProviderId(" Unknown ")).toBe("unknown");
    expect(canonicalizeRealtimeVoiceProviderId(undefined)).toBeUndefined();
  });
});
