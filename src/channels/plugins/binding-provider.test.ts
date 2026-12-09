// Binding-provider tests cover configured-binding provider extraction from plugins.
import { describe, expect, it } from "vitest";
import { resolveChannelConfiguredBindingProvider } from "./binding-provider.js";
import type { ChannelConfiguredBindingProvider } from "./types.adapters.js";

describe("resolveChannelConfiguredBindingProvider", () => {
  it("returns undefined for null and undefined plugins", () => {
    expect(resolveChannelConfiguredBindingProvider(null)).toBeUndefined();
    expect(resolveChannelConfiguredBindingProvider(undefined)).toBeUndefined();
  });

  it("returns undefined when the plugin has no bindings", () => {
    expect(resolveChannelConfiguredBindingProvider({})).toBeUndefined();
  });

  it("returns the same provider reference exposed by the plugin", () => {
    const provider = { id: "stub" } as unknown as ChannelConfiguredBindingProvider;
    expect(resolveChannelConfiguredBindingProvider({ bindings: provider })).toBe(provider);
  });
});
