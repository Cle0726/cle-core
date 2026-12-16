// Tests transcript provider registry lookup (direct resolution first, alias fallback).
import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveProvidersMock = vi.hoisted(() => vi.fn());
const resolveProviderMock = vi.hoisted(() => vi.fn());
vi.mock("../plugins/capability-provider-runtime.js", () => ({
  resolvePluginCapabilityProviders: resolveProvidersMock,
  resolvePluginCapabilityProvider: resolveProviderMock,
}));

import {
  getTranscriptSourceProvider,
  listTranscriptSourceProviders,
  normalizeTranscriptSourceProviderId,
} from "./provider-registry.js";

const alpha = { id: "Alpha", aliases: ["AL", "first"], name: "Alpha", sourceKinds: [] } as never;
const beta = { id: "beta", name: "Beta", sourceKinds: [] } as never;

describe("transcript source provider registry", () => {
  beforeEach(() => {
    resolveProvidersMock.mockReset().mockReturnValue([alpha, beta]);
    resolveProviderMock.mockReset().mockReturnValue(undefined);
  });

  it("normalizes ids to lowercase and rejects blank or blocked keys", () => {
    expect(normalizeTranscriptSourceProviderId("  Zoom ")).toBe("zoom");
    expect(normalizeTranscriptSourceProviderId("   ")).toBeUndefined();
    expect(normalizeTranscriptSourceProviderId(undefined)).toBeUndefined();
    expect(normalizeTranscriptSourceProviderId("__proto__")).toBeUndefined();
  });

  it("lists canonical providers only (no alias duplicates)", () => {
    expect(listTranscriptSourceProviders()).toEqual([alpha, beta]);
    expect(resolveProvidersMock).toHaveBeenCalledWith({
      key: "transcriptSourceProviders",
      cfg: undefined,
    });
  });

  it("returns undefined for empty ids without querying plugins", () => {
    expect(getTranscriptSourceProvider(undefined)).toBeUndefined();
    expect(getTranscriptSourceProvider("  ")).toBeUndefined();
    expect(resolveProviderMock).not.toHaveBeenCalled();
  });

  it("prefers the direct plugin resolution over the map fallback", () => {
    const direct = { id: "alpha", name: "Direct", sourceKinds: [] } as never;
    resolveProviderMock.mockReturnValue(direct);
    const cfg = {} as never;
    expect(getTranscriptSourceProvider(" ALPHA ", cfg)).toBe(direct);
    expect(resolveProviderMock).toHaveBeenCalledWith({
      key: "transcriptSourceProviders",
      providerId: "alpha",
      cfg,
    });
  });

  it("falls back to canonical ids and aliases case-insensitively", () => {
    expect(getTranscriptSourceProvider("ALPHA")).toBe(alpha);
    expect(getTranscriptSourceProvider("al")).toBe(alpha);
    expect(getTranscriptSourceProvider("First")).toBe(alpha);
    expect(getTranscriptSourceProvider("beta")).toBe(beta);
    expect(getTranscriptSourceProvider("nope")).toBeUndefined();
  });
});
