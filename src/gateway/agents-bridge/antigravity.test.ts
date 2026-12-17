import { spawn, type SpawnOptions } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AntigravityAdapter,
  AntigravityTransport,
  type AntigravityChild,
  type AntigravitySpawn,
  type AntigravityThreadSnapshot,
} from "./antigravity.js";
import {
  assertSessionRuntime,
  type AdapterEvent,
  type SessionRuntime,
} from "./provider-adapter.js";

// An isolated ACP peer: no official process, credentials, network, or real account.
const peer = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...x}) + '\\n');
let prompt, deferredNew;
const update = update => send({method:'session/update',params:{sessionId:'native',update}});
readline.createInterface({input:process.stdin}).on('line', line => {
 const x = JSON.parse(line), p = x.params || {};
 if (x.method === 'initialize') send({id:x.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
 else if (x.method === 'session/new') { if (p.cwd === 'slow') deferredNew=x.id; else send({id:x.id,result:{sessionId:'native'}}); }
 else if (x.method === 'session/load') send({id:x.id,result:{}});
 else if (x.method === 'session/prompt') prompt=x.id;
 else if (x.method === 'test/release') { if (deferredNew) send({id:deferredNew,result:{sessionId:'native'}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/background/start') { update({sessionUpdate:'tool_call',toolCallId:'job',kind:'execute',status:'in_progress'}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/background/end') { update({sessionUpdate:'tool_call_update',toolCallId:'job',status:'completed'}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/child') { update({sessionUpdate:'tool_call',toolCallId:'child-call',kind:'think',status:'in_progress',_meta:{subagentId:'child'}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/approval') { send({id:99,method:'session/request_permission',params:{sessionId:'native',toolCall:{toolCallId:'job'},options:[{optionId:'yes',name:'Allow',kind:'allow_once'}]}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/parent/end') { send({id:prompt,result:{stopReason:'end_turn'}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/fail') { send({id:prompt,error:{code:p.code || -1,message:p.message,data:{resetAt:p.resetAt}}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/barrier') send({id:x.id,result:{}});
 else if (x.method === 'test/die') process.exit(1);
});`;

// Ignores the requested executable: the fake ACP peer is a local node process.
const spawnFake: AntigravitySpawn = (_command, _args, options) =>
  spawn(process.execPath, ["-e", peer], options as SpawnOptions) as unknown as AntigravityChild;

type Fixture = {
  runtime: AntigravityAdapter;
  controls: {
    beginBackground(): Promise<unknown>;
    completeBackground(): Promise<unknown>;
    beginChild(): Promise<unknown>;
    finishParent(): Promise<unknown>;
    openApproval(): Promise<unknown>;
    fail(error: Error & { resetAt?: string }): Promise<unknown>;
    snapshot(): Promise<AntigravityThreadSnapshot>;
    events(): Promise<AdapterEvent[]>;
  };
  dispose(): Promise<void>;
};

async function fixture(): Promise<Fixture> {
  const runtime = new AntigravityAdapter({ spawnImpl: spawnFake });
  assertSessionRuntime(runtime);
  const captured: AdapterEvent[] = [];
  const pump = (async () => {
    for await (const event of runtime.events()) {
      captured.push(event);
    }
  })();
  const control = (method: string, params?: Record<string, unknown>) =>
    runtime.transport.request(`test/${method}`, params);
  await runtime.ensureThread({ threadId: "parent", policy: { cwd: process.cwd() } });
  const controls = {
    beginBackground: () => control("background/start"),
    completeBackground: () => control("background/end"),
    beginChild: () => control("child"),
    finishParent: () => control("parent/end"),
    openApproval: () => control("approval"),
    fail: (error: Error & { resetAt?: string }) =>
      control("fail", { message: error.message, resetAt: error.resetAt }),
    snapshot: () => runtime.readThreadSnapshot({ threadId: "parent" }),
    events: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return [...captured];
    },
  };
  return {
    runtime,
    controls,
    dispose: async () => {
      runtime.close();
      await pump;
    },
  };
}

// ---------------------------------------------------------------------------
// Reusable acceptance fixture protocol for P5-1..3 (inlined from the shared
// provider-adapter trap helper so this file does not import another test file).
// `makeRuntime()` creates a fresh isolated session and returns
// `{runtime, controls, dispose?}`. Controls translate test stimuli into
// provider-protocol input, not manufactured observations. `snapshot()` reads
// actual projected state; `events()` returns captured adapter events. The
// fixture creates the parent thread and uses threadId='parent', turnId='turn',
// childId='child'. Adapter start/interrupt calls must go through the real
// runtime under test. `finishParent()` simulates a provider terminal message,
// not the child finishing. `dispose()` releases resources.
// ---------------------------------------------------------------------------

type AdapterTrapSnapshot = {
  turnStatus: string;
  children: Array<{ id: string; status: string }>;
  pendingApprovals: Array<{ id: string | number }>;
};

type AdapterTrapControls = {
  beginBackground(): Promise<unknown>;
  completeBackground(): Promise<unknown>;
  beginChild(): Promise<unknown>;
  finishParent(): Promise<unknown>;
  openApproval(): Promise<unknown>;
  fail(error: unknown): Promise<unknown>;
  snapshot(): Promise<AdapterTrapSnapshot>;
  events(): Promise<AdapterEvent[]>;
};

type AdapterTrapFixture = {
  runtime: SessionRuntime;
  controls: AdapterTrapControls;
  dispose?(): unknown;
};

async function runAdapterTraps(
  makeRuntime: () => AdapterTrapFixture | Promise<AdapterTrapFixture>,
): Promise<void> {
  async function scenario(
    run: (runtime: SessionRuntime, controls: AdapterTrapControls) => Promise<void>,
  ): Promise<void> {
    const current = await makeRuntime();
    try {
      assertSessionRuntime(current.runtime);
      await run(current.runtime, current.controls);
    } finally {
      await current.dispose?.();
    }
  }
  const threadId = "parent";
  const turnId = "turn";
  const childId = "child";
  const start = (runtime: SessionRuntime) => runtime.startTurn({ threadId, turnId });
  const stop = (runtime: SessionRuntime) => runtime.interruptTurn({ threadId, turnId });
  const isRunning = (state: AdapterTrapSnapshot) =>
    ["running", "starting"].includes(state.turnStatus);

  await scenario(async (runtime, controls) => {
    await stop(runtime);
    // A pre-empted start may reject; it must not activate the turn either way.
    try {
      await start(runtime);
    } catch {
      // ignore
    }
    expect(isRunning(await controls.snapshot()), "pre-start stop left turn running").toBe(false);
    const events = await controls.events();
    expect(
      events.some((e) => e.kind === "provider_turn.updated" && e.status === "running"),
      "pre-start stop emitted a running turn",
    ).toBe(false);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
    await controls.beginBackground();
    const before = (await controls.events()).length;
    await controls.completeBackground();
    const after = (await controls.events()).slice(before);
    expect(
      after.some(
        (e) =>
          e.kind === "background_work.updated" &&
          e.threadId === threadId &&
          e.status === "completed",
      ),
      "background completion did not notify parent",
    ).toBe(true);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
    await controls.beginChild();
    expect(
      (await controls.snapshot()).children.some((c) => c.id === childId && c.status === "running"),
      "child must be running before parent ends",
    ).toBe(true);
    await controls.finishParent();
    const snapshot = await controls.snapshot();
    expect(snapshot.turnStatus, "parent must end before checking child").toBe("completed");
    expect(
      snapshot.children.some((c) => c.id === childId && c.status === "running"),
      "child lost when parent ended",
    ).toBe(true);
  });
  for (const ending of ["failure", "stop"] as const) {
    await scenario(async (runtime, controls) => {
      await start(runtime);
      expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
      await controls.openApproval();
      expect(
        (await controls.snapshot()).pendingApprovals.length,
        "approval was not opened",
      ).toBeGreaterThan(0);
      if (ending === "failure") {
        await controls.fail(new Error("provider failed"));
      } else {
        await stop(runtime);
      }
      const snapshot = await controls.snapshot();
      expect(snapshot.turnStatus, `${ending} did not end turn`).toBe(
        ending === "failure" ? "failed" : "interrupted",
      );
      expect(snapshot.pendingApprovals.length, `${ending} left a pending approval`).toBe(0);
    });
  }
  await scenario(async (runtime, controls) => {
    await start(runtime);
    const before = (await controls.events()).length;
    await controls.fail(new Error("429 rate limit"));
    const events = (await controls.events()).slice(before);
    expect(
      events.some(
        (e) =>
          e.kind === "turn.terminal" && e.status === "failed" && e.failure?.class === "usage_limit",
      ),
      "quota failure was not emitted as usage_limit",
    ).toBe(true);
  });
}

describe("antigravity transport", () => {
  it.skipIf(process.platform !== "win32")(
    "runs a real Windows shim in a path with spaces",
    async () => {
      const scratch = await mkdtemp(path.join(os.tmpdir(), "pinkie acp (shim) "));
      const shim = path.join(scratch, "ACP Runner.cmd");
      const script = path.join(scratch, "peer.cjs");
      const argvFile = path.join(scratch, "received.json");
      await writeFile(
        script,
        `require('node:fs').writeFileSync(process.env.PINKIE_ACP_TEST_ARGV, JSON.stringify(process.argv.slice(2)));\n${peer}`,
      );
      await writeFile(shim, `@"${process.execPath}" "${script}" %*\r\n`);
      const transport = new AntigravityTransport({
        executable: shim,
        args: ["--cwd", "C:\\My Project", "mark!value"],
        env: { PINKIE_ACP_TEST_ARGV: argvFile },
      });
      try {
        await transport.open();
        expect(JSON.parse(await readFile(argvFile, "utf8"))).toEqual([
          "--cwd",
          "C:\\My Project",
          "mark!value",
        ]);
      } finally {
        transport.close();
        await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    },
  );

  it("routes Windows .cmd shims through absolute cmd.exe with shell:false", async () => {
    const calls: Array<{
      command: string;
      args: readonly string[];
      options: SpawnOptions;
    }> = [];
    const spawnImpl: AntigravitySpawn = (command, args, options) => {
      calls.push({ command, args, options });
      return spawnFake(command, args, options);
    };
    const transport = new AntigravityTransport({
      spawnImpl,
      platform: "win32",
      executable: "C:\\Tools\\agy_acp_server.cmd",
      args: ["--stdio", "--verbose"],
      env: { ComSpec: "D:\\Bin\\cmd.exe", AGY_TEST: "custom" },
    });
    try {
      await transport.open();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.command).toBe("D:\\Bin\\cmd.exe");
      expect(calls[0]?.args).toEqual([
        "/d",
        "/v:off",
        "/s",
        "/c",
        "C:\\Tools\\agy_acp_server.cmd --stdio --verbose",
      ]);
      expect(calls[0]?.options.shell).toBe(false);
      expect(calls[0]?.options.windowsVerbatimArguments).toBe(true);
      expect(calls[0]?.options.env?.AGY_TEST).toBe("custom");
    } finally {
      transport.close();
    }
  });

  it("rejects Windows command metacharacters before starting the shim without exposing arguments", async () => {
    for (const unsafe of ["--arg=one&two", "--arg=one|two", "--arg=%SECRET%", "--arg=>file"]) {
      let spawned = false;
      const transport = new AntigravityTransport({
        platform: "win32",
        executable: "C:\\Tools\\agy_acp_server.cmd",
        args: [unsafe],
        spawnImpl: () => {
          spawned = true;
          throw new Error("must not spawn");
        },
      });
      const error = await transport.initialize().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).not.toContain(unsafe);
      expect(spawned).toBe(false);
    }
    let spawned = false;
    const unsafePath = new AntigravityTransport({
      platform: "win32",
      executable: "C:\\Tools&unexpected\\agy_acp_server.cmd",
      spawnImpl: () => {
        spawned = true;
        throw new Error("must not spawn");
      },
    });
    await expect(unsafePath.initialize()).rejects.toThrow("Unsafe Windows ACP shim");
    expect(spawned).toBe(false);
  });

  it("quotes a shim and arguments containing spaces as one cmd command line", async () => {
    const calls: Array<{ args: readonly string[]; options: SpawnOptions }> = [];
    const transport = new AntigravityTransport({
      platform: "win32",
      executable: "C:\\Program Files\\Agent\\agy_acp_server.cmd",
      args: ["--cwd", "C:\\My Project"],
      spawnImpl: (command, args, options) => {
        calls.push({ args, options });
        return spawnFake(command, args, options);
      },
    });
    try {
      await transport.open();
      expect(calls[0]?.args).toEqual([
        "/d",
        "/v:off",
        "/s",
        "/c",
        '""C:\\Program Files\\Agent\\agy_acp_server.cmd" --cwd "C:\\My Project""',
      ]);
      expect(calls[0]?.options.windowsVerbatimArguments).toBe(true);
    } finally {
      transport.close();
    }
  });

  it("rejects control characters in a Windows .cmd shim and its arguments", async () => {
    for (const executable of [
      "C:\\Tools\\agy_acp_server\r\n.cmd",
      "C:\\Tools\\agy_acp_server\0.cmd",
      "C:\\Tools\\bad.cmd\n",
    ]) {
      const transport = new AntigravityTransport({
        platform: "win32",
        executable,
      });
      await expect(transport.initialize()).rejects.toThrow(/Invalid control character/);
    }
    const transport = new AntigravityTransport({
      platform: "win32",
      executable: "C:\\Tools\\agy_acp_server.cmd",
      args: ["--pipe\r\ncalc"],
    });
    await expect(transport.initialize()).rejects.toThrow(/Invalid control character/);
  });

  it("direct close() clears state without firing onDisconnect when kill() throws", () => {
    const disconnects: Array<string | undefined> = [];
    const transport = new AntigravityTransport({ onDisconnect: (d) => disconnects.push(d) });
    const child = {
      stdin: { destroyed: false, write: () => true, on: () => {} },
      stdout: {} as AntigravityChild["stdout"],
      stderr: null,
      on: () => {},
      kill: () => {
        throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      },
    } as unknown as AntigravityChild;
    transport.child = child;
    transport.stderr = { text: () => "" } as NonNullable<typeof transport.stderr>;
    const pending = transport.request("session/prompt", { sessionId: "native" }, { timeout: 0 });
    transport.close();
    expect(transport.child).toBeNull();
    expect(transport.opening).toBeNull();
    expect(transport.lines).toBeUndefined();
    expect(transport.stderr).toBeNull();
    expect(disconnects).toEqual([]);
    return expect(pending).rejects.toThrow(/closed/);
  });

  it("exit event triggers close() and still delivers onDisconnect and allows reopening when kill() throws", async () => {
    const disconnects: Array<string | undefined> = [];
    const exitListeners: Array<(...args: unknown[]) => void> = [];
    const originalKills: Array<() => boolean> = [];
    let kills = 0;
    const spawnImpl: AntigravitySpawn = (command, args, options) => {
      const child = spawnFake(command, args, options);
      originalKills.push(child.kill.bind(child));
      child.on = (event, listener) => {
        if (event === "exit") {
          exitListeners.push(listener);
        }
        return child;
      };
      child.kill = () => {
        kills += 1;
        throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
      };
      return child;
    };
    const transport = new AntigravityTransport({
      spawnImpl,
      onDisconnect: (d) => disconnects.push(d),
    });
    try {
      await transport.open();
      expect(transport.child).not.toBeNull();
      expect(transport.opening).not.toBeNull();

      exitListeners[0]?.();

      expect(kills).toBe(1);
      expect(transport.child).toBeNull();
      expect(transport.opening).toBeNull();
      expect(transport.lines).toBeUndefined();
      expect(transport.stderr).toBeNull();
      expect(disconnects).toHaveLength(1);

      await transport.open();
      expect(
        (
          await transport.request<{ sessionId?: string }>("session/new", {
            cwd: process.cwd(),
            mcpServers: [],
          })
        ).sessionId,
      ).toBe("native");
    } finally {
      transport.close();
      for (const originalKill of originalKills) {
        try {
          originalKill();
        } catch {
          /* already exited */
        }
      }
    }
  });
});

describe("antigravity adapter", () => {
  it("ACP fake process passes all adapter traps", async () => {
    await runAdapterTraps(async () => {
      const f = await fixture();
      return { ...f, runtime: f.runtime as unknown as SessionRuntime };
    });
  });

  it("pre-start stop does not send a prompt", async () => {
    const f = await fixture();
    try {
      await f.runtime.interruptTurn({ threadId: "parent", turnId: "turn" });
      expect(await f.runtime.startTurn({ threadId: "parent", turnId: "turn" })).toEqual({
        status: "interrupted",
      });
      expect(
        (await f.controls.events()).some(
          (e) => e.kind === "provider_turn.updated" && e.status === "running",
        ),
      ).toBe(false);
    } finally {
      await f.dispose();
    }
  });

  it("failure cancels pending approval and rejects stale response", async () => {
    const f = await fixture();
    try {
      await f.runtime.startTurn({ threadId: "parent", turnId: "turn", input: "hello" });
      await f.controls.openApproval();
      await f.controls.fail(new Error("failed"));
      expect((await f.controls.snapshot()).pendingApprovals).toEqual([]);
      await expect(
        f.runtime.respondToRuntimeRequest({ requestId: 99, optionId: "yes" }),
      ).rejects.toThrow(/expired/);
      expect(
        (await f.controls.events()).some(
          (e) => e.kind === "runtime_request.updated" && e.status === "cancelled",
        ),
      ).toBe(true);
    } finally {
      await f.dispose();
    }
  });

  it("quota failure is classified without retaining the message", async () => {
    const f = await fixture();
    try {
      await f.runtime.startTurn({ threadId: "parent", turnId: "turn" });
      const error = Object.assign(new Error("429 rate limit"), {
        resetAt: "2030-01-01T00:00:00Z",
      });
      await f.controls.fail(error);
      const terminal = (await f.controls.events()).find((e) => e.kind === "turn.terminal");
      expect(terminal?.failure).toEqual({ class: "usage_limit", resetAt: error.resetAt });
      expect(JSON.stringify(terminal).includes(error.message)).toBe(false);
    } finally {
      await f.dispose();
    }
  });

  it("supported permission and resume use ACP; unsupported security policy fails closed", async () => {
    const f = await fixture();
    try {
      await f.runtime.resumeThread({
        threadId: "resumed",
        providerThreadId: "other",
        policy: { cwd: process.cwd() },
      });
      await f.runtime.startTurn({ threadId: "parent", turnId: "turn" });
      await f.controls.openApproval();
      await f.runtime.respondToRuntimeRequest({ requestId: 99, optionId: "yes" });
      expect((await f.controls.snapshot()).pendingApprovals).toEqual([]);
      await expect(
        f.runtime.ensureThread({
          threadId: "restricted",
          policy: { cwd: process.cwd(), maxRuntimeMode: "approval-required" },
        }),
      ).rejects.toThrow(/does not support/);
      await expect(f.runtime.steerTurn({})).rejects.toThrow(/does not support/);
    } finally {
      await f.dispose();
    }
  });

  it("stop while creating a session never starts the prompt", async () => {
    const runtime = new AntigravityAdapter({ spawnImpl: spawnFake });
    try {
      const starting = runtime.startTurn({
        threadId: "parent",
        turnId: "turn",
        policy: { cwd: "slow" },
      });
      await runtime.transport.open();
      await runtime.transport.request("test/barrier");
      await runtime.interruptTurn({ threadId: "parent", turnId: "turn" });
      await runtime.transport.request("test/release");
      await starting;
      expect((await runtime.readThreadSnapshot({ threadId: "parent" })).turnStatus).toBe(
        "interrupted",
      );
    } finally {
      runtime.close();
    }
  });

  it("interruptTurn resolves when the transport closed before session/cancel", async () => {
    const runtime = new AntigravityAdapter({ spawnImpl: spawnFake });
    try {
      await runtime.ensureThread({ threadId: "parent", policy: { cwd: process.cwd() } });
      await runtime.startTurn({ threadId: "parent", turnId: "turn" });
      runtime.transport.close();
      await expect(
        runtime.interruptTurn({ threadId: "parent", turnId: "turn" }),
      ).resolves.toBeUndefined();
      expect((await runtime.readThreadSnapshot({ threadId: "parent" })).turnStatus).toBe(
        "interrupted",
      );
    } finally {
      runtime.close();
    }
  });

  it("disconnect fails the turn and clears pending approvals", async () => {
    const f = await fixture();
    try {
      await f.runtime.startTurn({ threadId: "parent", turnId: "turn" });
      await f.controls.openApproval();
      await expect(f.runtime.transport.request("test/die")).rejects.toThrow(/closed/);
      expect((await f.controls.snapshot()).pendingApprovals).toEqual([]);
      const event = (await f.controls.events()).find((e) => e.kind === "turn.terminal");
      expect(event?.status).toBe("failed");
      expect(event?.threadDisposition).toBe("broken");
    } finally {
      await f.dispose();
    }
  });

  it("transport initialization can be cancelled and reopened", async () => {
    const transport = new AntigravityTransport({ spawnImpl: spawnFake });
    try {
      const first = transport.open();
      transport.close();
      const second = transport.open();
      await expect(first).rejects.toThrow(/closed/);
      await second;
      expect(
        (
          await transport.request<{ sessionId?: string }>("session/new", {
            cwd: process.cwd(),
            mcpServers: [],
          })
        ).sessionId,
      ).toBe("native");
    } finally {
      transport.close();
    }
  });

  it("a new prompt cannot race an interrupted prompt that has not finished cancelling", async () => {
    const f = await fixture();
    try {
      await f.runtime.startTurn({ threadId: "parent", turnId: "turn" });
      await f.runtime.interruptTurn({ threadId: "parent", turnId: "turn" });
      await expect(f.runtime.startTurn({ threadId: "parent", turnId: "next" })).rejects.toThrow(
        /still cancelling/,
      );
      await f.controls.finishParent();
      await new Promise((resolve) => setImmediate(resolve));
      expect(await f.runtime.startTurn({ threadId: "parent", turnId: "next" })).toEqual({
        status: "running",
      });
    } finally {
      await f.dispose();
    }
  });
});
