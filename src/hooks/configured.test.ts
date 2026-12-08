// Configured hook tests cover detection of loadable internal hooks.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { hasConfiguredInternalHooks } from "./configured.js";

function cfg(internal?: unknown): OpenClawConfig {
  return { hooks: internal === undefined ? undefined : { internal } } as unknown as OpenClawConfig;
}

describe("hasConfiguredInternalHooks", () => {
  it("is false without hooks.internal", () => {
    expect(hasConfiguredInternalHooks({} as OpenClawConfig)).toBe(false);
    expect(hasConfiguredInternalHooks(cfg())).toBe(false);
  });

  it("respects the explicit enabled flag", () => {
    expect(hasConfiguredInternalHooks(cfg({ enabled: false, entries: { a: {} } }))).toBe(false);
    expect(hasConfiguredInternalHooks(cfg({ enabled: true }))).toBe(true);
  });

  it("detects enabled entries but ignores all-disabled entries", () => {
    expect(hasConfiguredInternalHooks(cfg({ entries: { a: { enabled: false } } }))).toBe(false);
    expect(hasConfiguredInternalHooks(cfg({ entries: { a: { enabled: false }, b: {} } }))).toBe(
      true,
    );
  });

  it("detects non-blank extraDirs", () => {
    expect(hasConfiguredInternalHooks(cfg({ load: { extraDirs: ["  "] } }))).toBe(false);
    expect(hasConfiguredInternalHooks(cfg({ load: { extraDirs: ["/x"] } }))).toBe(true);
  });

  it("detects install records", () => {
    expect(hasConfiguredInternalHooks(cfg({ installs: {} }))).toBe(false);
    expect(hasConfiguredInternalHooks(cfg({ installs: { a: { source: "npm" } } }))).toBe(true);
  });

  it("detects legacy handlers", () => {
    expect(hasConfiguredInternalHooks(cfg({ handlers: [{ event: "e", module: "./m.js" }] }))).toBe(
      true,
    );
  });
});
