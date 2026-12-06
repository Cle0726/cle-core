// Verifies the pure new/legacy session-routing decision for K8-1 P210,
// independent of attempt-execution.ts's wider runtime wiring.
import { describe, expect, it } from "vitest";
import type { SessionEntry } from "../../config/sessions/types.js";
import { resolveAttemptExecutionRoute } from "./attempt-execution-bridge.js";

describe("resolveAttemptExecutionRoute", () => {
  it("routes a brand-new session (no stamp, no CLI history) to the bridge", () => {
    expect(resolveAttemptExecutionRoute(undefined)).toBe("bridge-v1");
    expect(resolveAttemptExecutionRoute({} as SessionEntry)).toBe("bridge-v1");
  });

  it("keeps a session with existing claudeCliSessionId on the legacy path", () => {
    const entry = { claudeCliSessionId: "sess-123" } as SessionEntry;
    expect(resolveAttemptExecutionRoute(entry)).toBe("legacy");
  });

  it("keeps a session with legacy cliSessionIds on the legacy path", () => {
    const entry = { cliSessionIds: { "claude-cli": "sess-abc" } } as SessionEntry;
    expect(resolveAttemptExecutionRoute(entry)).toBe("legacy");
  });

  it("keeps a session with cliSessionBindings on the legacy path", () => {
    const entry = {
      cliSessionBindings: { "claude-cli": { sessionId: "sess-xyz" } },
    } as SessionEntry;
    expect(resolveAttemptExecutionRoute(entry)).toBe("legacy");
  });

  it("an explicit bridge-v1 stamp always wins, even alongside legacy history", () => {
    const entry = {
      agentRuntimeGeneration: "bridge-v1",
      claudeCliSessionId: "sess-123",
    } as SessionEntry;
    expect(resolveAttemptExecutionRoute(entry)).toBe("bridge-v1");
  });

  it("treats empty cliSessionIds/cliSessionBindings maps as no history", () => {
    const entry = {
      cliSessionIds: {},
      cliSessionBindings: {},
    } as SessionEntry;
    expect(resolveAttemptExecutionRoute(entry)).toBe("bridge-v1");
  });
});
