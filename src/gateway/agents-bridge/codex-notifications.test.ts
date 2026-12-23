// K8 §3.2: Codex adapter must consume the real app-server notification families,
// route approvals by method, and negotiate capabilities at initialize. Fake process
// only — no installed CLI, no account, no credential reads.
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  CodexTransport,
  createCodexAdapter,
  type CodexChildProcess,
  type CodexSpawn,
} from "./codex.js";
import type { AdapterEvent } from "./provider-adapter.js";

const fake = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify(x) + '\\n');
let lastResponse, initP;
readline.createInterface({input: process.stdin}).on('line', line => {
  const x = JSON.parse(line), p = x.params || {};
  if (x.id === 77 && Object.hasOwn(x, 'result')) { lastResponse = x.result; return; }
  if (x.method === 'initialize') { initP = x.params; send({id:x.id,result:{}}); }
  if (x.method === 'test/initParams') send({id:x.id,result:{params:initP}});
  if (x.method === 'thread/start') send({id:x.id,result:{thread:{id:'native-parent'}}});
  if (x.method === 'turn/start') send({id:x.id,result:{turn:{id:'native-turn'}}});
  if (x.method === 'request') {
    send({id:77,method:p.method,params:{threadId:'native-parent',turnId:'native-turn',itemId:'item-1',cwd:'/repo',command:'echo hi',...p.params}});
    send({id:x.id,result:{}});
  }
  if (x.method === 'echo') {
    // Runs after the adapter has already answered request 77 to the fake.
    send({id:x.id,result:{response:lastResponse}});
  }
  if (x.method === 'emit') { send({method:p.method,params:{threadId:'native-parent',turnId:'native-turn',...p.params}}); send({id:x.id,result:{}}); }
  if (x.method && x.method.startsWith('test/')) send({id:x.id,result:{}});
});`;
const spawnFake: CodexSpawn = () =>
  spawn(process.execPath, ["-e", fake], {
    stdio: ["pipe", "pipe", "ignore"],
  }) as unknown as CodexChildProcess;

type Fixture = {
  adapter: ReturnType<typeof createCodexAdapter>;
  events: () => Promise<AdapterEvent[]>;
  emit: (method: string, params?: Record<string, unknown>) => Promise<void>;
  request: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  dispose: () => Promise<void>;
};

async function fixture(): Promise<Fixture> {
  const adapter = createCodexAdapter({ spawnImpl: spawnFake });
  const captured: AdapterEvent[] = [];
  const pump = (async () => {
    for await (const event of adapter.events()) {
      captured.push(event);
    }
  })();
  const control = (method: string, params?: Record<string, unknown>) =>
    adapter.transport.request(method, params);
  await adapter.ensureThread({ threadId: "parent" });
  await adapter.startTurn({ threadId: "parent", turnId: "turn" });
  return {
    adapter,
    events: async () => {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      return [...captured];
    },
    emit: async (method, params) => {
      await control("emit", { method, params });
    },
    request: control,
    dispose: async () => {
      adapter.close();
      await pump;
    },
  };
}

describe("codex real notifications", () => {
  it("only tool items project node and turn-item lifecycle events", async () => {
    const f = await fixture();
    try {
      const tools = ["commandExecution", "fileChange", "mcpToolCall", "collabAgentToolCall"];
      for (const phase of ["started", "completed"]) {
        for (const type of ["userMessage", "agentMessage", "reasoning", ...tools]) {
          await f.emit(`item/${phase}`, { item: { id: type, type } });
        }
      }
      const events = await f.events();
      for (const kind of ["node.updated", "turn_item.updated"]) {
        expect(events.filter((e) => e.kind === kind).map((e) => [e.item, e.status])).toEqual(
          ["running", "completed"].flatMap((status) =>
            tools.map((type) => [{ id: type, type }, status]),
          ),
        );
      }
    } finally {
      await f.dispose();
    }
  });

  it("projects only defined, public Codex quota fields and drops empty notices", async () => {
    const f = await fixture();
    try {
      const notify = (rateLimits: Record<string, unknown>) =>
        f.emit("account/rateLimits/updated", { rateLimits });
      const privateFields = {
        balance: 123,
        email: "private@example.invalid",
        account: "private",
        planType: "private",
        apiKey: "private",
      };
      await notify({
        ...privateFields,
        primary: {
          usedPercent: 0,
          windowDurationMins: 300,
          resetsAt: 1900000000,
          ...privateFields,
        },
        secondary: { usedPercent: 90, ...privateFields },
        credits: { hasCredits: true, unlimited: false, ...privateFields },
        rateLimitReachedType: "primary.v1_2-3",
      });
      await notify({ limit: 0, used: null });
      await notify({
        primary: { usedPercent: null },
        secondary: {},
        credits: { ...privateFields, hasCredits: "false" },
        rateLimitReachedType: "x".repeat(65),
      });
      await notify({ rateLimitReachedType: "private@example.invalid", ...privateFields });
      await notify({ rateLimitReachedType: "primary\n" });
      expect(
        (await f.events()).filter((e) => e.rateLimits !== undefined).map((e) => e.rateLimits),
      ).toStrictEqual([
        {
          primary: { usedPercent: 0, windowMinutes: 300, resetsAt: 1900000000 },
          secondary: { usedPercent: 90 },
          credits: { hasCredits: true, unlimited: false },
          reachedType: "primary.v1_2-3",
        },
        { limit: 0 },
      ]);
    } finally {
      await f.dispose();
    }
  });

  it.each([
    ["error", "usageLimitExceeded", "usage_limit"],
    ["turn/completed", "usageLimitExceeded", "usage_limit"],
    ["error", "unauthorized", "auth"],
    ["error", "httpConnectionFailed", "network"],
    ["turn/completed", "responseStreamDisconnected", "network"],
    ["turn/completed", { httpConnectionFailed: { httpStatusCode: 401 } }, "auth"],
    ["error", { httpConnectionFailed: { httpStatusCode: 429 } }, "usage_limit"],
    ["turn/completed", { httpConnectionFailed: { httpStatusCode: 503 } }, "network"],
  ] as const)(
    "classifies %s with %j without retaining provider details",
    async (method, codexErrorInfo, expected) => {
      const f = await fixture();
      try {
        const error = { message: "synthetic private detail", codexErrorInfo, apiKey: "private" };
        await f.emit(
          method,
          method === "error"
            ? { error, willRetry: false }
            : { turn: { id: "native-turn", status: "failed", error } },
        );
        const terminal = (await f.events()).find((e) => e.kind === "turn.terminal");
        expect(terminal?.retry).toBe(false);
        expect(terminal?.failure).toStrictEqual({ class: expected });
        expect(JSON.stringify(terminal)).not.toContain("private");
      } finally {
        await f.dispose();
      }
    },
  );

  it("reasoning deltas are surfaced separately from the reply body", async () => {
    const f = await fixture();
    try {
      await f.emit("item/reasoning/summaryTextDelta", { itemId: "r1", delta: "我先看" });
      await f.emit("item/reasoning/textDelta", { itemId: "r1", delta: "权限" });
      const reasoning = (await f.events()).filter((e) => e.kind === "message.updated");
      expect(reasoning.length).toBe(2);
      expect(reasoning.map((e) => e.thinking)).toEqual(["我先看", "权限"]);
      expect(reasoning.every((e) => e.delta === undefined)).toBe(true);
    } finally {
      await f.dispose();
    }
  });

  it("plan delta and plan updated are projected as plan events", async () => {
    const f = await fixture();
    try {
      await f.emit("item/plan/delta", { delta: "第一步" });
      await f.emit("turn/plan/updated", { plan: ["第一步", "第二步"] });
      const plans = (await f.events()).filter((e) => e.kind === "plan.updated");
      expect(plans.length).toBeGreaterThanOrEqual(2);
      expect(plans[0]?.delta).toBe("第一步");
      expect(plans[1]?.plan).toEqual(["第一步", "第二步"]);
    } finally {
      await f.dispose();
    }
  });

  it("token usage is normalized into the terminal event and never carries provider text", async () => {
    const f = await fixture();
    try {
      await f.emit("thread/tokenUsage/updated", {
        tokenUsage: {
          last: { inputTokens: 100, cachedInputTokens: 30, outputTokens: 20, totalTokens: 120 },
        },
      });
      await f.emit("thread/tokenUsage/updated", {
        tokenUsage: {
          last: { inputTokens: 80, cachedInputTokens: 20, outputTokens: 25, totalTokens: 105 },
        },
      });
      await f.emit("turn/completed", { turn: { id: "native-turn", status: "completed" } });
      const terminal = (await f.events()).find((e) => e.kind === "turn.terminal");
      expect(terminal?.usage).toEqual({
        inputTokens: 100,
        outputTokens: 25,
        cacheReadTokens: 30,
        totalTokens: 120,
      });
      expect(JSON.stringify(terminal)).not.toContain("cachedInputTokens");
    } finally {
      await f.dispose();
    }
  });

  it("guardian review, hook, and diff notifications become bounded turn items", async () => {
    const f = await fixture();
    try {
      await f.emit("item/autoApprovalReview/started", {
        reviewId: "rev-1",
        review: { status: "pending", riskLevel: "high" },
      });
      await f.emit("hook/completed", {
        run: { id: "hook-1", eventName: "PostToolUse", status: "ok" },
      });
      await f.emit("turn/diff/updated", { diff: "*** Begin Patch\n+1\n*** End Patch" });
      const items = (await f.events()).filter((e) => e.kind === "turn_item.updated");
      const types = items.map((e) => (e.item as { type?: string } | undefined)?.type);
      expect(types).toContain("autoApprovalReview");
      expect(types).toContain("hook");
      expect(types).toContain("diff");
      expect(JSON.stringify(items)).not.toContain("*** Begin Patch");
    } finally {
      await f.dispose();
    }
  });

  it("rate limits are reported without account credentials", async () => {
    const f = await fixture();
    try {
      await f.emit("account/rateLimits/updated", {
        rateLimits: { limit: 1000, used: 12, windowMinutes: 60 },
        apiKey: "sk-secret",
      });
      const events = await f.events();
      const notice = events.find(
        (e) => e.kind === "provider_thread.updated" && e.rateLimits !== undefined,
      );
      expect(notice?.rateLimits).toEqual({ limit: 1000, used: 12, windowMinutes: 60 });
      expect(JSON.stringify(events)).not.toContain("sk-secret");
    } finally {
      await f.dispose();
    }
  });
});

describe("codex approval routing", () => {
  it("routes the app-server user-input method as a question and preserves the answer schema", async () => {
    const f = await fixture();
    try {
      await f.request("request", {
        method: "item/tool/requestUserInput",
        params: { questions: [{ id: "q1", header: "颜色", question: "选择颜色？" }] },
      });
      const pending = (await f.events()).find((event) => event.kind === "runtime_request.updated");
      expect(pending?.tool).toBe("user_input");
      expect(pending?.options).toEqual([{ optionId: "q1", name: "选择颜色？", kind: "input" }]);
      const answers = { q1: { answers: ["蓝色"] } };
      await f.adapter.respondToRuntimeRequest({ requestId: 77, decision: { answers } });
      const echoed = (await f.request("echo")) as { response?: unknown };
      expect(echoed.response).toEqual({ answers });
    } finally {
      await f.dispose();
    }
  });

  it("answers a stale user-input request with an empty answer map", async () => {
    const f = await fixture();
    try {
      await f.request("request", {
        method: "item/tool/requestUserInput",
        params: {
          threadId: "unknown-native-thread",
          questions: [{ id: "q1", question: "选择？" }],
        },
      });
      const echoed = (await f.request("echo")) as { response?: unknown };
      expect(echoed.response).toEqual({ answers: {} });
      expect((await f.events()).some((event) => event.kind === "runtime_request.updated")).toBe(
        false,
      );
    } finally {
      await f.dispose();
    }
  });

  for (const [method, tool] of [
    ["item/commandExecution/requestApproval", "exec"],
    ["item/fileChange/requestApproval", "apply_patch"],
    ["item/permissions/requestApproval", "codex_permission_approval"],
    ["requestUserInput", "user_input"],
  ] as const) {
    it(`${method} is tagged for the UI and answered with its own schema`, async () => {
      const f = await fixture();
      try {
        await f.request("request", { method });
        const pending = (await f.events()).find((e) => e.kind === "runtime_request.updated");
        expect(pending?.tool).toBe(tool);
        expect(pending?.source).toBe(tool === "exec" ? "exec_approval" : "session_action_approval");
        expect(Array.isArray(pending?.options)).toBe(true);
        const response = await f.adapter.respondToRuntimeRequest({
          requestId: 77,
          decision: tool === "user_input" ? { answers: { q1: "a1" } } : "accept",
        });
        expect(response).toBeUndefined();
        const echoed = (await f.request("echo")) as { response?: unknown };
        if (tool === "user_input") {
          expect(echoed.response).toEqual({ answers: { q1: "a1" } });
        } else if (tool === "codex_permission_approval") {
          expect(echoed.response).toEqual({ permissions: [], scope: "turn" });
        } else {
          expect(echoed.response).toEqual({ decision: "accept" });
        }
      } finally {
        await f.dispose();
      }
    });
  }

  it("negotiates the experimental API capability at initialize", async () => {
    const f = await fixture();
    try {
      const captured = (await f.request("test/initParams")) as {
        params?: Record<string, unknown>;
      };
      expect(captured.params?.capabilities).toEqual({ experimentalApi: true });
    } finally {
      await f.dispose();
    }
  });
});

describe("CodexTransport still tolerates unknown methods", () => {
  it("does not throw on a notification family it does not model yet", async () => {
    const transport = new CodexTransport({ spawnImpl: spawnFake });
    try {
      await transport.open();
      await transport.request("emit", { method: "brand/new/notification", params: { x: 1 } });
    } finally {
      transport.close();
    }
  });
});
