import { spawn } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { type AdapterTrapControls, runAdapterTraps } from "./adapter-traps.test-helper.js";
import {
  CodexAdapter,
  CodexTransport,
  createCodexAdapter,
  type CodexChildProcess,
  type CodexSpawn,
} from "./codex.js";
import {
  assertSessionRuntime,
  type AdapterEvent,
  type SessionRuntime,
} from "./provider-adapter.js";

// This is a separate fake process, never the installed CLI or an account.
const fake = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify(x) + '\\n');
readline.createInterface({input: process.stdin}).on('line', line => {
  const x = JSON.parse(line);
  if (x.method === 'initialize') send({id:x.id,result:{}});
  if (x.method === 'thread/start') { send({method:'thread/started',params:{thread:{id:'parent'}}}); send({id:x.id,result:{thread:{id:'parent'}}}); }
  if (x.method === 'turn/start') send({id:x.id,error:{code:429,message:'rate limit',data:{resetAt:'2030-01-01T00:00:00Z'}}});
  if (x.method === 'die') process.exit(1);
  if (x.method === 'trigger/approval') { send({method:'item/commandExecution/requestApproval',id:99,params:{threadId:'parent'}}); send({id:x.id,result:{}}); }
  if (x.id === 99 && x.result) send({method:'fake/approvalResult',params:{decision:x.result.decision}});
  if (x.method === 'fail/structured') send({id:x.id,error:{code:-32000,message:'synthetic private detail',...x.params}});
  if (x.method === 'fail/auth') send({id:x.id,error:{code:401,message:'login expired'}});
  if (x.method === 'fail/network') send({id:x.id,error:{code:-1,message:'ECONNRESET'}});
  if (x.method === 'fail/interrupted') send({id:x.id,error:{code:-1,message:'interrupted'}});
});`;
const spawnFake: CodexSpawn = () =>
  spawn(process.execPath, ["-e", fake], {
    stdio: ["pipe", "pipe", "ignore"],
  }) as unknown as CodexChildProcess;

describe("codex transport", () => {
  it("local app-server handshake, notifications, and sanitized quota errors", async () => {
    const notifications: Array<Record<string, unknown>> = [];
    const transport = new CodexTransport({
      spawnImpl: spawnFake,
      onNotification: (value) => notifications.push(value as Record<string, unknown>),
    });
    try {
      await transport.open();
      const started = (await transport.request("thread/start")) as { thread: { id: string } };
      expect(started.thread.id).toBe("parent");
      expect(notifications[0]?.method).toBe("thread/started");
      await expect(transport.request("turn/start")).rejects.toMatchObject({
        failure: { class: "usage_limit", resetAt: "2030-01-01T00:00:00Z" },
        message: "Codex request failed",
      });
    } finally {
      transport.close();
    }
  });

  it("classifies structured RPC failures without exposing their payload", async () => {
    const transport = new CodexTransport({ spawnImpl: spawnFake });
    try {
      await transport.open();
      for (const [params, expected] of [
        [{ codexErrorInfo: "usageLimitExceeded" }, "usage_limit"],
        [{ data: { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } } } }, "auth"],
        [{ data: { codexErrorInfo: "responseStreamDisconnected" } }, "network"],
      ] as const) {
        await expect(transport.request("fail/structured", params)).rejects.toMatchObject({
          message: "Codex request failed",
          failure: { class: expected },
        });
      }
    } finally {
      transport.close();
    }
  });

  it("closing rejects pending calls", async () => {
    const transport = new CodexTransport({ spawnImpl: spawnFake });
    try {
      await transport.open();
      const pending = transport.request("never/respond");
      transport.close();
      await expect(pending).rejects.toThrow(/closed/);
    } finally {
      transport.close();
    }
  });

  it("an exited app-server can be opened again", async () => {
    const transport = new CodexTransport({ spawnImpl: spawnFake });
    try {
      await transport.open();
      await expect(transport.request("die")).rejects.toThrow(/closed/);
      await transport.open();
      const started = (await transport.request("thread/start")) as { thread: { id: string } };
      expect(started.thread.id).toBe("parent");
    } finally {
      transport.close();
    }
  });

  it("a cancelled initialization cannot close the replacement process", async () => {
    const transport = new CodexTransport({ spawnImpl: spawnFake });
    try {
      const first = transport.open();
      transport.close();
      const second = transport.open();
      await expect(first).rejects.toThrow(/closed/);
      await second;
      const started = (await transport.request("thread/start")) as { thread: { id: string } };
      expect(started.thread.id).toBe("parent");
    } finally {
      transport.close();
    }
  });

  it("provider approval requests and responses travel through the fake process", async () => {
    const observed: Array<Record<string, unknown>> = [];
    const transport = new CodexTransport({
      spawnImpl: spawnFake,
      onRequest: (request) => transport.respond(request.id as number, { decision: "accept" }),
      onNotification: (notification) => observed.push(notification as Record<string, unknown>),
    });
    try {
      await transport.open();
      await transport.request("trigger/approval");
      // A following request provides a protocol barrier after the approval response.
      await transport.request("thread/start");
      expect(
        observed.some(
          (value) =>
            value.method === "fake/approvalResult" &&
            (value.params as { decision?: string } | undefined)?.decision === "accept",
        ),
      ).toBe(true);
    } finally {
      transport.close();
    }
  });

  it("authentication, network, and interruption errors are classified without messages", async () => {
    const transport = new CodexTransport({ spawnImpl: spawnFake });
    try {
      await transport.open();
      for (const [kind, expected] of [
        ["auth", "auth"],
        ["network", "network"],
        ["interrupted", "interrupted"],
      ] as const) {
        await expect(transport.request(`fail/${kind}`)).rejects.toMatchObject({
          failure: { class: expected },
          message: "Codex request failed",
        });
      }
    } finally {
      transport.close();
    }
  });

  it("close() clears state, fires onDisconnect, and reopens when kill() throws EPERM", async () => {
    const disconnects: Array<string | undefined> = [];
    const originalKills: Array<() => unknown> = [];
    const emitExits: Array<() => void> = [];
    let kills = 0;
    const spawnWithThrowingKill: CodexSpawn = (command, args, options) => {
      const child = spawnFake(command, args, options);
      originalKills.push(child.kill.bind(child));
      const listeners: Array<() => void> = [];
      const originalOn = child.on.bind(child);
      child.on = (event, listener) => {
        if (event === "exit") {
          listeners.push(listener);
        }
        return originalOn(event, listener);
      };
      emitExits.push(() => {
        for (const listener of listeners) {
          listener();
        }
      });
      child.kill = () => {
        kills++;
        throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
      };
      return child;
    };
    const transport = new CodexTransport({
      spawnImpl: spawnWithThrowingKill,
      onDisconnect: (diagnostic) => disconnects.push(diagnostic),
    });
    try {
      await transport.open();
      expect(transport.process).not.toBeNull();
      expect(transport.ready).not.toBeNull();
      // A real app-server exit runs disconnected(), whose close() must survive a
      // throwing kill() and still reach onDisconnect().
      emitExits[0]?.();
      expect(kills).toBe(1);
      expect(transport.process).toBeNull();
      expect(transport.ready).toBeNull();
      expect(transport.lines).toBeNull();
      expect(transport.stderr).toBeNull();
      expect(disconnects).toHaveLength(1);
      await transport.open();
      const started = (await transport.request("thread/start")) as { thread: { id: string } };
      expect(started.thread.id).toBe("parent");
    } finally {
      transport.close();
      for (const kill of originalKills) {
        try {
          kill();
        } catch {
          /* already exited */
        }
      }
    }
  });

  it("each Codex transport passes its own environment to the child without reading the directory", async () => {
    const mutableFs = fs as unknown as {
      readFileSync: (file: unknown, ...args: unknown[]) => unknown;
    };
    const read = mutableFs.readFileSync;
    let credentialReads = 0;
    mutableFs.readFileSync = function (file: unknown, ...args: unknown[]) {
      if (String(file).includes("/nonexistent/account-")) {
        credentialReads++;
        throw new Error("credential read forbidden");
      }
      return read.call(this, file, ...args);
    };
    const seen: Array<NodeJS.ProcessEnv | undefined> = [];
    const make = (env: Record<string, string>) =>
      new CodexTransport({
        env,
        spawnImpl: (_command, _args, opts) => {
          seen.push(opts.env);
          return spawnFake();
        },
      });
    const first = make({
      CODEX_HOME: "/nonexistent/account-a",
      OPENAI_BASE_URL: "http://127.0.0.1:1234/v1",
    });
    const second = make({ CODEX_HOME: "/nonexistent/account-b" });
    try {
      await first.open();
      await second.open();
      expect(seen[0]?.CODEX_HOME).toBe("/nonexistent/account-a");
      expect(seen[0]?.OPENAI_BASE_URL).toBe("http://127.0.0.1:1234/v1");
      expect(seen[1]?.CODEX_HOME).toBe("/nonexistent/account-b");
      expect(credentialReads).toBe(0);
    } finally {
      mutableFs.readFileSync = read;
      first.close();
      second.close();
    }
  });
});

const runtimeFake = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify(x) + '\\n');
let deferredStart;
readline.createInterface({input: process.stdin}).on('line', line => {
  const x = JSON.parse(line), p = x.params || {};
  const notify = (method, params) => send({method, params:{threadId:'native-parent', turnId:'native-turn', ...params}});
  if (x.method === 'initialize') send({id:x.id,result:{}});
  if (x.method === 'thread/start' || x.method === 'thread/resume') send({id:x.id,result:{thread:{id:'native-parent'}}});
  if (x.method === 'thread/read') send({id:x.id,result:{thread:{id:'native-parent'}}});
  if (x.method === 'thread/fork') send({id:x.id,result:{thread:{id:'native-fork'}}});
  if (x.method === 'thread/rollback' || x.method === 'turn/steer' || x.method === 'turn/interrupt') send({id:x.id,result:{}});
  if (x.method === 'turn/start') { if (p.input?.[0]?.text === 'slow') deferredStart = x.id; else send({id:x.id,result:{turn:{id:'native-turn'}}}); }
  if (x.method === 'test/release' && deferredStart) { send({id:deferredStart,result:{turn:{id:'native-turn'}}}); deferredStart = null; }
  if (x.method === 'test/output') notify('item/commandExecution/outputDelta',{itemId:'job',delta:p.delta});
  if (x.method === 'test/background/start') notify('item/started',{item:{type:'commandExecution',id:'job'}});
  if (x.method === 'test/background/end') notify('item/completed',{item:{type:'commandExecution',id:'job'}});
  if (x.method === 'test/child') notify('item/started',{item:{type:'collabAgentToolCall',receiverThreadIds:['child']}});
  if (x.method === 'test/parent/end') notify('turn/completed',{turn:{id:'native-turn',status:'completed'}});
  if (x.method === 'test/approval') send({id:99,method:'item/commandExecution/requestApproval',params:{threadId:'native-parent',turnId:'native-turn',itemId:'job'}});
  if (x.method === 'test/fail') notify('error',{error:p.error,willRetry:false});
  if (x.method && x.method.startsWith('test/')) send({id:x.id,result:{}});
});`;
const spawnRuntimeFake: CodexSpawn = () =>
  spawn(process.execPath, ["-e", runtimeFake], {
    stdio: ["pipe", "pipe", "ignore"],
  }) as unknown as CodexChildProcess;

