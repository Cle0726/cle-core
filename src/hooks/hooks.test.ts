// Public hooks facade tests cover the re-exported event helpers.
import { describe, expect, it } from "vitest";
import { createHookEvent, isAgentBootstrapEvent } from "./hooks.js";
import { createInternalHookEvent } from "./internal-hooks.js";

describe("hooks facade", () => {
  it("createHookEvent builds an event with defaults", () => {
    const event = createHookEvent("agent", "bootstrap", "session-1");
    expect(event.type).toBe("agent");
    expect(event.action).toBe("bootstrap");
    expect(event.sessionKey).toBe("session-1");
    expect(event.context).toEqual({});
    expect(event.messages).toEqual([]);
    expect(event.timestamp).toBeInstanceOf(Date);
  });

  it("createHookEvent is the same function as createInternalHookEvent", () => {
    expect(createHookEvent).toBe(createInternalHookEvent);
  });

  it("isAgentBootstrapEvent accepts a well-formed bootstrap event", () => {
    const event = createHookEvent("agent", "bootstrap", "s", {
      workspaceDir: "/tmp/ws",
      bootstrapFiles: [],
    });
    expect(isAgentBootstrapEvent(event)).toBe(true);
  });

  it("isAgentBootstrapEvent rejects missing workspaceDir or bootstrapFiles", () => {
    expect(
      isAgentBootstrapEvent(createHookEvent("agent", "bootstrap", "s", { bootstrapFiles: [] })),
    ).toBe(false);
    expect(
      isAgentBootstrapEvent(createHookEvent("agent", "bootstrap", "s", { workspaceDir: "/x" })),
    ).toBe(false);
  });

  it("isAgentBootstrapEvent rejects other type/action", () => {
    const ctx = { workspaceDir: "/x", bootstrapFiles: [] };
    expect(isAgentBootstrapEvent(createHookEvent("gateway", "startup", "s", ctx))).toBe(false);
    expect(isAgentBootstrapEvent(createHookEvent("agent", "other", "s", ctx))).toBe(false);
  });
});
