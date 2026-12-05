import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  validateCommunityPluginsCancelParams,
  validateCommunityPluginsConfirmParams,
  validateCommunityPluginsListParams,
  validateCommunityPluginsMarketSearchParams,
  validateCommunityPluginsPreviewParams,
  validateCommunityPluginsRemoveParams,
  validateCommunityPluginsSetAgentAccessParams,
  validateCommunityPluginsSetEnabledParams,
  validateCommunityPluginsStatusParams,
} from "../index.js";
import {
  CommunityPluginsConfirmResultSchema,
  CommunityPluginsListResultSchema,
  CommunityPluginsMarketSearchResultSchema,
  CommunityPluginsPreviewResultSchema,
  CommunityPluginsStatusResultSchema,
} from "./community-plugins.js";

describe("community plugin (dsh-compat) protocol schemas", () => {
  it("accepts the documented request payloads", () => {
    expect(validateCommunityPluginsStatusParams({})).toBe(true);
    expect(validateCommunityPluginsMarketSearchParams({})).toBe(true);
    expect(validateCommunityPluginsMarketSearchParams({ query: "secure audit", limit: 10 })).toBe(
      true,
    );
    expect(
      validateCommunityPluginsPreviewParams({ sourceSpec: "https://github.com/owner/repo" }),
    ).toBe(true);
    expect(
      validateCommunityPluginsConfirmParams({
        token: "abc123",
        acceptedPermissions: ["network", "filesystem"],
      }),
    ).toBe(true);
    expect(
      validateCommunityPluginsConfirmParams({ token: "abc123", acceptedPermissions: [] }),
    ).toBe(true);
    expect(validateCommunityPluginsCancelParams({ token: "abc123" })).toBe(true);
    expect(validateCommunityPluginsListParams({})).toBe(true);
    expect(
      validateCommunityPluginsSetEnabledParams({ id: "dsh-secure-audit", enabled: false }),
    ).toBe(true);
    expect(validateCommunityPluginsRemoveParams({ id: "dsh-secure-audit" })).toBe(true);
    expect(
      validateCommunityPluginsSetAgentAccessParams({
        id: "dsh-secure-audit",
        agentId: "metre",
        allowed: true,
      }),
    ).toBe(true);
  });

  it("rejects unknown fields and invalid permission kinds", () => {
    expect(validateCommunityPluginsStatusParams({ unexpected: true })).toBe(false);
    expect(validateCommunityPluginsPreviewParams({ sourceSpec: "" })).toBe(false);
    expect(validateCommunityPluginsPreviewParams({})).toBe(false);
    expect(
      validateCommunityPluginsConfirmParams({ token: "abc123", acceptedPermissions: ["bogus"] }),
    ).toBe(false);
    expect(validateCommunityPluginsMarketSearchParams({ limit: 0 })).toBe(false);
    expect(validateCommunityPluginsMarketSearchParams({ limit: 101 })).toBe(false);
    expect(validateCommunityPluginsSetEnabledParams({ id: "x" })).toBe(false);
  });

  it("checks result shapes match the documented gateway responses", () => {
    expect(
      Value.Check(CommunityPluginsStatusResultSchema, {
        enabled: true,
        allow: null,
        deny: ["dsh-purge"],
        installedCount: 3,
      }),
    ).toBe(true);

    expect(
      Value.Check(CommunityPluginsMarketSearchResultSchema, {
        results: [
          {
            sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit",
            owner: "PensiveFei",
            repo: "dsh-secure-audit",
            name: "dsh-secure-audit",
            stars: 86,
            compatible: true,
          },
          {
            sourceSpec: "https://github.com/kingcharleslzy-ai/dsh-purge",
            owner: "kingcharleslzy-ai",
            repo: "dsh-purge",
            name: "dsh-purge",
            stars: 12,
            compatible: false,
            incompatibleReason: "injects systemPrompt",
          },
        ],
      }),
    ).toBe(true);
    expect(
      Value.Check(CommunityPluginsMarketSearchResultSchema, { results: [], degraded: true }),
    ).toBe(true);

    expect(
      Value.Check(CommunityPluginsPreviewResultSchema, {
        token: "",
        id: "dsh-purge",
        sourceSpec: "https://github.com/kingcharleslzy-ai/dsh-purge",
        packageName: "dsh-purge",
        version: "1.0.0",
        description: "",
        license: "MIT",
        entry: "index.js",
        files: [],
        requiredServices: ["systemPrompt", "tools"],
        optionalServices: [],
        hostEvents: ["agent/pre-step"],
        permissions: { credentials: [], filesystem: [], network: [], exec: [] },
        requiredPermissions: [],
        tools: [],
        supported: false,
        refusals: ["需要宿主服务「systemPrompt」"],
        notes: [],
        alreadyInstalled: false,
        expiresAt: new Date(0).toISOString(),
      }),
    ).toBe(true);

    expect(
      Value.Check(CommunityPluginsConfirmResultSchema, {
        id: "dsh-secure-audit",
        packageName: "dsh-secure-audit",
        version: "1.0.0",
        description: "",
        license: "MIT",
        sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit",
        installedAt: new Date(0).toISOString(),
        enabled: true,
        acceptedPermissions: ["network"],
        allowAgents: [],
        tools: [],
      }),
    ).toBe(true);

    expect(
      Value.Check(CommunityPluginsListResultSchema, {
        plugins: [
          {
            id: "dsh-secure-audit",
            packageName: "dsh-secure-audit",
            version: "1.0.0",
            description: "",
            license: "MIT",
            sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit",
            installedAt: new Date(0).toISOString(),
            enabled: true,
            acceptedPermissions: ["network"],
            allowAgents: [],
            tools: [{ name: "security_scan_text", description: "scan" }],
            status: "ready",
          },
        ],
      }),
    ).toBe(true);
  });
});