async function fixture() {
  const adapter = createCodexAdapter({ spawnImpl: spawnRuntimeFake });
  assertSessionRuntime(adapter);
  const captured: AdapterEvent[] = [];
  const pump = (async () => {
    for await (const event of adapter.events()) {
      captured.push(event);
    }
  })();
  const control = (name: string, params?: Record<string, unknown>) =>
    adapter.transport.request(`test/${name}`, params);
  await adapter.ensureThread({ threadId: "parent" });
  const controls: AdapterTrapControls = {
    beginBackground: () => control("background/start"),
    completeBackground: () => control("background/end"),
    beginChild: () => control("child"),
    finishParent: () => control("parent/end"),
    openApproval: () => control("approval"),
    fail: (error) => {
      const record = error as { message?: string; resetAt?: string };
      return control("fail", { error: { message: record.message, resetAt: record.resetAt } });
    },
    snapshot: async () => {
      const snapshot = await adapter.readThreadSnapshot({ threadId: "parent" });
      return {
        turnStatus: snapshot.turnStatus,
        children: snapshot.children,
        pendingApprovals: snapshot.pendingApprovals,
      };
    },
    events: async () => {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      return [...captured];
    },
  };
  return {
    runtime: adapter as unknown as SessionRuntime,
    adapter,
    controls,
    dispose: async () => {
      adapter.close();
      await pump;
    },
  };
}

