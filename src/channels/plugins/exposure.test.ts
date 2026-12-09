// Exposure tests cover channel visibility resolution, including legacy metadata fallbacks.
import { describe, expect, it } from "vitest";
import {
  isChannelVisibleInConfiguredLists,
  isChannelVisibleInSetup,
  resolveChannelExposure,
} from "./exposure.js";

describe("resolveChannelExposure", () => {
  it("defaults every surface to visible", () => {
    expect(resolveChannelExposure({})).toEqual({ configured: true, setup: true, docs: true });
  });

  it("falls back to legacy showConfigured/showInSetup", () => {
    expect(resolveChannelExposure({ showConfigured: false, showInSetup: false })).toEqual({
      configured: false,
      setup: false,
      docs: true,
    });
  });

  it("prefers exposure over legacy fields", () => {
    expect(
      resolveChannelExposure({
        exposure: { configured: true, setup: true, docs: false },
        showConfigured: false,
        showInSetup: false,
      }),
    ).toEqual({ configured: true, setup: true, docs: false });
  });

  it("mixes explicit exposure with legacy fallback per field", () => {
    expect(resolveChannelExposure({ exposure: { setup: false }, showConfigured: false })).toEqual({
      configured: false,
      setup: false,
      docs: true,
    });
  });
});

describe("visibility helpers", () => {
  it("reports configured-list visibility", () => {
    expect(isChannelVisibleInConfiguredLists({})).toBe(true);
    expect(isChannelVisibleInConfiguredLists({ showConfigured: false })).toBe(false);
    expect(isChannelVisibleInConfiguredLists({ exposure: { configured: false } })).toBe(false);
  });

  it("reports setup visibility", () => {
    expect(isChannelVisibleInSetup({})).toBe(true);
    expect(isChannelVisibleInSetup({ showInSetup: false })).toBe(false);
    expect(isChannelVisibleInSetup({ exposure: { setup: false } })).toBe(false);
  });
});
