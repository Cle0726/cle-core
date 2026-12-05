// Coverage for prompt-cache diagnostic tracking across turns.
import { beforeEach, describe, expect, it } from "vitest";
import {
  beginPromptCacheObservation,
  completePromptCacheObservation,
  resetPromptCacheObservabilityForTest,
} from "./prompt-cache-observability.js";

describe("prompt cache observability", () => {
  const readTool = { name: "read" };
  const writeTool = { name: "write" };
  const fixture = {
    sessionId: "session-1",
    provider: "openai",
    modelId: "gpt-5.4",
    modelApi: "openai-responses",
    streamStrategy: "boundary-aware:openai-responses",
    systemPrompt: "stable system",
  };

  beforeEach(() => {
    resetPromptCacheObservabilityForTest();
  });

  it("collects prompt-cache tool names without aborting on unreadable descriptors", () => {
    const unreadableTool = {
      get name(): string {
        throw new Error("tool name getter exploded");
      },
    };

    const { snapshot } = beginPromptCacheObservation({
      ...fixture,
      tools: [{ name: " read " }, { name: "" }, {}, unreadableTool, writeTool],
    });
    expect(snapshot.toolNames).toEqual(["read", "write"]);
  });

  it.each([
    {
      name: "read",
      description: "Read a file, including large files",
      parameters: { type: "object" },
    },
    { name: "read", description: "Read a file", parameters: { type: "array" } },
  ])("detects a changed tool definition without recording its raw content", (changedTool) => {
    const first = beginPromptCacheObservation({
      ...fixture,
      tools: [{ name: "read", description: "Read a file", parameters: { type: "object" } }],
    });
    completePromptCacheObservation({ sessionId: fixture.sessionId, usage: { cacheRead: 5_000 } });

    const second = beginPromptCacheObservation({ ...fixture, tools: [changedTool] });
    expect(second.snapshot.toolDigest).not.toBe(first.snapshot.toolDigest);
    expect(JSON.stringify(second.snapshot)).not.toContain(changedTool.description);
    expect(
      completePromptCacheObservation({ sessionId: fixture.sessionId, usage: { cacheRead: 500 } }),
    ).toEqual({
      previousCacheRead: 5_000,
      cacheRead: 500,
      changes: [{ code: "tools", detail: "tool descriptions or parameter schemas changed" }],
    });
  });

  it("tracks cache-relevant changes and reports a real cache-read drop", () => {
    // Observability only emits when a material cache-read drop follows a tracked
    // cache-affecting change.
    const first = beginPromptCacheObservation({
      sessionId: "session-1",
      sessionKey: "agent:main",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      cacheRetention: "long",
      streamStrategy: "boundary-aware:openai-responses",
      transport: "sse",
      systemPrompt: "stable system",
      tools: [readTool, writeTool],
    });

    expect(first.changes).toBeNull();
    expect(
      completePromptCacheObservation({
        sessionId: "session-1",
        sessionKey: "agent:main",
        usage: { cacheRead: 8_000 },
      }),
    ).toBeNull();

    const second = beginPromptCacheObservation({
      sessionId: "session-1",
      sessionKey: "agent:main",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      cacheRetention: "short",
      streamStrategy: "boundary-aware:openai-responses",
      transport: "websocket",
      systemPrompt: "stable system with hook change",
      tools: [readTool, writeTool],
    });

    expect(second.changes?.map((change) => change.code)).toEqual([
      "cacheRetention",
      "transport",
      "systemPrompt",
    ]);

    expect(
      completePromptCacheObservation({
        sessionId: "session-1",
        sessionKey: "agent:main",
        usage: { cacheRead: 2_000 },
      }),
    ).toEqual({
      previousCacheRead: 8_000,
      cacheRead: 2_000,
      changes: [
        { code: "cacheRetention", detail: "long -> short" },
        { code: "transport", detail: "sse -> websocket" },
        { code: "systemPrompt", detail: "system prompt digest changed" },
      ],
    });
  });

  it("suppresses cache-break events for small drops", () => {
    beginPromptCacheObservation({
      sessionId: "session-1",
      provider: "anthropic",
      modelId: "claude-sonnet-4-6",
      modelApi: "anthropic-messages",
      streamStrategy: "boundary-aware:anthropic-messages",
      systemPrompt: "stable system",
      tools: [readTool],
    });
    completePromptCacheObservation({
      sessionId: "session-1",
      usage: { cacheRead: 5_000 },
    });

    beginPromptCacheObservation({
      sessionId: "session-1",
      provider: "anthropic",
      modelId: "claude-sonnet-4-6",
      modelApi: "anthropic-messages",
      streamStrategy: "boundary-aware:anthropic-messages",
      systemPrompt: "stable system",
      tools: [readTool],
    });

    expect(
      completePromptCacheObservation({
        sessionId: "session-1",
        usage: { cacheRead: 4_600 },
      }),
    ).toBeNull();
  });

  it("detects reordered tools even when the definitions are identical", () => {
    beginPromptCacheObservation({
      sessionId: "session-1",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      streamStrategy: "boundary-aware:openai-responses",
      systemPrompt: "stable system",
      tools: [readTool, writeTool],
    });
    completePromptCacheObservation({
      sessionId: "session-1",
      usage: { cacheRead: 8_000 },
    });

    const second = beginPromptCacheObservation({
      sessionId: "session-1",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      streamStrategy: "boundary-aware:openai-responses",
      systemPrompt: "stable system",
      tools: [writeTool, readTool],
    });

    expect(second.changes).toEqual([{ code: "tools", detail: "tool names or order changed" }]);
  });

  it("tracks recurring prompt-cache affinity across rotating session ids", () => {
    // Cron-style isolated runs use promptCacheKey to carry cache affinity across
    // new session ids.
    beginPromptCacheObservation({
      sessionId: "isolated-run-1",
      promptCacheKey: "openclaw-cron-stable-cache-key",
      sessionKey: "agent:cron:run:isolated-run-1",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      streamStrategy: "boundary-aware:openai-responses",
      systemPrompt: "stable system",
      tools: [readTool],
    });
    completePromptCacheObservation({
      sessionId: "isolated-run-1",
      promptCacheKey: "openclaw-cron-stable-cache-key",
      sessionKey: "agent:cron:run:isolated-run-1",
      usage: { cacheRead: 8_000 },
    });

    const nextRun = beginPromptCacheObservation({
      sessionId: "isolated-run-2",
      promptCacheKey: "openclaw-cron-stable-cache-key",
      sessionKey: "agent:cron:run:isolated-run-2",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      streamStrategy: "boundary-aware:openai-responses",
      systemPrompt: "stable system",
      tools: [readTool],
    });

    expect(nextRun.previousCacheRead).toBe(8_000);
    expect(nextRun.changes).toBeNull();
  });

  it("evicts old tracker entries when the tracker map grows past the soft cap", () => {
    beginPromptCacheObservation({
      sessionId: "session-0",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      streamStrategy: "boundary-aware:openai-responses",
      systemPrompt: "stable system",
      tools: [readTool],
    });
    completePromptCacheObservation({
      sessionId: "session-0",
      usage: { cacheRead: 8_000 },
    });

    for (let index = 1; index <= 513; index += 1) {
      beginPromptCacheObservation({
        sessionId: `session-${index}`,
        provider: "openai",
        modelId: "gpt-5.4",
        modelApi: "openai-responses",
        streamStrategy: "boundary-aware:openai-responses",
        systemPrompt: `stable system ${index}`,
        tools: [readTool],
      });
    }

    const restarted = beginPromptCacheObservation({
      sessionId: "session-0",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      streamStrategy: "boundary-aware:openai-responses",
      systemPrompt: "stable system",
      tools: [readTool],
    });

    expect(restarted.previousCacheRead).toBeNull();
    expect(restarted.changes).toBeNull();
  });

  it("ignores missing usage and preserves the previous cache-read baseline", () => {
    beginPromptCacheObservation({
      sessionId: "session-1",
      sessionKey: "agent:main",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      cacheRetention: "long",
      streamStrategy: "boundary-aware:openai-responses",
      transport: "sse",
      systemPrompt: "stable system",
      tools: [readTool],
    });
    completePromptCacheObservation({
      sessionId: "session-1",
      sessionKey: "agent:main",
      usage: { cacheRead: 8_000 },
    });

    beginPromptCacheObservation({
      sessionId: "session-1",
      sessionKey: "agent:main",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      cacheRetention: "short",
      streamStrategy: "boundary-aware:openai-responses",
      transport: "websocket",
      systemPrompt: "stable system with hook change",
      tools: [readTool],
    });

    expect(
      completePromptCacheObservation({
        sessionId: "session-1",
        sessionKey: "agent:main",
      }),
    ).toBeNull();

    const resumed = beginPromptCacheObservation({
      sessionId: "session-1",
      sessionKey: "agent:main",
      provider: "openai",
      modelId: "gpt-5.4",
      modelApi: "openai-responses",
      cacheRetention: "short",
      streamStrategy: "boundary-aware:openai-responses",
      transport: "websocket",
      systemPrompt: "stable system with hook change",
      tools: [readTool],
    });

    expect(resumed.previousCacheRead).toBe(8_000);
    expect(resumed.changes).toBeNull();

    expect(
      completePromptCacheObservation({
        sessionId: "session-1",
        sessionKey: "agent:main",
        usage: { cacheRead: 2_000 },
      }),
    ).toEqual({
      previousCacheRead: 8_000,
      cacheRead: 2_000,
      changes: null,
    });
  });
});
