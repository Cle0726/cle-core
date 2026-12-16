// Control UI tests cover session key parsing, normalization and archive policy.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_AGENT_ID,
  DEFAULT_MAIN_KEY,
  areUiSessionKeysEquivalent,
  buildAgentMainSessionKey,
  canArchiveSessionRow,
  isSessionKeyTiedToAgent,
  isSubagentSessionKey,
  isUiGlobalSessionKey,
  isUiSelectedGlobalSessionKey,
  normalizeAgentId,
  parseAgentSessionKey,
  resolveAgentIdFromSessionKey,
  resolveUiConfiguredMainKey,
  resolveUiDefaultAgentId,
  resolveUiGlobalAliasAgentId,
  resolveUiKnownSelectedGlobalAgentId,
  resolveUiSelectedGlobalAgentId,
  resolveUiSelectedSessionAgentId,
  uiSessionEventMatches,
  uiSessionRowMatchesSelectedChat,
} from "./session-key.ts";

describe("parseAgentSessionKey", () => {
  it("parses agent:<id>:<rest> and lowercases", () => {
    expect(parseAgentSessionKey("agent:Foo:Main")).toEqual({ agentId: "foo", rest: "main" });
  });

  it("keeps colons in the rest segment", () => {
    expect(parseAgentSessionKey("agent:a:chat:thread:1")).toEqual({
      agentId: "a",
      rest: "chat:thread:1",
    });
  });

  it("returns null for non-agent, short, or empty keys", () => {
    expect(parseAgentSessionKey(undefined)).toBeNull();
    expect(parseAgentSessionKey(null)).toBeNull();
    expect(parseAgentSessionKey("")).toBeNull();
    expect(parseAgentSessionKey("main")).toBeNull();
    expect(parseAgentSessionKey("agent:a")).toBeNull();
    expect(parseAgentSessionKey("user:a:main")).toBeNull();
  });
});

describe("normalizeAgentId", () => {
  it("falls back to the default for empty input", () => {
    expect(normalizeAgentId(undefined)).toBe(DEFAULT_AGENT_ID);
    expect(normalizeAgentId("   ")).toBe(DEFAULT_AGENT_ID);
  });

  it("lowercases valid ids", () => {
    expect(normalizeAgentId("  Foo_Bar-1 ")).toBe("foo_bar-1");
  });

  it("replaces invalid chars and trims dashes", () => {
    expect(normalizeAgentId("--Hello World!--")).toBe("hello-world");
  });

  it("falls back to default when nothing valid remains", () => {
    expect(normalizeAgentId("!!!")).toBe(DEFAULT_AGENT_ID);
  });

  it("truncates to 64 chars", () => {
    expect(normalizeAgentId(`${"a b".repeat(40)}`).length).toBeLessThanOrEqual(64);
  });
});

describe("buildAgentMainSessionKey", () => {
  it("builds agent:<id>:<mainKey> with normalization", () => {
    expect(buildAgentMainSessionKey({ agentId: "Foo", mainKey: "Home" })).toBe("agent:foo:home");
  });

  it("defaults the main key", () => {
    expect(buildAgentMainSessionKey({ agentId: "foo" })).toBe(`agent:foo:${DEFAULT_MAIN_KEY}`);
  });
});

