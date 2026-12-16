// Node presence tests cover alive-reason normalization.
import { describe, expect, it } from "vitest";
import { NODE_PRESENCE_ALIVE_EVENT, normalizeNodePresenceAliveReason } from "./node-presence.js";

describe("normalizeNodePresenceAliveReason", () => {
  it("exposes the gateway event name", () => {
    expect(NODE_PRESENCE_ALIVE_EVENT).toBe("node.presence.alive");
  });

  it.each([
    "background",
    "silent_push",
    "bg_app_refresh",
    "significant_location",
    "manual",
    "connect",
  ])("accepts %s", (reason) => {
    expect(normalizeNodePresenceAliveReason(reason)).toBe(reason);
  });

  it("normalizes case and whitespace", () => {
    expect(normalizeNodePresenceAliveReason("  Silent_Push ")).toBe("silent_push");
  });

  it.each(["nope", "", "  ", null, undefined, 5, {}])("defaults %j to background", (value) => {
    expect(normalizeNodePresenceAliveReason(value)).toBe("background");
  });
});
