// Control UI tests cover session display name resolution.
import { describe, expect, it } from "vitest";
import { isCronSessionKey, resolveSessionDisplayName } from "./session-display.ts";

describe("resolveSessionDisplayName", () => {
  it("names the main session", () => {
    expect(resolveSessionDisplayName("main")).toBe("Main Session");
    expect(resolveSessionDisplayName("agent:main:main")).toBe("Main Session");
  });

  it("formats direct and group chats with channel labels", () => {
    expect(resolveSessionDisplayName("agent:a:telegram:direct:42")).toBe("Telegram · 42");
    expect(resolveSessionDisplayName("agent:a:imessage:group:g1")).toBe("iMessage Group");
    expect(resolveSessionDisplayName("agent:a:foo:direct:x")).toBe("Foo · x");
  });

  it("handles legacy channel-prefixed keys", () => {
    expect(resolveSessionDisplayName("slack:C123")).toBe("Slack Session");
    expect(resolveSessionDisplayName("sms")).toBe("SMS Session");
  });

  it("returns unknown keys as-is", () => {
    expect(resolveSessionDisplayName("weird-key")).toBe("weird-key");
  });

  it("prefers label, then displayName, ignoring values equal to the key", () => {
    expect(resolveSessionDisplayName("k", { label: " Mine ", displayName: "D" })).toBe("Mine");
    expect(resolveSessionDisplayName("k", { label: "k", displayName: "D" })).toBe("D");
    expect(resolveSessionDisplayName("k", { label: "k", displayName: "k" })).toBe("k");
  });

  it("applies a typed prefix for subagent and cron sessions once", () => {
    expect(resolveSessionDisplayName("agent:a:subagent:1", { label: "work" })).toBe(
      "Subagent: work",
    );
    expect(resolveSessionDisplayName("agent:a:subagent:1", { label: "Subagent: work" })).toBe(
      "Subagent: work",
    );
    expect(resolveSessionDisplayName("cron:job1", { label: "nightly" })).toBe("Cron: nightly");
    expect(resolveSessionDisplayName("cron:job1")).toBe("Cron Job:");
  });
});

describe("isCronSessionKey", () => {
  it("detects cron keys", () => {
    expect(isCronSessionKey("cron:abc")).toBe(true);
    expect(isCronSessionKey("CRON:abc")).toBe(true);
    expect(isCronSessionKey("agent:a:cron:abc")).toBe(true);
  });
  it("rejects others", () => {
    expect(isCronSessionKey("")).toBe(false);
    expect(isCronSessionKey("main")).toBe(false);
    expect(isCronSessionKey("agent:a")).toBe(false);
    expect(isCronSessionKey("agent:a:main")).toBe(false);
  });
});
