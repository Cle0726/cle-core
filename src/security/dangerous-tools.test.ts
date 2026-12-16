// Covers shared tool-risk constants used by gateway HTTP restrictions and audits.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GATEWAY_HTTP_TOOL_DENY,
  GATEWAY_OWNER_ONLY_CORE_TOOLS,
} from "./dangerous-tools.js";

describe("DEFAULT_GATEWAY_HTTP_TOOL_DENY", () => {
  it("has no duplicate entries", () => {
    expect(new Set(DEFAULT_GATEWAY_HTTP_TOOL_DENY).size).toBe(
      DEFAULT_GATEWAY_HTTP_TOOL_DENY.length,
    );
  });

  it("denies command execution and file mutation tools", () => {
    for (const tool of [
      "exec",
      "spawn",
      "shell",
      "fs_write",
      "fs_delete",
      "fs_move",
      "apply_patch",
    ]) {
      expect(DEFAULT_GATEWAY_HTTP_TOOL_DENY).toContain(tool);
    }
  });

  it("denies session orchestration and control-plane tools", () => {
    for (const tool of ["sessions_spawn", "sessions_send", "cron", "gateway", "nodes"]) {
      expect(DEFAULT_GATEWAY_HTTP_TOOL_DENY).toContain(tool);
    }
  });
});

describe("GATEWAY_OWNER_ONLY_CORE_TOOLS", () => {
  it("lists the owner-only control-plane tools", () => {
    expect([...GATEWAY_OWNER_ONLY_CORE_TOOLS].toSorted()).toEqual(["cron", "gateway", "nodes"]);
  });

  it("is a subset of the default HTTP deny list", () => {
    const deny = new Set<string>(DEFAULT_GATEWAY_HTTP_TOOL_DENY);
    for (const tool of GATEWAY_OWNER_ONLY_CORE_TOOLS) {
      expect(deny.has(tool)).toBe(true);
    }
  });
});