describe("codex adapter", () => {
  it("fake process passes all adapter traps", async () => {
    await runAdapterTraps(fixture);
  });

  it("redacts synthetic command output before emitting the delta", async () => {
    const f = await fixture();
    try {
      await f.adapter.startTurn({ threadId: "parent", turnId: "turn", input: "fixture" });
      const secret = "sk-SYNTHETIC_FIXTURE_12345678901234567890";
      await f.adapter.transport.request("test/output", { delta: "public line\nAPI_KEY=" + secret });
      const delta = (await f.controls.events()).find(
        (event) => event.kind === "command_output.delta",
      );
      expect(delta?.delta).toContain("public line");
      expect(delta?.delta).not.toContain(secret);
    } finally {
      await f.dispose();
    }
  });

  it("pre-start interruption is terminal and never starts the provider turn", async () => {
    const f = await fixture();
    try {
      await f.adapter.interruptTurn({ threadId: "parent", turnId: "turn" });
      await f.adapter.startTurn({ threadId: "parent", turnId: "turn" });
      expect((await f.controls.snapshot()).turnStatus).toBe("interrupted");
      expect((await f.controls.events()).some((e) => e.status === "running")).toBe(false);
    } finally {
      await f.dispose();
    }
  });

  it("failed turn clears approval and rejects late responses", async () => {
    const f = await fixture();
    try {
      await f.adapter.startTurn({ threadId: "parent", turnId: "turn" });
      await f.controls.openApproval();
      await f.controls.fail(new Error("failed"));
      expect((await f.controls.snapshot()).pendingApprovals).toEqual([]);
      await expect(
        f.adapter.respondToRuntimeRequest({ requestId: 99, decision: "accept" }),
      ).rejects.toThrow(/no longer pending/);
      expect(
        (await f.controls.events()).some(
          (e) => e.kind === "runtime_request.updated" && e.status === "cancelled",
        ),
      ).toBe(true);
    } finally {
      await f.dispose();
    }
  });

  it("429 failure retains resetAt and no provider message", async () => {
    const f = await fixture();
    try {
      await f.adapter.startTurn({ threadId: "parent", turnId: "turn" });
      const error = new Error("429 rate limit") as Error & { resetAt: string };
      error.resetAt = "2030-01-01T00:00:00Z";
      await f.controls.fail(error);
      const terminal = (await f.controls.events()).find((e) => e.kind === "turn.terminal");
      expect(terminal?.failure).toEqual({ class: "usage_limit", resetAt: error.resetAt });
    } finally {
      await f.dispose();
    }
  });

  it("orphan approvals get method-matched declines, never a bare decision", () => {
    const adapter = new CodexAdapter();
    const responses: Array<{ id: number | string; result: unknown }> = [];
    adapter.transport.respond = (id, result) => responses.push({ id, result });
    adapter.onRequest({
      id: 11,
      method: "requestUserInput",
      params: { threadId: "orphan", questions: [{ id: "q1", question: "?" }] },
    });
    adapter.onRequest({
      id: 12,
      method: "item/permissions/requestApproval",
      params: { threadId: "orphan", permissions: [{ permission: "fs" }] },
    });
    expect(responses).toEqual([
      { id: 11, result: { answers: {} } },
      { id: 12, result: { permissions: [], scope: "turn" } },
    ]);
    expect(JSON.stringify(responses).includes('"decision":"decline"')).toBe(false);
  });

  it("a closed transport cannot throw from a late orphan decline", () => {
    const adapter = new CodexAdapter();
    adapter.transport.respond = () => {
      throw new Error("Codex process unavailable");
    };
    expect(() =>
      adapter.onRequest({
        id: 13,
        method: "requestUserInput",
        params: { threadId: "orphan" },
      }),
    ).not.toThrow();
  });

  it("required thread and turn methods reach the app-server", async () => {
    const f = await fixture();
    try {
      await f.adapter.startTurn({ threadId: "parent", turnId: "turn", input: "hello" });
      await f.adapter.steerTurn({ threadId: "parent", turnId: "turn", input: "more" });
      await f.adapter.rollbackThread({ threadId: "parent", numTurns: 1 });
      await f.adapter.forkThread({ threadId: "parent", newThreadId: "fork" });
      await f.adapter.resumeThread({ threadId: "resumed", providerThreadId: "native-parent" });
      await f.controls.openApproval();
      await f.adapter.respondToRuntimeRequest({ requestId: 99, decision: "accept" });
      expect((await f.controls.snapshot()).pendingApprovals).toEqual([]);
    } finally {
      await f.dispose();
    }
  });

  it("interrupt during turn/start interrupts the eventual provider turn", async () => {
    const f = await fixture();
    try {
      const start = f.adapter.startTurn({ threadId: "parent", turnId: "turn", input: "slow" });
      // The barrier is processed by the fake after turn/start, before its deferred response.
      await f.adapter.transport.request("test/barrier");
      await f.adapter.interruptTurn({ threadId: "parent", turnId: "turn" });
      await f.adapter.transport.request("test/release");
      await start;
      expect((await f.controls.snapshot()).turnStatus).toBe("interrupted");
      expect(
        (await f.controls.events()).some(
          (e) => e.kind === "provider_turn.updated" && e.status === "running",
        ),
      ).toBe(false);
    } finally {
      await f.dispose();
    }
  });
});
