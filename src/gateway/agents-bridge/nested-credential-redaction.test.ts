import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { createPendingRequestStore } from "../pending-requests.js";
import { createThreadEventStore } from "../thread-events.js";
import { createAgentsBridge, type ExternalProviderName } from "./index.js";
import { createAdapterEvent, type AdapterEvent } from "./provider-adapter.js";

function createHarness(provider: ExternalProviderName = "codex") {
  const threadEventStore = createThreadEventStore();
  const pending = createPendingRequestStore({ threadEventStore });
  const responses: unknown[] = [];
  let deliver: (event: AdapterEvent | AdapterEvent[] | null) => void = () => {};
  const next = new Promise<AdapterEvent | AdapterEvent[] | null>((resolve) => {
    deliver = resolve;
  });
  const runtime = {
    ensureThread: async () => ({ providerThreadId: "test-provider-thread" }),
    resumeThread: async () => ({}),
    startTurn: async () => ({}),
    steerTurn: async () => ({}),
    interruptTurn: async () => ({}),
    respondToRuntimeRequest: async (response: unknown) => {
      responses.push(response);
    },
    readThreadSnapshot: () => ({}),
    rollbackThread: async () => ({}),
    forkThread: async () => ({}),
    async *events() {
      const event = await next;
      if (Array.isArray(event)) {
        yield* event;
      } else if (event) {
        yield event;
      }
    },
  };
  const bridge = createAgentsBridge({
    adapters: { [provider]: runtime } as never,
    threadEventStore,
    pendingRequestStore: pending,
  });
  return {
    bridge,
    pending,
    threadEventStore,
    responses,
    deliver,
    async waitFor(threadId: string, kind: string) {
      for (let i = 0; i < 100; i += 1) {
        const event = threadEventStore
          .replayAfter(threadId)
          .events.find((entry) => entry.kind === kind);
        if (event) {
          return event as typeof event & { payload: Record<string, unknown> };
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1);
        });
      }
      throw new Error(`no ${kind} event was projected`);
    },
    async close() {
      deliver(null);
      await bridge.closeAll();
    },
  };
}
describe("nested external adapter credential fields", () => {
  it("retains ordinary secretary-related nested fields without retaining credentials", async () => {
    const h = createHarness();
    const args = {
      secretary: "assistant",
      secretary_name: "Taylor",
      teamSecretary: "Jordan",
      secretaryPassword: "synthetic-password",
      secretary_token: "synthetic-token",
      secretarySecret: "synthetic-secret",
      clientSecret: "synthetic-secret",
      clientsecret: "synthetic-secret",
      secret_value: "synthetic-secret",
      secretvalue: "synthetic-secret",
      apiKey: "synthetic-key",
    };
    try {
      await h.bridge.startSession({ threadId: "t-normal", provider: "codex" });
      h.deliver(createAdapterEvent("turn_item.updated", { threadId: "t-normal", item: { args } }));
      const projected = await h.waitFor("t-normal", "tool_call");
      expect((projected.payload.item as { args: unknown }).args).toEqual({
        secretary: "assistant",
        secretary_name: "Taylor",
        teamSecretary: "Jordan",
      });
      expect(args.secretaryPassword).toBe("synthetic-password");
    } finally {
      await h.close();
    }
  });

  it("preserves ordinary top-level and nested usage fields while redacting credential names", async () => {
    const h = createHarness();
    try {
      await h.bridge.startSession({ threadId: "t-root-policy", provider: "codex" });
      h.deliver(
        createAdapterEvent("turn_item.updated", {
          threadId: "t-root-policy",
          secretary: "assistant",
          secretaryPassword: "synthetic-password",
          secretary_token: "synthetic-token",
          input_tokens: 3,
          output_tokens: "synthetic-token",
          tokenUsage: 5,
          item: { usage: { input_tokens: 7 } },
        }),
      );
      const projected = await h.waitFor("t-root-policy", "tool_call");
      expect({
        secretary: projected.payload.secretary,
        input_tokens: projected.payload.input_tokens,
        tokenUsage: projected.payload.tokenUsage,
      }).toEqual({ secretary: "assistant", input_tokens: 3, tokenUsage: 5 });
      expect(projected.payload).not.toHaveProperty("secretaryPassword");
      expect(projected.payload).not.toHaveProperty("secretary_token");
      expect(projected.payload).not.toHaveProperty("output_tokens");
      expect(projected.payload.item).toEqual({ usage: { input_tokens: 7 } });
    } finally {
      await h.close();
    }
  });

  it("projects deep JSON accepted by the store on a normal Node stack", () => {
    const script = `
      import { createAgentsBridge } from './src/gateway/agents-bridge/index.ts';
      import { createAdapterEvent } from './src/gateway/agents-bridge/provider-adapter.ts';
      import { createThreadEventStore } from './src/gateway/thread-events.ts';
      let item = { value: 'visible', apiKey: 'synthetic-key' };
      const originalLeaf = item;
      for (let i = 0; i < 3000; i += 1) item = { child: item };
      let baselineAccepted = true;
      try { createThreadEventStore().append('before', 'tool_call', { item }); }
      catch { baselineAccepted = false; }
      let deliver;
      const next = new Promise(resolve => { deliver = resolve; });
      const runtime = {
        ensureThread: async () => ({}), resumeThread: async () => ({}),
        startTurn: async () => ({}), steerTurn: async () => ({}),
        interruptTurn: async () => ({}), respondToRuntimeRequest: async () => ({}),
        readThreadSnapshot: () => ({}), rollbackThread: async () => ({}),
        forkThread: async () => ({}), async *events() { yield await next; },
      };
      const store = createThreadEventStore();
      const bridge = createAgentsBridge({ adapters: { codex: runtime }, threadEventStore: store });
      await bridge.startSession({ threadId: 't-deep', provider: 'codex' });
      deliver(createAdapterEvent('turn_item.updated', { threadId: 't-deep', item }));
      await new Promise(resolve => setTimeout(resolve, 30));
      const projected = store.replayAfter('t-deep').events.find(event => event.kind === 'tool_call');
      let leaf = projected?.payload?.item;
      for (let i = 0; i < 3000 && leaf; i += 1) leaf = leaf.child;
      const redacted = leaf?.value === 'visible' && !Object.hasOwn(leaf, 'apiKey');
      console.log(JSON.stringify({ baselineAccepted, delivered: Boolean(projected), redacted,
        originalUnchanged: originalLeaf.apiKey === 'synthetic-key' }));
      await bridge.closeAll();
    `;
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", script],
      {
        cwd: process.cwd(),
        env: { ...process.env, TSX_DISABLE_CACHE: "1" },
        encoding: "utf8",
        timeout: 30_000,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      baselineAccepted: true,
      delivered: true,
      redacted: true,
      originalUnchanged: true,
    });
  });

  it("keeps accepting later events after a cyclic non-JSON input", async () => {
    const h = createHarness();
    const cyclic: { self?: unknown; apiKey: string } = { apiKey: "synthetic-key" };
    cyclic.self = cyclic;
    try {
      await h.bridge.startSession({ threadId: "t-cycle", provider: "codex" });
      h.deliver([
        createAdapterEvent("turn_item.updated", { threadId: "t-cycle", item: cyclic }),
        createAdapterEvent("turn_item.updated", { threadId: "t-cycle", item: { value: "next" } }),
      ]);
      const projected = await h.waitFor("t-cycle", "tool_call");
      expect(projected.payload.item).toEqual({ value: "next" });
      expect(cyclic.self).toBe(cyclic);
      expect(cyclic.apiKey).toBe("synthetic-key");
    } finally {
      await h.close();
    }
  });

  it("preserves the JSON representation of non-JSON Date objects", async () => {
    const h = createHarness();
    const at = new Date("2026-01-01T00:00:00.000Z");
    try {
      await h.bridge.startSession({ threadId: "t-date", provider: "codex" });
      h.deliver(createAdapterEvent("turn_item.updated", { threadId: "t-date", item: { at } }));
      const projected = await h.waitFor("t-date", "tool_call");
      expect(JSON.stringify(projected.payload.item)).toBe('{"at":"2026-01-01T00:00:00.000Z"}');
      expect(at.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    } finally {
      await h.close();
    }
  });

  it("redacts nested tool data while preserving usage and the source event", async () => {
    const h = createHarness();
    const item = {
      id: "tool-1",
      args: {
        apiKey: "synthetic-key",
        inputTokens: 3,
        input_tokens: 4,
        output_tokens: "synthetic-token",
        entries: [{ authorization: "synthetic-auth", value: "visible" }],
      },
    };
    try {
      await h.bridge.startSession({ threadId: "t1", provider: "codex" });
      h.deliver(
        createAdapterEvent("turn_item.updated", {
          threadId: "t1",
          accessToken: "synthetic-token",
          item,
        }),
      );
      const projected = await h.waitFor("t1", "tool_call");
      expect(projected.payload).not.toHaveProperty("accessToken");
      expect(projected.payload.item).toEqual({
        id: "tool-1",
        args: { inputTokens: 3, input_tokens: 4, entries: [{ value: "visible" }] },
      });
      expect(item.args.apiKey).toBe("synthetic-key");
    } finally {
      await h.close();
    }
  });

  it("sanitizes data keys without altering an object prototype", async () => {
    const h = createHarness();
    const args = JSON.parse(
      '{"__proto__":{"accessToken":"synthetic-token","value":"kept"},"command":"echo ok"}',
    ) as Record<string, unknown>;
    try {
      await h.bridge.startSession({ threadId: "t-proto", provider: "codex" });
      h.deliver(createAdapterEvent("turn_item.updated", { threadId: "t-proto", item: { args } }));
      const projected = await h.waitFor("t-proto", "tool_call");
      const clean = (projected.payload.item as { args: Record<string, unknown> }).args;
      expect(Object.getPrototypeOf(clean)).toBe(Object.prototype);
      expect(Object.hasOwn(clean, "__proto__")).toBe(true);
      expect(Object.getOwnPropertyDescriptor(clean, "__proto__")?.value).toEqual({ value: "kept" });
    } finally {
      await h.close();
    }
  });
  it("redacts pending approval projections but keeps approval routing usable", async () => {
    const h = createHarness("antigravity");
    const toolCall = { id: "tool-2", args: { password: "synthetic-password", command: "echo ok" } };
    try {
      await h.bridge.startSession({ threadId: "t2", provider: "antigravity" });
      h.deliver(
        createAdapterEvent("runtime_request.updated", {
          threadId: "t2",
          requestId: "request-1",
          status: "pending",
          toolCall,
          options: [{ optionId: "allow-once", kind: "allow_once", token: "synthetic-token" }],
        }),
      );
      const projected = await h.waitFor("t2", "approval_request");
      const cleanTool = { id: "tool-2", args: { command: "echo ok" } };
      const cleanOptions = [{ optionId: "allow-once", kind: "allow_once" }];
      expect(projected.payload.toolCall).toEqual(cleanTool);
      expect(projected.payload.options).toEqual(cleanOptions);
      const pending = h.pending.get("antigravity:t2:request-1");
      const pendingPayload = pending?.payload as Record<string, unknown> | undefined;
      expect(pendingPayload?.toolCall).toEqual(cleanTool);
      expect(pendingPayload?.options).toEqual(cleanOptions);
      const replayed = await h.waitFor("t2", "pending_request");
      expect((replayed.payload.payload as Record<string, unknown>).toolCall).toEqual(cleanTool);
      expect(JSON.stringify(h.threadEventStore.replayAfter("t2").events)).not.toContain(
        "synthetic-password",
      );
      expect(toolCall.args.password).toBe("synthetic-password");
      await h.bridge.respondApproval({ threadId: "t2", requestId: "request-1", decision: "allow" });
      expect(h.responses).toEqual([{ requestId: "request-1", optionId: "allow-once" }]);
    } finally {
      await h.close();
    }
  });

  it("redacts nested failed-turn and retry fields before recording them", async () => {
    const h = createHarness();
    try {
      await h.bridge.startSession({ threadId: "t3", provider: "codex" });
      h.deliver(
        createAdapterEvent("turn.terminal", {
          threadId: "t3",
          status: "failed",
          threadDisposition: "reusable",
          failure: { class: "network", details: { accessToken: "synthetic-token", code: 502 } },
          retry: { delay: 5, config: { apiKey: "synthetic-key" } },
        }),
      );
      const projected = await h.waitFor("t3", "turn_failed");
      expect(projected.payload.failure).toEqual({ class: "network", details: { code: 502 } });
      expect(projected.payload.retry).toEqual({ delay: 5, config: {} });
    } finally {
      await h.close();
    }
  });

  it("sanitizes completed approval decisions before storing the resolution", async () => {
    const h = createHarness();
    const decision = { choice: "allow", details: { apiKey: "synthetic-key", note: "kept" } };
    try {
      await h.bridge.startSession({ threadId: "t-resolution", provider: "codex" });
      h.deliver([
        createAdapterEvent("runtime_request.updated", {
          threadId: "t-resolution",
          requestId: "request-2",
          status: "pending",
        }),
        createAdapterEvent("runtime_request.updated", {
          threadId: "t-resolution",
          requestId: "request-2",
          status: "completed",
          decision,
        }),
      ]);
      const pendingId = "codex:t-resolution:request-2";
      for (let i = 0; i < 100 && h.pending.get(pendingId)?.state !== "resolved"; i += 1) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1);
        });
      }
      expect(h.pending.get(pendingId)?.resolution).toEqual({
        decision: { choice: "allow", details: { note: "kept" } },
      });
      expect(JSON.stringify(h.threadEventStore.replayAfter("t-resolution").events)).not.toContain(
        "synthetic-key",
      );
      expect(decision.details.apiKey).toBe("synthetic-key");
    } finally {
      await h.close();
    }
  });
});
