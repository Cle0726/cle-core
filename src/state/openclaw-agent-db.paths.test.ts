import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveOpenClawAgentSqlitePath } from "./openclaw-agent-db.paths.js";

const env = { OPENCLAW_STATE_DIR: "/tmp/agent-state-root" } as NodeJS.ProcessEnv;

describe("openclaw agent db paths", () => {
  it("places the agent db beside the state dir under agents/<id>/agent", () => {
    expect(resolveOpenClawAgentSqlitePath({ agentId: "main", env })).toBe(
      path.resolve("/tmp/agent-state-root", "agents", "main", "agent", "openclaw-agent.sqlite"),
    );
  });

  it("normalizes the agent id", () => {
    expect(resolveOpenClawAgentSqlitePath({ agentId: "  Work  ", env })).toBe(
      path.resolve("/tmp/agent-state-root", "agents", "work", "agent", "openclaw-agent.sqlite"),
    );
  });

  it("falls back to the default agent id for blank input", () => {
    const resolved = resolveOpenClawAgentSqlitePath({ agentId: "", env });
    expect(path.basename(resolved)).toBe("openclaw-agent.sqlite");
    expect(resolved.startsWith(path.resolve("/tmp/agent-state-root", "agents"))).toBe(true);
  });

  it("prefers an explicit path override", () => {
    expect(
      resolveOpenClawAgentSqlitePath({ agentId: "main", env, path: "/tmp/x/custom.sqlite" }),
    ).toBe(path.resolve("/tmp/x/custom.sqlite"));
  });
});
