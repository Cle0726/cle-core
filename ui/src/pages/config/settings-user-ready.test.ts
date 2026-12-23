import { describe, expect, it, vi } from "vitest";
import { createSettingsUserReady } from "./settings-user-ready.ts";
import * as rules from "./user-settings-rules.ts";

describe("settings user shell readiness", () => {
  it("publishes the exact frozen read-only legacy settings helper surface without setting legacy ownership", () => {
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(doc, "readyState", { value: "interactive", configurable: true });
    const target: Record<string, unknown> = {};
    const ready = createSettingsUserReady();
    ready.install(doc, target);
    expect(target["__laolaoUserSettings"]).toBeUndefined();
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    const expected = {
      presetMap: rules.PRESET_MAP,
      presetCards: rules.PRESET_CARDS,
      matchingPreset: rules.matchingPreset,
      permissionValues: rules.permissionValues,
      hasScopedToolOverrides: rules.hasScopedToolOverrides,
      remoteAccessEnabled: rules.remoteAccessEnabled,
      authMode: rules.authMode,
      configFromSnapshot: rules.configFromSnapshot,
      presetChanges: rules.presetChanges,
      thinkingValue: rules.thinkingValue,
      thinkingChanges: rules.thinkingChanges,
      fastModeValue: rules.fastModeValue,
      fastModeChanges: rules.fastModeChanges,
      guardPresentation: rules.guardPresentation,
      kernelCredit: rules.kernelCredit,
    };
    const compat = target["__laolaoUserSettings"] as typeof expected;
    expect(compat).toEqual(expected);
    expect(Object.isFrozen(compat)).toBe(true);
    expect(compat.kernelCredit("2027.1.2")).toBe("C.le. 内核 2027.1.2");
    expect(compat.configFromSnapshot({ resolved: { synthetic: true } })).toEqual({
      synthetic: true,
    });
    expect(
      compat.matchingPreset({
        tools: { profile: "minimal", exec: { security: "deny" } },
        browser: { enabled: false },
      }),
    ).toBe("chat");
    expect(target["__laolaoUserSettingsPageLoaded"]).toBeUndefined();
  });

  it("waits for deferred legacy ownership, never overwrites a legacy alias, and installs immediately once complete", () => {
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(doc, "readyState", { value: "interactive", configurable: true });
    const target: Record<string, unknown> = {};
    createSettingsUserReady().install(doc, target);
    const legacy = Object.freeze({ legacy: true });
    target["__laolaoUserSettingsPageLoaded"] = true;
    target["__laolaoUserSettings"] = legacy;
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(target["__laolaoUserSettings"]).toBe(legacy);
    const blocked = { __laolaoUserSettingsPageLoaded: true };
    Object.defineProperty(doc, "readyState", { value: "complete", configurable: true });
    createSettingsUserReady().install(doc, blocked);
    expect(blocked).toEqual({ __laolaoUserSettingsPageLoaded: true });
    const late: Record<string, unknown> = {};
    createSettingsUserReady().install(doc, late);
    expect(late["__laolaoUserSettings"]).toBeDefined();
    expect(late["__laolaoUserSettingsPageLoaded"]).toBeUndefined();
    const prior = { __laolaoUserSettings: legacy };
    createSettingsUserReady().install(doc, prior);
    expect(prior["__laolaoUserSettings"]).toBe(legacy);
  });

  it("refreshes each still-mounted page once, without taking over the legacy flag", () => {
    const ready = createSettingsUserReady();
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(doc, "readyState", { value: "interactive", configurable: true });
    const active = vi.fn();
    const detached = vi.fn();
    ready.observe(active);
    ready.observe(detached)();
    ready.install(doc);
    ready.install(doc);
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(active).toHaveBeenCalledTimes(1);
    expect(detached).not.toHaveBeenCalled();
    const late = vi.fn();
    ready.observe(late);
    expect(late).not.toHaveBeenCalled();
  });
});
