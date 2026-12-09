import path from "node:path";
import { describe, expect, it } from "vitest";
import { registerResolvedAgentDir, resolveRegisteredAgentIdForDir } from "./agent-dir-registry.js";

const env = { HOME: "/home/registry-test" } as NodeJS.ProcessEnv;

describe("agent-dir-registry", () => {
  it("returns undefined for an unregistered directory", () => {
    expect(resolveRegisteredAgentIdForDir("/tmp/never-registered-dir", env)).toBeUndefined();
  });

  it("resolves a registered directory back to its normalized agent id", () => {
    registerResolvedAgentDir({ agentId: "Main", agentDir: "/tmp/reg/main", env });
    expect(resolveRegisteredAgentIdForDir("/tmp/reg/main", env)).toBe("main");
  });

  it("matches equivalent paths after normalization", () => {
    registerResolvedAgentDir({ agentId: "ops", agentDir: "/tmp/reg/ops", env });
    expect(resolveRegisteredAgentIdForDir("/tmp/reg/x/../ops", env)).toBe("ops");
    expect(resolveRegisteredAgentIdForDir(path.join("/tmp/reg", "ops", "/"), env)).toBe("ops");
  });

  it("overwrites the id when the same directory is registered again", () => {
    registerResolvedAgentDir({ agentId: "first", agentDir: "/tmp/reg/shared", env });
    registerResolvedAgentDir({ agentId: "second", agentDir: "/tmp/reg/shared", env });
    expect(resolveRegisteredAgentIdForDir("/tmp/reg/shared", env)).toBe("second");
  });
});
