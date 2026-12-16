// Control UI tests cover session agent filter options and preferred-session resolution.
import { describe, expect, it } from "vitest";
import type { SessionsListResult } from "../../api/types.ts";
import {
  resolvePreferredSessionForAgent,
  resolveSessionAgentFilterId,
  resolveSessionAgentFilterOptions,
} from "./session-options.ts";

type Row = SessionsListResult["sessions"][number];

function row(key: string, extra: Record<string, unknown> = {}): Row {
  return { key, kind: "direct", updatedAt: 0, ...extra } as unknown as Row;
}

function result(rows: Row[]): SessionsListResult {
  return { sessions: rows } as unknown as SessionsListResult;
}

describe("resolveSessionAgentFilterId", () => {
  it("uses the agent id from the key", () => {
    expect(resolveSessionAgentFilterId({ sessionKey: "x" }, "agent:Foo:chat")).toBe("foo");
  });

  it("falls back to the configured default, then main", () => {
    const withDefault = { sessionKey: "x", agentsList: { defaultId: "Alpha" } };
    expect(resolveSessionAgentFilterId(withDefault, "global")).toBe("alpha");
    expect(resolveSessionAgentFilterId({ sessionKey: "x" }, "global")).toBe("main");
  });
});

describe("resolvePreferredSessionForAgent", () => {
  it("keeps the current session when it already belongs to the agent", () => {
    const state = { sessionKey: "agent:foo:current" };
    expect(resolvePreferredSessionForAgent(state, "Foo")).toBe("agent:foo:current");
  });

  it("picks the most recently updated eligible row", () => {
    const state = {
      sessionKey: "agent:main:a",
      sessionsResult: result([
        row("agent:foo:old", { updatedAt: 10 }),
        row("agent:foo:new", { updatedAt: 20 }),
        row("agent:bar:newest", { updatedAt: 99 }),
      ]),
    };
    expect(resolvePreferredSessionForAgent(state, "foo")).toBe("agent:foo:new");
  });

  it("skips global, cron, subagent and spawned rows", () => {
    const state = {
      sessionKey: "agent:main:a",
      sessionsResult: result([
        row("agent:foo:g", { kind: "global", updatedAt: 50 }),
        row("cron:job", { updatedAt: 60 }),
        row("agent:foo:subagent:1", { updatedAt: 70 }),
        row("agent:foo:spawned", { spawnedBy: "agent:foo:parent", updatedAt: 80 }),
        row("agent:foo:ok", { updatedAt: 1 }),
      ]),
    };
    expect(resolvePreferredSessionForAgent(state, "foo")).toBe("agent:foo:ok");
  });

  it("merges per-agent cached rows with the sessions result", () => {
    const state = {
      sessionKey: "agent:main:a",
      chatAgentSessionRowsByAgent: { foo: [row("agent:foo:cached", { updatedAt: 5 })] },
      sessionsResult: result([row("agent:foo:live", { updatedAt: 3 })]),
    };
    expect(resolvePreferredSessionForAgent(state, "foo")).toBe("agent:foo:cached");
  });

  it("lets the live row override a cached row with the same key", () => {
    const state = {
      sessionKey: "agent:main:a",
      chatAgentSessionRowsByAgent: {
        foo: [row("agent:foo:a", { updatedAt: 1 }), row("agent:foo:b", { updatedAt: 5 })],
      },
      sessionsResult: result([row("agent:foo:a", { updatedAt: 9 })]),
    };
    expect(resolvePreferredSessionForAgent(state, "foo")).toBe("agent:foo:a");
  });

  it("treats unscoped rows as belonging to the default agent", () => {
    const state = {
      sessionKey: "agent:foo:a",
      agentsList: { defaultId: "main" },
      sessionsResult: result([row("legacy-key", { updatedAt: 4 })]),
    };
    expect(resolvePreferredSessionForAgent(state, "main")).toBe("legacy-key");
  });

  it("falls back to the agent main session key", () => {
    const state = { sessionKey: "agent:main:a", sessionsResult: result([]) };
    expect(resolvePreferredSessionForAgent(state, "Foo")).toBe("agent:foo:main");
  });
});

describe("resolveSessionAgentFilterOptions", () => {
  it("lists current, default, configured and row agents without duplicates", () => {
    const state = {
      sessionKey: "agent:cur:x",
      agentsList: {
        defaultId: "main",
        agents: [{ id: "main" }, { id: "Extra" }],
      },
      sessionsResult: result([row("agent:rowonly:x"), row("agent:cur:y"), row("plain")]),
    };
    expect(resolveSessionAgentFilterOptions(state).map((o) => o.id)).toEqual([
      "cur",
      "main",
      "extra",
      "rowonly",
    ]);
  });

  it("labels agents with identity name, then name, and omits redundant labels", () => {
    const state = {
      sessionKey: "agent:a:x",
      agentsList: {
        defaultId: "a",
        agents: [
          { id: "a", name: "Plain", identity: { name: "Pinkie" } },
          { id: "b", name: "Bee" },
          { id: "c", name: "c" },
        ],
      },
    };
    const labels = Object.fromEntries(
      resolveSessionAgentFilterOptions(state).map((o) => [o.id, o.label]),
    );
    expect(labels).toEqual({ a: "Pinkie (a)", b: "Bee (b)", c: "c" });
  });

  it("defaults to the main agent when nothing is configured", () => {
    expect(resolveSessionAgentFilterOptions({ sessionKey: "global" })).toEqual([
      { id: "main", label: "main" },
    ]);
  });
});
