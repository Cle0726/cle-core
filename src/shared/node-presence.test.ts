import { describe, expect, it } from "vitest";
import { NODE_PRESENCE_ALIVE_EVENT, normalizeNodePresenceAliveReason } from "./node-presence.js";

describe("normalizeNodePresenceAliveReason", () => {
  it("exposes the alive event name", () => {
    expect(NODE_PRESENCE_ALIVE_EVENT).toBe("node.presence.alive");
  });

  it("accepts known reasons case-insensitively", () => {
    expect(normalizeNodePresenceAliveReason("silent_push")).toBe("silent_push");
    expect(normalizeNodePresenceAliveReason(" CONNECT ")).toBe("connect");
    expect(normalizeNodePresenceAliveReason("Manual")).toBe("manual");
  });

  it("defaults unknown or non-string input to background", () => {
    expect(normalizeNodePresenceAliveReason("nope")).toBe("background");
    expect(normalizeNodePresenceAliveReason(undefined)).toBe("background");
    expect(normalizeNodePresenceAliveReason(5)).toBe("background");
  });
});
