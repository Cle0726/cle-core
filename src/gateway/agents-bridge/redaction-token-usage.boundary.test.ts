// K8-0 (K8-0-audit S3): the agents-bridge event projection used to strip every
// top-level key matching /token/i, which silently dropped token-usage counters
// such as tokenUsage / turnTokenUsage / inputTokens. This test drives real
// events through the bridge factory and checks that usage fields survive while
// actual credential fields are still redacted.
import { describe, expect, it } from "vitest";
import { createThreadEventStore, type ThreadEventEnvelope } from "../thread-events.js";
import { createThreadLifecycleTracker } from "../thread-lifecycle.js";
import { createAgentsBridge, type ExternalProviderName } from "./index.js";
import { createAdapterEvent, type AdapterEvent } from "./provider-adapter.js";

// Minimal in-memory SessionRuntime: nothing spawns, nothing touches the network.
function createFakeRuntime(): {
  runtime: Record<string, unknown>;
  push: (event: AdapterEvent) => void;
} {
  const queue: AdapterEvent[] = [];
  const waiters: Array<(value: IteratorResult<AdapterEvent, undefined>) => void> = [];
  let closed = false;

  const emit = (event: AdapterEvent) => {
    const waiter = waiters.shift();
    if (waiter) {
      waiter({ value: event, done: false });
    } else {
      queue.push(event);
    }
  };

  async function* events(): AsyncGenerator<AdapterEvent, void, undefined> {
    while (true) {
      const next = queue.shift();
      if (next) {
        yield next;
        continue;
      }
      if (closed) {
        return;
      }
      const result = await new Promise<IteratorResult<AdapterEvent, undefined>>((resolve) => {
        waiters.push(resolve);
      });
      if (result.done) {
        return;
      }
      yield result.value;
    }
  }

  const runtime: Record<string, unknown> = {
    ensureThread: async () => ({ providerThreadId: "provider-thread" }),
    resumeThread: async () => ({}),
    startTurn: async () => ({}),
    steerTurn: async () => ({}),
    interruptTurn: async () => ({}),
    respondToRuntimeRequest: async () => ({}),
    readThreadSnapshot: () => ({ turnStatus: "idle", children: [], pendingApprovals: [] }),
    rollbackThread: async () => ({}),
    forkThread: async () => ({ threadId: "fork" }),
    events,
    closeRuntime: () => {
      closed = true;
      for (const waiter of waiters.splice(0)) {
        waiter({ value: undefined, done: true });
      }
    },
  };

  return { runtime, push: emit };
}

async function collectAfter(
  store: ReturnType<typeof createThreadEventStore>,
  threadId: string,
): Promise<ThreadEventEnvelope[]> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const events = store.replayAfter(threadId).events;
    if (events.length > 0) {
      return [...events];
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  return [...store.replayAfter(threadId).events];
}

async function bridgeWithFake(provider: ExternalProviderName) {
  const fake = createFakeRuntime();
  const store = createThreadEventStore();
  const bridge = createAgentsBridge({
    adapters: { [provider]: fake.runtime } as never,
    threadEventStore: store,
    lifecycleTracker: createThreadLifecycleTracker(store),
  });
  return {
    bridge,
    store,
    push: fake.push,
    close: () => (fake.runtime.closeRuntime as () => void)(),
  };
}

describe("agents-bridge redaction (K8-0 SENSITIVE_KEY)", () => {
  it("keeps token-usage counters while redacting credential fields", async () => {
    const h = await bridgeWithFake("claude");
    try {
      await h.bridge.startSession({ threadId: "t1", provider: "claude" });
      h.push(
        createAdapterEvent("message.updated", {
          threadId: "t1",
          turnId: "u1",
          delta: "hi",
          tokenUsage: 123,
          turnTokenUsage: { inputTokens: 10, outputTokens: 20 },
          inputTokens: 10,
          outputTokens: 20,
          apiKey: "sk-secret",
          accessToken: "abc",
          authorization: "Bearer zzz",
          password: "hunter2",
          secret: "shh",
        }),
      );
      const [event] = await collectAfter(h.store, "t1");
      const payload = event?.payload as Record<string, unknown>;
      // Usage counters survive.
      expect(payload.tokenUsage).toBe(123);
      expect(payload.turnTokenUsage).toEqual({ inputTokens: 10, outputTokens: 20 });
      expect(payload.inputTokens).toBe(10);
      expect(payload.outputTokens).toBe(20);
      // Credentials are gone.
      for (const key of ["apiKey", "accessToken", "authorization", "password", "secret"]) {
        expect(payload).not.toHaveProperty(key);
      }
    } finally {
      h.close();
      await h.bridge.closeAll();
    }
  });

  it.each([
    ["claude", "completed", "turn_completed"],
    ["codex", "failed", "turn_failed"],
    ["antigravity", "interrupted", "turn_failed"],
  ] as const)("preserves and sanitizes %s %s terminal usage", async (provider, status, kind) => {
    const h = await bridgeWithFake(provider);
    try {
      await h.bridge.startSession({ threadId: "summary", provider });
      const usage = {
        inputTokens: 11,
        outputTokens: 0,
        cache_read_input_tokens: 4,
        apiKey: "synthetic-key",
        details: [
          {
            total_tokens: 15,
            reasoning_output_tokens: "synthetic-token",
            accessToken: "synthetic-token",
            credentials: "synthetic-secret",
          },
        ],
      };
      h.push(
        createAdapterEvent("turn.terminal", {
          threadId: "summary",
          turnId: "turn",
          status,
          threadDisposition: "reusable",
          usage,
          ...(status === "failed" ? { failure: { class: "network" }, retry: false } : {}),
        }),
      );
      const terminal = (await collectAfter(h.store, "summary")).find(
        (event) => event.kind === kind,
      );
      expect(terminal?.payload).toStrictEqual({
        provider,
        status,
        turnId: "turn",
        threadDisposition: "reusable",
        ...(status === "failed" ? { failure: { class: "network" }, retry: false } : {}),
        usage: {
          inputTokens: 11,
          outputTokens: 0,
          cache_read_input_tokens: 4,
          details: [{ total_tokens: 15 }],
        },
      });
      expect(usage.apiKey).toBe("synthetic-key");
    } finally {
      h.close();
      await h.bridge.closeAll();
    }
  });

  it("redacts provider token field names that are actually credentials", async () => {
    const h = await bridgeWithFake("codex");
    try {
      await h.bridge.startSession({ threadId: "t2", provider: "codex" });
      h.push(
        createAdapterEvent("message.updated", {
          threadId: "t2",
          turnId: "u2",
          delta: "x",
          token: "durable-gateway-token",
          refreshToken: "refresh-me",
          tokens: { access: "a", refresh: "r" },
          tokensUsed: 99,
          tokenCount: 3,
        }),
      );
      const [event] = await collectAfter(h.store, "t2");
      const payload = event?.payload as Record<string, unknown>;
      // Real credential field names remain redacted.
      expect(payload).not.toHaveProperty("token");
      expect(payload).not.toHaveProperty("refreshToken");
      expect(payload).not.toHaveProperty("tokens");
      // Usage-like names survive.
      expect(payload.tokensUsed).toBe(99);
      expect(payload.tokenCount).toBe(3);
    } finally {
      h.close();
      await h.bridge.closeAll();
    }
  });
});
