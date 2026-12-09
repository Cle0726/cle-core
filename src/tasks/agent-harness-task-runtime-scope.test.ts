// Verifies host-issued agent harness task runtime scopes.
import { describe, expect, it } from "vitest";
import {
  assertAgentHarnessTaskRuntimeScope,
  createAgentHarnessTaskRuntimeScope,
} from "./agent-harness-task-runtime-scope.js";

describe("agent harness task runtime scope", () => {
  it("trims requesterSessionKey and accepts host-issued scopes", () => {
    const scope = createAgentHarnessTaskRuntimeScope({
      requesterSessionKey: "  agent:main:main  ",
    });
    expect(scope.requesterSessionKey).toBe("agent:main:main");
    expect(assertAgentHarnessTaskRuntimeScope(scope)).toBe(scope);
  });

  it("rejects an empty requesterSessionKey", () => {
    expect(() => createAgentHarnessTaskRuntimeScope({ requesterSessionKey: "   " })).toThrow(
      "requires requesterSessionKey",
    );
  });

  it("rejects fabricated scopes", () => {
    expect(() =>
      assertAgentHarnessTaskRuntimeScope({ requesterSessionKey: "agent:main:main" }),
    ).toThrow("host-issued scope");
  });

  it("omits requesterOrigin when none is provided", () => {
    const scope = createAgentHarnessTaskRuntimeScope({ requesterSessionKey: "agent:main:main" });
    expect("requesterOrigin" in scope).toBe(false);
  });
});
