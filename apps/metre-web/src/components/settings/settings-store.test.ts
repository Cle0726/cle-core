import { describe, expect, it } from "vitest";
import {
  DEFAULT_METRE_SETTINGS,
  isSendKeyPreference,
  parseMetreSettings,
  revertToLegacyInterface,
  serializeMetreSettings,
  withHighContrast,
  withNewMetreWebEnabled,
  withReducedMotion,
  withSendKey,
} from "./settings-store.ts";

describe("isSendKeyPreference", () => {
  it("accepts only the two known send-key values", () => {
    expect(isSendKeyPreference("enter")).toBe(true);
    expect(isSendKeyPreference("modifier-enter")).toBe(true);
    expect(isSendKeyPreference("ctrl-enter")).toBe(false);
    expect(isSendKeyPreference(undefined)).toBe(false);
  });
});

describe("parseMetreSettings", () => {
  it("returns the strict defaults for non-object input", () => {
    expect(parseMetreSettings(null)).toEqual(DEFAULT_METRE_SETTINGS);
    expect(parseMetreSettings(undefined)).toEqual(DEFAULT_METRE_SETTINGS);
    expect(parseMetreSettings("garbage")).toEqual(DEFAULT_METRE_SETTINGS);
    expect(parseMetreSettings(42)).toEqual(DEFAULT_METRE_SETTINGS);
  });

  it("round-trips a well-formed payload", () => {
    const parsed = parseMetreSettings({
      sendKey: "modifier-enter",
      highContrast: true,
      reducedMotion: true,
      newMetreWebEnabled: true,
    });
    expect(parsed).toEqual({
      sendKey: "modifier-enter",
      highContrast: true,
      reducedMotion: true,
      newMetreWebEnabled: true,
    });
  });

  it("falls back field-by-field on malformed values", () => {
    const parsed = parseMetreSettings({
      sendKey: "nope",
      highContrast: "yes",
      reducedMotion: 1,
    });
    expect(parsed).toEqual(DEFAULT_METRE_SETTINGS);
  });

  it("never lets a truthy-but-non-boolean value turn the grayscale switch on", () => {
    expect(parseMetreSettings({ newMetreWebEnabled: "true" }).newMetreWebEnabled).toBe(false);
    expect(parseMetreSettings({ newMetreWebEnabled: 1 }).newMetreWebEnabled).toBe(false);
    expect(parseMetreSettings({ newMetreWebEnabled: "on" }).newMetreWebEnabled).toBe(false);
    expect(parseMetreSettings({}).newMetreWebEnabled).toBe(false);
  });

  it("only an exact boolean true turns the grayscale switch on", () => {
    expect(parseMetreSettings({ newMetreWebEnabled: true }).newMetreWebEnabled).toBe(true);
  });
});

describe("DEFAULT_METRE_SETTINGS", () => {
  it("defaults the new-Metre-web switch to off", () => {
    expect(DEFAULT_METRE_SETTINGS.newMetreWebEnabled).toBe(false);
  });
});

describe("with* updaters", () => {
  it("update exactly one field and leave the rest untouched", () => {
    const base = DEFAULT_METRE_SETTINGS;
    expect(withSendKey(base, "modifier-enter")).toEqual({
      ...base,
      sendKey: "modifier-enter",
    });
    expect(withHighContrast(base, true)).toEqual({ ...base, highContrast: true });
    expect(withReducedMotion(base, true)).toEqual({ ...base, reducedMotion: true });
    expect(withNewMetreWebEnabled(base, true)).toEqual({ ...base, newMetreWebEnabled: true });
  });

  it("do not mutate the input state", () => {
    const base = DEFAULT_METRE_SETTINGS;
    withSendKey(base, "modifier-enter");
    expect(base).toEqual(DEFAULT_METRE_SETTINGS);
  });
});

describe("revertToLegacyInterface", () => {
  it("turns the grayscale switch off without touching other preferences", () => {
    const customized = {
      sendKey: "modifier-enter" as const,
      highContrast: true,
      reducedMotion: true,
      newMetreWebEnabled: true,
    };
    expect(revertToLegacyInterface(customized)).toEqual({
      ...customized,
      newMetreWebEnabled: false,
    });
  });

  it("is a no-op when already off", () => {
    expect(revertToLegacyInterface(DEFAULT_METRE_SETTINGS)).toEqual(DEFAULT_METRE_SETTINGS);
  });
});

describe("serializeMetreSettings", () => {
  it("round-trips through parseMetreSettings", () => {
    const state = withNewMetreWebEnabled(withHighContrast(DEFAULT_METRE_SETTINGS, true), true);
    const serialized = serializeMetreSettings(state);
    expect(parseMetreSettings(JSON.parse(serialized))).toEqual(state);
  });
});
