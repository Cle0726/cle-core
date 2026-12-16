// Session kind classification tests cover sentinel, cron, spawn-child, group and direct keys.
import { describe, expect, it } from "vitest";
import { classifySessionKind } from "./classify-session-kind.js";

describe("classifySessionKind", () => {
  it("returns sentinel kinds for global and unknown keys", () => {
    expect(classifySessionKind("global")).toBe("global");
    expect(classifySessionKind("unknown")).toBe("unknown");
  });

  it("classifies cron keys before spawn-child and group signals", () => {
    expect(classifySessionKind("agent:main:cron:job-1")).toBe("cron");
    expect(
      classifySessionKind("agent:main:cron:job-1", {
        spawnedBy: "agent:main:main",
        chatType: "group",
      }),
    ).toBe("cron");
  });

  it("classifies entries with spawnedBy as spawn-child even for opaque keys", () => {
    expect(classifySessionKind("opaque-key", { spawnedBy: "agent:main:main" })).toBe("spawn-child");
    expect(classifySessionKind("agent:main:x:group:g1", { spawnedBy: "agent:main:main" })).toBe(
      "spawn-child",
    );
  });

  it("classifies group and channel chat types as group", () => {
    expect(classifySessionKind("agent:main:x", { chatType: "group" })).toBe("group");
    expect(classifySessionKind("agent:main:x", { chatType: "channel" })).toBe("group");
  });

  it("classifies group and channel key shapes as group", () => {
    expect(classifySessionKind("agent:main:telegram:group:123")).toBe("group");
    expect(classifySessionKind("agent:main:slack:channel:C1")).toBe("group");
  });

  it("falls back to direct", () => {
    expect(classifySessionKind("agent:main:main")).toBe("direct");
    expect(classifySessionKind("agent:main:main", { chatType: "direct", spawnedBy: null })).toBe(
      "direct",
    );
    expect(classifySessionKind("agent:main:main", { chatType: null })).toBe("direct");
  });
});
