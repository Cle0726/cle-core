// Covers the K8-1 P210 Part 2 splice point inside runAgentAttempt(): the gated
// bridge-v1 dispatch branch added ahead of the legacy CLI/embedded branches.
// Exercises the real runAgentAttempt() entrypoint (not the bridge helper modules
// in isolation, which already have their own dedicated test files) so this is
// the one place that proves:
//   1. gate OFF (default, no env var, no stamp) -> legacy path untouched;
//   2. gate ON + route "bridge-v1" + known provider -> runBridgeV1AgentAttempt()
//      is actually invoked and its result flows back as the attempt result;
//   3. a successful bridge-v1 turn persists the agentRuntimeGeneration/
//      bridgeProviderThreadId stamp onto the session store;
//   4. sessionStore/storePath absent -> no persistence attempt, no throw.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionEntry } from "../../config/sessions.js";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import type { ExternalSessionSnapshot } from "../../gateway/agents-bridge/index.js";
import { createThreadEventStore } from "../../gateway/thread-events.js";
import { onAgentEvent } from "../../infra/agent-events.js";
import { captureEnv, setTestEnvValue } from "../../test-utils/env.js";
import type { EmbeddedAgentRunResult } from "../embedded-agent-runner/types.js";
import { runAgentAttempt as runAgentAttemptImpl } from "./attempt-execution.js";

type RunAgentAttemptParams = Parameters<typeof runAgentAttemptImpl>[0];
const runAgentAttempt = (
  params: Omit<RunAgentAttemptParams, "lifecycleGeneration"> &
    Partial<Pick<RunAgentAttemptParams, "lifecycleGeneration">>,
) =>
  runAgentAttemptImpl({
    ...params,
    lifecycleGeneration: params.lifecycleGeneration ?? "test-generation",
  });

const runCliAgentMock = vi.hoisted(() => vi.fn());
const runEmbeddedAgentMock = vi.hoisted(() => vi.fn());

function snapshot(overrides: Partial<ExternalSessionSnapshot> = {}): ExternalSessionSnapshot {
  return {
    threadId: "t1",
    provider: "claude",
    providerThreadId: null,
    status: "open",
    activeTurnId: null,
    pendingRequestIds: [],
    backgroundJobIds: [],
    startedAt: 0,
    closedAt: null,
    ...overrides,
  };
}

const bridgeMocks = vi.hoisted(() => ({
  startSession: vi.fn(),
  sendTurn: vi.fn(),
  getSession: vi.fn(),
  currentSnapshot: null as ExternalSessionSnapshotForTest | null,
}));
type ExternalSessionSnapshotForTest = {
  threadId: string;
  provider: string;
  providerThreadId: string | null;
  status: string;
  activeTurnId: string | null;
  pendingRequestIds: string[];
  backgroundJobIds: string[];
  startedAt: number;
  closedAt: number | null;
};

vi.mock("../../gateway/agents-bridge-runtime.js", () => ({
  getDefaultAgentsBridge: () => ({
    startSession: bridgeMocks.startSession,
    sendTurn: bridgeMocks.sendTurn,
    stopSession: vi.fn(),
    respondApproval: vi.fn(),
    getSession: bridgeMocks.getSession,
    listSessions: vi.fn().mockReturnValue([]),
    closeAll: vi.fn(),
  }),
}));

const sharedThreadEventStore = vi.hoisted(() => ({
  store: null as unknown as ReturnType<typeof createThreadEventStore>,
}));

vi.mock("../../gateway/thread-events-subsystem.js", () => ({
  getDefaultThreadEventsSubsystem: () => ({ events: sharedThreadEventStore.store }),
}));

vi.mock("../cli-runner.js", () => ({
  runCliAgent: runCliAgentMock,
}));

vi.mock("../embedded-agent.js", () => ({
  runEmbeddedAgent: runEmbeddedAgentMock,
}));

vi.mock("../model-selection.js", () => ({
  isCliProvider: (provider: string) => provider.trim().toLowerCase() === "claude-cli",
  normalizeProviderId: (provider: string) => provider.trim().toLowerCase(),
}));