describe("areUiSessionKeysEquivalent", () => {
  it("treats bare main as the default agent main", () => {
    expect(areUiSessionKeysEquivalent("main", "agent:main:main")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(areUiSessionKeysEquivalent("Agent:Foo:Main", "agent:foo:main")).toBe(true);
  });

  it("returns false for empty or different keys", () => {
    expect(areUiSessionKeysEquivalent("", "")).toBe(false);
    expect(areUiSessionKeysEquivalent(null, "main")).toBe(false);
    expect(areUiSessionKeysEquivalent("agent:a:main", "agent:b:main")).toBe(false);
  });

  it("preserves case of matrix room tails but lowercases the prefix", () => {
    expect(areUiSessionKeysEquivalent("Matrix:Channel:!AbC:srv", "matrix:channel:!AbC:srv")).toBe(
      true,
    );
    expect(areUiSessionKeysEquivalent("matrix:channel:!AbC:srv", "matrix:channel:!abc:srv")).toBe(
      false,
    );
  });

  it("lowercases signal group tails after the id", () => {
    expect(areUiSessionKeysEquivalent("signal:group:ID:Tail", "signal:group:ID:tail")).toBe(true);
    expect(areUiSessionKeysEquivalent("signal:group:ID:x", "signal:group:id:x")).toBe(false);
  });
});

describe("resolveAgentIdFromSessionKey", () => {
  it("reads the agent id or falls back to default", () => {
    expect(resolveAgentIdFromSessionKey("agent:Foo:main")).toBe("foo");
    expect(resolveAgentIdFromSessionKey("global")).toBe(DEFAULT_AGENT_ID);
    expect(resolveAgentIdFromSessionKey(undefined)).toBe(DEFAULT_AGENT_ID);
  });
});

describe("canArchiveSessionRow", () => {
  it("blocks active runs, global and unknown rows", () => {
    expect(canArchiveSessionRow({ key: "agent:a:x", hasActiveRun: true }, "main")).toBe(false);
    expect(canArchiveSessionRow({ key: "agent:a:x", kind: "global" }, "main")).toBe(false);
    expect(canArchiveSessionRow({ key: "agent:a:x", kind: "unknown" }, "main")).toBe(false);
  });

  it("blocks main sessions including a configured main key", () => {
    expect(canArchiveSessionRow({ key: "main" }, "main")).toBe(false);
    expect(canArchiveSessionRow({ key: "agent:a:main" }, "main")).toBe(false);
    expect(canArchiveSessionRow({ key: "agent:a:home" }, "Home")).toBe(false);
  });

  it("allows ordinary threads", () => {
    expect(canArchiveSessionRow({ key: "agent:a:chat-1", kind: "direct" }, "main")).toBe(true);
  });
});

describe("isSessionKeyTiedToAgent", () => {
  it("matches the parsed agent id", () => {
    expect(isSessionKeyTiedToAgent("agent:Foo:x", "foo")).toBe(true);
    expect(isSessionKeyTiedToAgent("agent:foo:x", "bar")).toBe(false);
  });

  it("unparseable keys belong to the default agent", () => {
    expect(isSessionKeyTiedToAgent("global", "main")).toBe(true);
    expect(isSessionKeyTiedToAgent("global", "foo", "foo")).toBe(true);
    expect(isSessionKeyTiedToAgent("global", "foo")).toBe(false);
  });
});

describe("isSubagentSessionKey", () => {
  it("detects bare and agent-scoped subagent keys", () => {
    expect(isSubagentSessionKey("subagent:1")).toBe(true);
    expect(isSubagentSessionKey("agent:a:Subagent:2")).toBe(true);
  });

  it("rejects other keys", () => {
    expect(isSubagentSessionKey("agent:a:main")).toBe(false);
    expect(isSubagentSessionKey("")).toBe(false);
    expect(isSubagentSessionKey(undefined)).toBe(false);
  });
});

function hostWithDefaults(defaults: Record<string, unknown>) {
  return { hello: { snapshot: { sessionDefaults: defaults } } };
}

describe("ui session defaults resolution", () => {
  it("prefers agentsList over hello snapshot", () => {
    const host = {
      agentsList: { defaultId: "Alpha", mainKey: "Home" },
      ...hostWithDefaults({ defaultAgentId: "beta", mainKey: "other" }),
    };
    expect(resolveUiDefaultAgentId(host)).toBe("alpha");
    expect(resolveUiConfiguredMainKey(host)).toBe("home");
  });

  it("falls back to snapshot and then built-in defaults", () => {
    expect(resolveUiDefaultAgentId(hostWithDefaults({ defaultAgentId: "beta" }))).toBe("beta");
    expect(resolveUiConfiguredMainKey(hostWithDefaults({ mainKey: "Hub" }))).toBe("hub");
    expect(resolveUiDefaultAgentId({})).toBe(DEFAULT_AGENT_ID);
    expect(resolveUiConfiguredMainKey({})).toBe(DEFAULT_MAIN_KEY);
  });

  it("ignores a malformed snapshot", () => {
    expect(resolveUiDefaultAgentId({ hello: { snapshot: "nope" } })).toBe(DEFAULT_AGENT_ID);
    expect(resolveUiDefaultAgentId({ hello: { snapshot: { sessionDefaults: 3 } } })).toBe(
      DEFAULT_AGENT_ID,
    );
  });

  it("resolves the selected global agent from assistant, list, then snapshot", () => {
    expect(
      resolveUiKnownSelectedGlobalAgentId({
        assistantAgentId: "Zed",
        agentsList: { defaultId: "alpha" },
      }),
    ).toBe("zed");
    expect(resolveUiKnownSelectedGlobalAgentId({ agentsList: { defaultId: "alpha" } })).toBe(
      "alpha",
    );
    expect(resolveUiKnownSelectedGlobalAgentId({})).toBeUndefined();
    expect(resolveUiSelectedGlobalAgentId({})).toBe(DEFAULT_AGENT_ID);
  });

  it("resolves the selected session agent from the key first", () => {
    const host = { assistantAgentId: "zed", sessionKey: "agent:Foo:x" };
    expect(resolveUiSelectedSessionAgentId(host)).toBe("foo");
    expect(resolveUiSelectedSessionAgentId(host, "global")).toBe("zed");
    expect(resolveUiSelectedSessionAgentId({}, "global")).toBeUndefined();
  });
});

describe("global session keys", () => {
  it("detects the global key case-insensitively", () => {
    expect(isUiGlobalSessionKey(" Global ")).toBe(true);
    expect(isUiGlobalSessionKey("agent:a:global")).toBe(false);
    expect(isUiGlobalSessionKey(null)).toBe(false);
  });

  it("treats global and any agent main as selected-global", () => {
    expect(isUiSelectedGlobalSessionKey("global")).toBe(true);
    expect(isUiSelectedGlobalSessionKey("agent:a:main")).toBe(true);
    expect(isUiSelectedGlobalSessionKey("agent:a:chat")).toBe(false);
    expect(isUiSelectedGlobalSessionKey(undefined)).toBe(false);
  });

  it("resolves global alias agent ids", () => {
    const host = { agentsList: { mainKey: "home" } };
    expect(resolveUiGlobalAliasAgentId(host, "agent:Foo:global")).toBe("foo");
    expect(resolveUiGlobalAliasAgentId(host, "agent:foo:main")).toBe("foo");
    expect(resolveUiGlobalAliasAgentId(host, "agent:foo:home")).toBe("foo");
    expect(resolveUiGlobalAliasAgentId(host, "agent:foo:chat")).toBeNull();
    expect(resolveUiGlobalAliasAgentId(host, "global")).toBeNull();
  });

  it("can require a global row for main aliases", () => {
    const opts = { requireGlobalRowForMainAlias: true, rowKind: "direct" };
    expect(resolveUiGlobalAliasAgentId({}, "agent:foo:main", opts)).toBeNull();
    expect(resolveUiGlobalAliasAgentId({}, "agent:foo:main", { ...opts, rowKind: "global" })).toBe(
      "foo",
    );
    expect(resolveUiGlobalAliasAgentId({}, "agent:foo:global", opts)).toBe("foo");
  });
});

describe("uiSessionRowMatchesSelectedChat", () => {
  it("matches equivalent keys", () => {
    expect(uiSessionRowMatchesSelectedChat({}, "main", "agent:main:main")).toBe(true);
  });

  it("matches a global row against a main-alias selection", () => {
    expect(uiSessionRowMatchesSelectedChat({}, "global", "agent:foo:main")).toBe(true);
    expect(uiSessionRowMatchesSelectedChat({}, "global", "agent:foo:chat")).toBe(false);
    expect(uiSessionRowMatchesSelectedChat({}, "agent:a:x", "agent:b:x")).toBe(false);
  });
});

describe("uiSessionEventMatches", () => {
  it("accepts events without a session key", () => {
    expect(uiSessionEventMatches({ sessionKey: "agent:a:x" }, "")).toBe(true);
    expect(uiSessionEventMatches({ sessionKey: "agent:a:x" }, undefined)).toBe(true);
  });

  it("matches equal keys case-insensitively and rejects others", () => {
    const host = { sessionKey: "agent:a:x" };
    expect(uiSessionEventMatches(host, "AGENT:A:X")).toBe(true);
    expect(uiSessionEventMatches(host, "agent:a:y")).toBe(false);
  });

  it("canonicalizes main aliases to the configured main session", () => {
    const host = { sessionKey: "agent:main:main" };
    expect(uiSessionEventMatches(host, "main")).toBe(true);
    const custom = {
      sessionKey: "agent:alpha:home",
      agentsList: { defaultId: "alpha", mainKey: "home" },
    };
    expect(uiSessionEventMatches(custom, "main")).toBe(true);
    expect(uiSessionEventMatches(custom, "agent:alpha:main")).toBe(true);
  });

  it("matches a global event against a main-alias selection by agent", () => {
    const host = { sessionKey: "agent:foo:main" };
    expect(uiSessionEventMatches(host, "global", "foo")).toBe(true);
    expect(uiSessionEventMatches(host, "global", "bar")).toBe(false);
  });

  it("scopes global events by selected agent", () => {
    const host = { sessionKey: "global", assistantAgentId: "zed" };
    expect(uiSessionEventMatches(host, "global", "zed")).toBe(true);
    expect(uiSessionEventMatches(host, "global", "other")).toBe(false);
    expect(uiSessionEventMatches(host, "global")).toBe(false);
    expect(
      uiSessionEventMatches({ sessionKey: "global", agentsList: { defaultId: "main" } }, "global"),
    ).toBe(true);
  });
});
