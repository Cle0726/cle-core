// C.le. coverage for Super Pinkie patch apply-retry-user-preservation (K3 #15).
// When before_agent_finalize rejects a lane's first answer, the retry suppresses its own
// synthetic user input, so the real user turn must stay on disk and must not be sent twice.
import type { AgentMessage } from "openclaw/plugin-sdk/agent-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanupTempPaths,
  createContextEngineAttemptRunner,
  createContextEngineBootstrapAndAssemble,
  getHoisted,
  preloadRunEmbeddedAttemptForTests,
  resetEmbeddedAttemptHarness,
} from "./attempt.spawn-workspace.test-support.js";

const hoisted = getHoisted();
type PendingSessionManager = typeof hoisted.sessionManager & {
  flushed?: boolean;
  getEntries?: () => unknown[];
};
const sessionManager = hoisted.sessionManager as PendingSessionManager;

const LANE_KEY = "agent:main:guildchat:channel:c-le-retry";
const PROJECT_LANE_KEY = "agent:project:guildchat:channel:c-le-retry";
const OTHER_KEY = "agent:ops:guildchat:channel:c-le-retry";

const userEntry = {
  type: "message",
  id: "user-1",
  parentId: null,
  message: { role: "user", content: "first real question", timestamp: 1 },
};

type TerminalDelivery = (event: {
  messages: AgentMessage[];
  willRetry: boolean;
  lastAssistant?: AgentMessage;
  assistantTexts: readonly string[];
  hasAssistantVisibleText: boolean;
  isError: boolean;
  incompleteTerminalAssistant: boolean;
  hadDeterministicSideEffect: boolean;
}) => Promise<unknown>;

function prepareCall(index = 0): Record<string, unknown> {
  const call = hoisted.prepareSessionManagerForRunCalls[index];
  if (!call || typeof call !== "object") {
    throw new Error(`prepareSessionManagerForRun call ${index} missing`);
  }
  return call as Record<string, unknown>;
}

