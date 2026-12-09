// Tests that the package entry point exposes its public runtime API.
import { describe, expect, it } from "vitest";
import * as api from "./index.js";
import { DSH_PIN } from "./pin.js";

describe("dsh-compat public entry", () => {
  it.each([
    "DSH_PIN",
    "ALLOWED_SERVICES",
    "DEFAULT_DENIED_AGENTS",
    "categorizeService",
    "isAgentAllowed",
    "inspectPluginPackage",
    "requiredPermissionKinds",
    "PERMISSION_KINDS",
    "PERMISSION_LABEL",
    "SHIMMED_MODULES",
    "parseSource",
    "describeResolved",
    "SourceError",
    "CommunityPluginManager",
    "CommunityPluginError",
    "pluginIdFromPackageName",
    "loadPlugin",
    "PluginRefusedError",
    "CommunityPluginHost",
    "formatInstallPreview",
    "formatToolCatalog",
    "searchMarketPlugins",
    "VETTED_ENTRIES",
  ])("exports %s", (name) => {
    expect((api as Record<string, unknown>)[name]).toBeDefined();
  });

  it("re-exports the same pin object", () => {
    expect(api.DSH_PIN).toBe(DSH_PIN);
  });
});
