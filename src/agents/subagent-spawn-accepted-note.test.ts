/** Tests post-spawn guidance note selection for run vs session spawns and cron sessions. */
import { describe, expect, it } from "vitest";
import {
  SUBAGENT_SPAWN_ACCEPTED_NOTE,
  SUBAGENT_SPAWN_SESSION_ACCEPTED_NOTE,
  resolveSubagentSpawnAcceptedNote,
} from "./subagent-spawn-accepted-note.js";

describe("resolveSubagentSpawnAcceptedNote", () => {
  it("returns the thread-bound note for session spawns regardless of session key", () => {
    expect(resolveSubagentSpawnAcceptedNote({ spawnMode: "session" })).toBe(
      SUBAGENT_SPAWN_SESSION_ACCEPTED_NOTE,
    );
    expect(
      resolveSubagentSpawnAcceptedNote({
        spawnMode: "session",
        agentSessionKey: "agent:main:cron:job1",
      }),
    ).toBe(SUBAGENT_SPAWN_SESSION_ACCEPTED_NOTE);
  });

  it("returns the push-based note for run spawns in normal sessions", () => {
    expect(resolveSubagentSpawnAcceptedNote({ spawnMode: "run" })).toBe(
      SUBAGENT_SPAWN_ACCEPTED_NOTE,
    );
    expect(
      resolveSubagentSpawnAcceptedNote({ spawnMode: "run", agentSessionKey: "agent:main:main" }),
    ).toBe(SUBAGENT_SPAWN_ACCEPTED_NOTE);
  });

  it("suppresses polling guidance for cron sessions", () => {
    expect(
      resolveSubagentSpawnAcceptedNote({
        spawnMode: "run",
        agentSessionKey: "agent:main:cron:job1",
      }),
    ).toBeUndefined();
  });

  it("tells the agent not to poll", () => {
    expect(SUBAGENT_SPAWN_ACCEPTED_NOTE).toContain("push-based");
    expect(SUBAGENT_SPAWN_ACCEPTED_NOTE).toContain("NO_REPLY");
  });
});