describe("C.le. retry user preservation (apply-retry-user-preservation)", () => {
  const tempPaths: string[] = [];

  beforeAll(async () => {
    await preloadRunEmbeddedAttemptForTests();
  });

  beforeEach(() => {
    resetEmbeddedAttemptHarness();
  });

  afterEach(async () => {
    delete sessionManager.flushed;
    delete sessionManager.getEntries;
    await cleanupTempPaths(tempPaths);
    vi.restoreAllMocks();
  });

  async function runRejectedFirstAnswer(opts: {
    sessionKey: string;
    flushed?: boolean;
    entries: unknown[];
  }) {
    const runBeforeAgentFinalize = vi.fn(async () => ({
      action: "revise" as const,
      reason: "C.le. please revise",
    }));
    hoisted.getGlobalHookRunnerMock.mockReturnValue({
      hasHooks: vi.fn((name: string) => name === "before_agent_finalize"),
      runBeforeAgentFinalize,
      runBeforePromptBuild: vi.fn(async () => undefined),
      runBeforeAgentStart: vi.fn(async () => undefined),
    });
    let onBeforeTerminalDelivery: TerminalDelivery | undefined;
    const defaultSubscribe = hoisted.subscribeEmbeddedAgentSessionMock.getMockImplementation();
    hoisted.subscribeEmbeddedAgentSessionMock.mockImplementation((subscribeParams) => {
      onBeforeTerminalDelivery = (
        subscribeParams as { onBeforeTerminalDelivery?: TerminalDelivery }
      ).onBeforeTerminalDelivery;
      if (!defaultSubscribe) {
        throw new Error("default subscription mock missing");
      }
      return defaultSubscribe(subscribeParams);
    });
    if (opts.flushed !== undefined) {
      sessionManager.flushed = opts.flushed;
    }
    sessionManager.getEntries = vi.fn(() => opts.entries);
    const deliveries: unknown[] = [];

    const result = await createContextEngineAttemptRunner({
      contextEngine: createContextEngineBootstrapAndAssemble(),
      sessionKey: opts.sessionKey,
      tempPaths,
      attemptOverrides: { prompt: "first real question" },
      sessionPrompt: async (session) => {
        const draft = {
          role: "assistant",
          content: [{ type: "text", text: "rejected draft" }],
          timestamp: 2,
        } as unknown as AgentMessage;
        session.messages = [...session.messages, draft];
        if (!onBeforeTerminalDelivery) {
          throw new Error("onBeforeTerminalDelivery was not wired");
        }
        deliveries.push(
          await onBeforeTerminalDelivery({
            messages: session.messages as AgentMessage[],
            willRetry: false,
            lastAssistant: draft,
            assistantTexts: ["rejected draft"],
            hasAssistantVisibleText: true,
            isError: false,
            incompleteTerminalAssistant: false,
            hadDeterministicSideEffect: false,
          }),
        );
      },
    });
    return { result, deliveries, runBeforeAgentFinalize };
  }

  it("flushes the pending real user entry when a lane's first answer is sent back for revision", async () => {
    const { result, deliveries, runBeforeAgentFinalize } = await runRejectedFirstAnswer({
      sessionKey: LANE_KEY,
      flushed: false,
      entries: [userEntry],
    });

    expect(runBeforeAgentFinalize).toHaveBeenCalledTimes(1);
    expect(deliveries).toEqual([{ suppressTerminalDelivery: true }]);
    expect(result.beforeAgentFinalizeRevisionReason).toContain("C.le. please revise");
    // Upstream skips every flush once a revision is requested, so the deferred transcript
    // (header + real user entry) never reaches disk before the retry attempt.
    expect(hoisted.sessionManager.rewriteFile).toHaveBeenCalledTimes(1);
  });

  it("leaves the revision path alone outside the lanes, when already flushed, or without a user entry", async () => {
    for (const opts of [
      { sessionKey: OTHER_KEY, flushed: false, entries: [userEntry] },
      { sessionKey: LANE_KEY, flushed: true, entries: [userEntry] },
      { sessionKey: LANE_KEY, flushed: undefined, entries: [userEntry] },
      {
        sessionKey: LANE_KEY,
        flushed: false,
        entries: [{ type: "custom", id: "c-1", parentId: null, customType: "x", data: {} }],
      },
    ]) {
      hoisted.sessionManager.rewriteFile.mockClear();
      const { result } = await runRejectedFirstAnswer(opts);
      expect(result.beforeAgentFinalizeRevisionReason).toContain("C.le. please revise");
      expect(hoisted.sessionManager.rewriteFile).not.toHaveBeenCalled();
      delete sessionManager.flushed;
    }
  });

  it("keeps the persisted user leaf on a suppressed lane retry and drops only its in-memory copy", async () => {
    hoisted.sessionManager.getLeafEntry.mockReturnValueOnce({
      id: "orphan-leaf",
      parentId: "parent-leaf",
      type: "message",
      message: { role: "user", content: "orphaned ask", timestamp: 3 },
    });
    const seen: { prompt?: string; messages?: unknown[] } = {};

    await createContextEngineAttemptRunner({
      contextEngine: createContextEngineBootstrapAndAssemble(),
      sessionKey: LANE_KEY,
      tempPaths,
      sessionMessages: [
        { role: "user", content: "earlier ask", timestamp: 1 },
        { role: "assistant", content: "earlier reply", timestamp: 2 },
        { role: "user", content: "orphaned ask", timestamp: 3 },
      ] as AgentMessage[],
      attemptOverrides: {
        prompt: "retry instruction",
        suppressNextUserMessagePersistence: true,
      },
      sessionPrompt: async (session, prompt) => {
        seen.prompt = prompt;
        seen.messages = [...session.messages];
        session.messages = [
          ...session.messages,
          { role: "assistant", content: "done", timestamp: 4 },
        ];
      },
    });

    expect(seen.prompt).toContain("orphaned ask");
    expect(hoisted.sessionManager.branch).not.toHaveBeenCalled();
    expect(hoisted.sessionManager.resetLeaf).not.toHaveBeenCalled();
    const seenText = JSON.stringify(seen.messages);
    expect(seenText).toContain("earlier reply");
    // The merged retry prompt already carries the user turn; it is not sent twice.
    expect(seenText).not.toContain("orphaned ask");
  });

  it("still branches away from the orphan leaf outside the lanes or without suppression", async () => {
    for (const opts of [
      { sessionKey: OTHER_KEY, suppress: true },
      { sessionKey: LANE_KEY, suppress: false },
    ]) {
      hoisted.sessionManager.branch.mockClear();
      hoisted.sessionManager.getLeafEntry.mockReturnValueOnce({
        id: "orphan-leaf",
        parentId: "parent-leaf",
        type: "message",
        message: { role: "user", content: "orphaned ask", timestamp: 3 },
      });
      await createContextEngineAttemptRunner({
        contextEngine: createContextEngineBootstrapAndAssemble(),
        sessionKey: opts.sessionKey,
        tempPaths,
        attemptOverrides: {
          prompt: "retry instruction",
          ...(opts.suppress ? { suppressNextUserMessagePersistence: true } : {}),
        },
      });
      expect(hoisted.sessionManager.branch).toHaveBeenCalledWith("parent-leaf");
    }
  });

  it("asks prepareSessionManagerForRun to keep a pending user only on suppressed lane retries", async () => {
    const cases: Array<{ sessionKey: string; suppress: boolean; expected: boolean }> = [
      { sessionKey: LANE_KEY, suppress: true, expected: true },
      { sessionKey: PROJECT_LANE_KEY, suppress: true, expected: true },
      { sessionKey: OTHER_KEY, suppress: true, expected: false },
      { sessionKey: LANE_KEY, suppress: false, expected: false },
    ];
    for (const [index, testCase] of cases.entries()) {
      await createContextEngineAttemptRunner({
        contextEngine: createContextEngineBootstrapAndAssemble(),
        sessionKey: testCase.sessionKey,
        tempPaths,
        attemptOverrides: testCase.suppress ? { suppressNextUserMessagePersistence: true } : {},
      });
      expect(hoisted.prepareSessionManagerForRunCalls).toHaveLength(index + 1);
      expect(prepareCall(index).preservePendingUser).toBe(testCase.expected);
    }
  });
});
