// K8E-1 failure-retry contract: the three external provider adapters must
// classify failed turns identically and must all leave retry=false. Locks the
// current real behavior (no provider switch / retry anywhere in these files)
// so a unilateral change in one adapter cannot slip in unnoticed.
//
// This is a boundary test: I/O is mocked with in-memory fakes. No real CLI,
// process, credential, gateway, or network connection is started.
import { describe, expect, it } from "vitest";
import { AntigravityAdapter } from "./antigravity.js";
import { ClaudeAdapter } from "./claude.js";
import { CodexAdapter } from "./codex.js";
import type { AdapterEvent } from "./provider-adapter.js";

type Terminal = {
  failure: { class: string; resetAt?: string | number };
  retry: unknown;
  status: string;
};

function terminalFrom(events: AdapterEvent[]): Terminal {
  const terminal = events.toReversed().find((event) => event.kind === "turn.terminal");
  expect(terminal, "expected a turn.terminal event").toBeDefined();
  return terminal as unknown as Terminal;
}

// Drive each adapter's real finish() with the same error object by injecting a
// synthetic state/turn directly into its public thread map. finish() is the
// exact production path that builds fields.failure and fields.retry.
function claudeTerminal(error: unknown): Terminal {
  const adapter = new ClaudeAdapter();
  const state = {
    threadId: "parent",
    providerThreadId: null,
    started: false,
    forkFrom: null,
    resumeAt: null,
    model: null,
    proc: null,
    mode: null,
    turns: new Map([["turn", { id: "turn", status: "running", lastUuid: null }]]),
    resultQueue: [],
    children: new Map(),
    background: new Map(),
    taskOwner: new Map(),
    history: [],
    limitResetAt: undefined,
    settle: null,
    cwd: undefined,
  };
  // Claude's finish() reads errorField(error, "message"|"code") plus detail.
  adapter.threads.set("parent", state as never);
  const errorRecord = error as Record<string, unknown>;
  adapter.finish(state as never, state.turns.get("turn") as never, "failed", error, {
    status: errorRecord.status,
    resetAt: errorRecord.resetAt as number | undefined,
  });
  return terminalFrom(adapter.queue);
}

function codexTerminal(error: unknown): Terminal {
  const adapter = new CodexAdapter();
  const state = {
    threadId: "parent",
    providerThreadId: null,
    turns: new Map([["turn", { id: "turn", status: "running", providerTurnId: null }]]),
    children: new Map(),
    background: new Map(),
  };
  adapter.threads.set("parent", state);
  adapter.finish(state as never, state.turns.get("turn") as never, "failed", error);
  return terminalFrom(adapter.queue);
}

function antigravityTerminal(error: unknown): Terminal {
  const adapter = new AntigravityAdapter();
  const state = {
    threadId: "parent",
    sessionId: null,
    turns: new Map([["turn", { id: "turn", status: "running" as const }]]),
    children: new Map(),
    background: new Map(),
  };
  adapter.threads.set("parent", state);
  adapter.finish(state as never, state.turns.get("turn") as never, "failed", error);
  return terminalFrom(adapter.queue);
}

const CASES: Array<{ name: string; error: unknown; expect: Terminal["failure"] }> = [
  {
    name: "plain failure",
    error: new Error("provider failed"),
    expect: { class: "unknown" },
  },
  {
    name: "429 quota with resetAt",
    error: { message: "API rate limit exceeded", status: 429, resetAt: 1900000000000 },
    expect: { class: "usage_limit", resetAt: 1900000000000 },
  },
  {
    name: "auth failure",
    error: { message: "login expired", status: 401 },
    expect: { class: "auth" },
  },
  {
    name: "network failure",
    error: { message: "fetch failed: ECONNRESET", code: "ECONNRESET" },
    expect: { class: "network" },
  },
];

describe("K8E-1 failure-retry contract", () => {
  for (const scenario of CASES) {
    it(`claude / codex / antigravity emit identical failure+retry for: ${scenario.name}`, () => {
      const claude = claudeTerminal(scenario.error);
      const codex = codexTerminal(scenario.error);
      const antigravity = antigravityTerminal(scenario.error);

      expect(claude.status).toBe("failed");
      expect(codex.status).toBe("failed");
      expect(antigravity.status).toBe("failed");

      expect(claude.failure).toEqual(scenario.expect);
      expect(codex.failure).toEqual(scenario.expect);
      expect(antigravity.failure).toEqual(scenario.expect);

      // "Currently never retries" — retry is always false for all three.
      expect(claude.retry).toBe(false);
      expect(codex.retry).toBe(false);
      expect(antigravity.retry).toBe(false);
    });
  }

  it("resetAt survives only on usage_limit, uniformly across all three adapters", () => {
    const withReset = {
      message: "429 quota reached",
      status: 429,
      resetAt: 1900000000000,
    };
    const expected = { class: "usage_limit", resetAt: 1900000000000 };
    expect(claudeTerminal(withReset).failure).toEqual(expected);
    expect(codexTerminal(withReset).failure).toEqual(expected);
    expect(antigravityTerminal(withReset).failure).toEqual(expected);

    // A non-quota failure with resetAt present must not carry it.
    const authReset = { message: "login expired", status: 401, resetAt: 42 };
    for (const terminal of [
      claudeTerminal(authReset),
      codexTerminal(authReset),
      antigravityTerminal(authReset),
    ]) {
      expect(terminal.failure).toEqual({ class: "auth" });
    }
  });
});