function makeCliResult(text: string): EmbeddedAgentRunResult {
  return {
    payloads: [{ text }],
    meta: {
      durationMs: 5,
      finalAssistantVisibleText: text,
      agentMeta: {
        sessionId: "session-cli",
        provider: "claude-cli",
        model: "opus",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 },
      },
      executionTrace: {
        winnerProvider: "claude-cli",
        winnerModel: "opus",
        fallbackUsed: false,
        runner: "cli",
      },
    },
  };
}

describe("runAgentAttempt bridge-v1 splice", () => {
  let tmpDir: string;
  let storePath: string;
  let envSnapshot: ReturnType<typeof captureEnv> | undefined;

  beforeEach(async () => {
    envSnapshot = captureEnv(["PINKIE_AGENTS_BRIDGE_V1", "HOME"]);
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "openclaw-bridge-splice-"));
    storePath = path.join(tmpDir, "sessions.json");
    runCliAgentMock.mockReset();
    runEmbeddedAgentMock.mockReset();
    bridgeMocks.currentSnapshot = null;
    bridgeMocks.startSession
      .mockReset()
      .mockImplementation(async (args: { threadId: string; provider: string }) => {
        bridgeMocks.currentSnapshot = {
          ...snapshot({ threadId: args.threadId, provider: args.provider }),
          providerThreadId: "provider-thread-1",
        };
        return bridgeMocks.currentSnapshot;
      });
    bridgeMocks.sendTurn.mockReset().mockResolvedValue(undefined);
    bridgeMocks.getSession.mockReset().mockImplementation(() => bridgeMocks.currentSnapshot);
    sharedThreadEventStore.store = createThreadEventStore();
  });

  afterEach(async () => {
    envSnapshot?.restore();
    envSnapshot = undefined;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function baseParams(overrides: {
    sessionEntry: SessionEntry;
    sessionKey: string;
    sessionStore?: Record<string, SessionEntry>;
    storePathOverride?: string | undefined;
    cwd?: string;
    spawnedBy?: string;
  }) {
    return {
      ...(overrides.cwd ? { cwd: overrides.cwd } : {}),
      providerOverride: "claude-cli",
      originalProvider: "claude-cli",
      modelOverride: "opus",
      cfg: {} as OpenClawConfig,
      sessionEntry: overrides.sessionEntry,
      sessionId: overrides.sessionEntry.sessionId,
      sessionKey: overrides.sessionKey,
      sessionAgentId: "main",
      sessionFile: path.join(tmpDir, "session.jsonl"),
      workspaceDir: tmpDir,
      body: "hello bridge",
      isFallbackRetry: false,
      resolvedThinkLevel: "medium",
      timeoutMs: 1_000,
      runId: "run-bridge-splice",
      opts: {} as RunAgentAttemptParams["opts"],
      runContext: {} as RunAgentAttemptParams["runContext"],
      spawnedBy: overrides.spawnedBy,
      messageChannel: undefined,
      skillsSnapshot: undefined,
      resolvedVerboseLevel: undefined,
      agentDir: tmpDir,
      onAgentEvent: vi.fn(),
      authProfileProvider: "claude-cli",
      sessionStore: overrides.sessionStore,
      storePath: overrides.storePathOverride,
      sessionHasHistory: false,
    } as RunAgentAttemptParams;
  }

  it("gate OFF (default): a brand-new session with no stamp still runs the legacy CLI path, never touching the bridge", async () => {
    const sessionKey = "agent:main:direct:gate-off";
    const sessionEntry: SessionEntry = { sessionId: "session-gate-off", updatedAt: Date.now() };
    const sessionStore: Record<string, SessionEntry> = { [sessionKey]: sessionEntry };
    await fs.writeFile(storePath, JSON.stringify(sessionStore, null, 2), "utf-8");
    runCliAgentMock.mockResolvedValueOnce(makeCliResult("legacy reply"));

    await runAgentAttempt(
      baseParams({ sessionEntry, sessionKey, sessionStore, storePathOverride: storePath }),
    );

    expect(runCliAgentMock).toHaveBeenCalledTimes(1);
    expect(bridgeMocks.startSession).not.toHaveBeenCalled();
    expect(bridgeMocks.sendTurn).not.toHaveBeenCalled();
    expect(sessionStore[sessionKey]?.agentRuntimeGeneration).toBeUndefined();
  });

  it("gate ON via env var + route bridge-v1 + known provider: dispatches through runBridgeV1AgentAttempt(), skips legacy, and persists the stamp", async () => {
    setTestEnvValue("PINKIE_AGENTS_BRIDGE_V1", "1");
    const sessionKey = "agent:main:direct:gate-on";
    const sessionEntry: SessionEntry = { sessionId: "session-gate-on", updatedAt: Date.now() };
    const sessionStore: Record<string, SessionEntry> = { [sessionKey]: sessionEntry };
    await fs.writeFile(storePath, JSON.stringify(sessionStore, null, 2), "utf-8");

    bridgeMocks.sendTurn.mockReset().mockImplementation(async (args: { turnId: string }) => {
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        text: "hi from bridge",
      });
      sharedThreadEventStore.store.append(sessionKey, "turn_completed", {
        turnId: args.turnId,
        status: "completed",
      });
    });
    const result = await runAgentAttempt(
      baseParams({ sessionEntry, sessionKey, sessionStore, storePathOverride: storePath }),
    );

    expect(bridgeMocks.startSession).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: sessionKey, provider: "claude" }),
    );
    expect(bridgeMocks.sendTurn).toHaveBeenCalledTimes(1);
    expect(runCliAgentMock).not.toHaveBeenCalled();
    expect(result.payloads).toEqual([{ text: "hi from bridge" }]);

    expect(sessionStore[sessionKey]?.agentRuntimeGeneration).toBe("bridge-v1");
    expect(sessionStore[sessionKey]?.bridgeProviderThreadId).toBe("provider-thread-1");

    const persisted = JSON.parse(await fs.readFile(storePath, "utf-8")) as Record<
      string,
      SessionEntry
    >;
    expect(persisted[sessionKey]?.agentRuntimeGeneration).toBe("bridge-v1");
    expect(persisted[sessionKey]?.bridgeProviderThreadId).toBe("provider-thread-1");
  });

  it("gate ON but session already stamped bridge-v1: routes to bridge without needing the env var (stamp always wins)", async () => {
    const sessionKey = "agent:main:direct:already-stamped";
    const sessionEntry: SessionEntry = {
      sessionId: "session-stamped",
      updatedAt: Date.now(),
      agentRuntimeGeneration: "bridge-v1",
    };
    const sessionStore: Record<string, SessionEntry> = { [sessionKey]: sessionEntry };
    await fs.writeFile(storePath, JSON.stringify(sessionStore, null, 2), "utf-8");

    bridgeMocks.sendTurn.mockImplementation(async (args: { turnId: string }) => {
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        text: "still bridged",
      });
      sharedThreadEventStore.store.append(sessionKey, "turn_completed", {
        turnId: args.turnId,
        status: "completed",
      });
    });

    const result = await runAgentAttempt(
      baseParams({ sessionEntry, sessionKey, sessionStore, storePathOverride: storePath }),
    );

    expect(bridgeMocks.sendTurn).toHaveBeenCalledTimes(1);
    expect(runCliAgentMock).not.toHaveBeenCalled();
    expect(result.payloads).toEqual([{ text: "still bridged" }]);
  });

  it("gate ON but a session with legacy CLI history stays on legacy (route resolves to legacy regardless of the env var)", async () => {
    setTestEnvValue("PINKIE_AGENTS_BRIDGE_V1", "1");
    const sessionKey = "agent:main:direct:legacy-history";
    const sessionEntry: SessionEntry = {
      sessionId: "session-legacy-history",
      updatedAt: Date.now(),
      claudeCliSessionId: "existing-cli-session",
    };
    const sessionStore: Record<string, SessionEntry> = { [sessionKey]: sessionEntry };
    await fs.writeFile(storePath, JSON.stringify(sessionStore, null, 2), "utf-8");
    runCliAgentMock.mockResolvedValueOnce(makeCliResult("legacy reply, has history"));

    await runAgentAttempt(
      baseParams({ sessionEntry, sessionKey, sessionStore, storePathOverride: storePath }),
    );

    expect(runCliAgentMock).toHaveBeenCalledTimes(1);
    expect(bridgeMocks.startSession).not.toHaveBeenCalled();
    expect(bridgeMocks.sendTurn).not.toHaveBeenCalled();
  });

  it("gate ON, routed to bridge, but sessionStore/storePath are absent: no persistence attempt, and it does not throw", async () => {
    setTestEnvValue("PINKIE_AGENTS_BRIDGE_V1", "1");
    const sessionKey = "agent:main:direct:storeless";
    const sessionEntry: SessionEntry = { sessionId: "session-storeless", updatedAt: Date.now() };

    bridgeMocks.sendTurn.mockImplementation(async (args: { turnId: string }) => {
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        text: "storeless bridge reply",
      });
      sharedThreadEventStore.store.append(sessionKey, "turn_completed", {
        turnId: args.turnId,
        status: "completed",
      });
    });

    const result = await runAgentAttempt(
      baseParams({
        sessionEntry,
        sessionKey,
        sessionStore: undefined,
        storePathOverride: undefined,
      }),
    );

    expect(result.payloads).toEqual([{ text: "storeless bridge reply" }]);
    expect(bridgeMocks.sendTurn).toHaveBeenCalledTimes(1);
  });

  it("forwards policy.cwd, persisted bridgeProviderThreadId, parentThreadId, and title to bridge startSession/sendTurn", async () => {
    setTestEnvValue("PINKIE_AGENTS_BRIDGE_V1", "1");
    const sessionKey = "agent:main:direct:resume-metadata";
    const customCwd = path.join(tmpDir, "custom-cwd");
    const sessionEntry: SessionEntry = {
      sessionId: "session-resume",
      updatedAt: Date.now(),
      agentRuntimeGeneration: "bridge-v1",
      bridgeProviderThreadId: "native-prev-1",
      parentSessionKey: "agent:metre:main",
      label: "代码审查",
    };

    bridgeMocks.sendTurn.mockImplementation(async (args: { turnId: string }) => {
      sharedThreadEventStore.store.append(sessionKey, "turn_completed", {
        turnId: args.turnId,
        status: "completed",
      });
    });

    await runAgentAttempt(
      baseParams({
        sessionEntry,
        sessionKey,
        cwd: customCwd,
        sessionStore: undefined,
        storePathOverride: undefined,
      }),
    );

    expect(bridgeMocks.startSession).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: sessionKey,
        provider: "claude",
        policy: { cwd: customCwd },
        providerThreadId: "native-prev-1",
        parentThreadId: "agent:metre:main",
        title: "代码审查",
      }),
    );
    expect(bridgeMocks.sendTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: sessionKey,
        policy: { cwd: customCwd },
      }),
    );
  });

  it("emits cumulative text and incremental delta on assistant and thinking streams via onChunk", async () => {
    setTestEnvValue("PINKIE_AGENTS_BRIDGE_V1", "1");
    const sessionKey = "agent:main:direct:on-chunk-events";
    const sessionEntry: SessionEntry = { sessionId: "session-on-chunk", updatedAt: Date.now() };

    bridgeMocks.sendTurn.mockImplementation(async (args: { turnId: string }) => {
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        thinking: "step 1. ",
      });
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        thinking: "step 2.",
      });
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        text: "Hello ",
      });
      sharedThreadEventStore.store.append(sessionKey, "assistant_message", {
        turnId: args.turnId,
        text: "world",
      });
      sharedThreadEventStore.store.append(sessionKey, "turn_completed", {
        turnId: args.turnId,
        status: "completed",
      });
    });

    const seen: Array<{ stream: string; text?: unknown; delta?: unknown }> = [];
    const off = onAgentEvent((evt) => {
      if (evt.runId === "run-bridge-splice") {
        seen.push({ stream: evt.stream, text: evt.data.text, delta: evt.data.delta });
      }
    });
    try {
      await runAgentAttempt(
        baseParams({
          sessionEntry,
          sessionKey,
          sessionStore: undefined,
          storePathOverride: undefined,
        }),
      );

      expect(seen).toEqual([
        { stream: "thinking", text: "step 1. ", delta: "step 1. " },
        { stream: "thinking", text: "step 1. step 2.", delta: "step 2." },
        { stream: "assistant", text: "Hello ", delta: "Hello " },
        { stream: "assistant", text: "Hello world", delta: "world" },
      ]);
    } finally {
      off();
    }
  });
});
