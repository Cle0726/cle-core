#!/usr/bin/env node
// Build apps/metre-web first, then run:
// node --import tsx tools/pr-shots/k8-real-page-crosslayer-e2e.mjs
// The HTTP/WS edge is a fixture. The page, producer hooks, replay and K8 RPC handlers
// are production code. No model, CLI adapter, real workspace or screenshot is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const dist = fileURLToPath(new URL("../../dist/metre-web/", import.meta.url));
const key = "agent:main:k8-replacement";
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

async function createLoopback(threads, bridge) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://fixture.invalid");
      if (url.pathname === "/metre/control-ui-config.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ basePath: "/metre", metreWebEnabled: true }));
        return;
      }
      const match = /^\/metre\/(.*)$/.exec(url.pathname);
      if (!match) {
        res.writeHead(404).end();
        return;
      }
      const file = path.resolve(dist, decodeURIComponent(match[1]) || "index.html");
      if (!file.startsWith(dist)) {
        res.writeHead(404).end();
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": mime[path.extname(file)] ?? "application/octet-stream",
        "content-security-policy": `connect-src 'self' ws://127.0.0.1:${server.address().port}`,
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  const wss = new WebSocketServer({ server, path: "/" });
  const calls = [],
    wire = [],
    failures = [];
  const sockets = new Set();
  let fixture;
  const broadcast = (event, payload) => {
    for (const socket of sockets) {
      const frame = { type: "event", event, payload };
      const json = JSON.stringify(frame);
      wire.push(JSON.parse(json));
      socket.send(json);
    }
    if (event !== "thread.event") {
      bridge.handleBroadcast(event, payload);
    }
  };
  const unsubscribe = threads.subscribe((envelope) => broadcast("thread.event", envelope));
  wss.on("connection", (socket) => {
    socket.send(
      JSON.stringify({
        type: "event",
        event: "connect.challenge",
        payload: { nonce: randomUUID() },
      }),
    );
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", (error) => failures.push(error.message));
    socket.on("message", async (msg) => {
      let req;
      try {
        req = JSON.parse(String(msg));
        assert.equal(req.type, "req");
        const { method, params, id } = req;
        const respond = (ok, payload, error) =>
          socket.send(JSON.stringify({ type: "res", id, ok, payload, error }));
        if (method === "connect") {
          sockets.add(socket);
          respond(true, { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } });
          return;
        }
        assert.ok(sockets.has(socket), "RPC before hello");
        calls.push({ method, params });
        const handler = fixture.handlers[method];
        if (handler) {
          await handler({
            req,
            params,
            respond,
            context: fixture.context,
            client: null,
            isWebchatConnect: () => false,
          });
        } else {
          const fallback = fixture.fallback?.(method, params);
          if (fallback !== undefined) {
            respond(true, await fallback);
          } else {
            respond(false, undefined, {
              code: "unavailable",
              message: "fixture does not serve " + method,
            });
          }
        }
      } catch (error) {
        failures.push(error.message);
        if (req?.id) {
          socket.send(
            JSON.stringify({
              type: "res",
              id: req.id,
              ok: false,
              error: { code: "fixture", message: error.message },
            }),
          );
        }
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  assert.notEqual(port, 18789);
  return {
    origin: `http://127.0.0.1:${port}`,
    calls,
    wire,
    failures,
    broadcast,
    use(next) {
      fixture = next;
    },
    async close() {
      unsubscribe();
      for (const socket of wss.clients) {
        socket.terminate();
      }
      await Promise.all([
        new Promise((resolve) => {
          wss.close(resolve);
        }),
        new Promise((resolve) => {
          server.close(resolve);
        }),
      ]);
    },
  };
}

async function openPage(browser, service, selected) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === service.origin ? route.continue() : route.abort(),
  );
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto(service.origin + "/metre/?session=" + encodeURIComponent(selected));
  return { context, page, pageErrors };
}

async function verifyReplacements(browser, home) {
  const { getDefaultThreadEventsSubsystem } =
    await import("../../src/gateway/thread-events-subsystem.ts");
  const { createGatewayThreadEventsBridge } =
    await import("../../src/gateway/thread-events-gateway-bridge.ts");
  const { createThreadEventsHandlers } =
    await import("../../src/gateway/server-methods/thread-events.ts");
  const { sessionsHandlers } = await import("../../src/gateway/server-methods/sessions.ts");
  const { emitGatewaySessionEndPluginHook } =
    await import("../../src/gateway/session-reset-service.ts");
  console.log("K8-3: production handlers loaded");
  const threads = getDefaultThreadEventsSubsystem();
  const service = await createLoopback(threads, createGatewayThreadEventsBridge(threads));
  try {
    const store = path.join(home, "sessions.json");
    const sessionId = randomUUID();
    const sessionFile = path.join(home, sessionId + ".jsonl");
    const cfg = { session: { store }, agents: { defaults: { workspace: home } } };
    await writeFile(process.env.OPENCLAW_CONFIG_PATH, JSON.stringify(cfg));
    await writeFile(
      sessionFile,
      [
        { type: "session", version: 1, id: sessionId },
        ...["one", "two", "three"].map((text) => ({ type: "message", role: "user", text })),
      ]
        .map((row) => JSON.stringify(row))
        .join("\n") + "\n",
    );
    await writeFile(
      store,
      JSON.stringify({ [key]: { sessionId, sessionFile, updatedAt: Date.now() } }),
    );
    threads.registerThread({ threadId: key });
    const context = {
      broadcast: service.broadcast,
      broadcastToConnIds: service.broadcast,
      getSessionEventSubscriberConnIds: () => new Set(["browser"]),
      loadGatewayModelCatalog: async () => ({ providers: [] }),
      getRuntimeConfig: () => cfg,
      chatAbortControllers: new Map(),
    };
    service.use({
      handlers: createThreadEventsHandlers(threads),
      context,
      fallback(method, params) {
        if (method === "sessions.list") {
          return { sessions: [{ key, label: "换记录联测", updatedAt: 1 }] };
        }
        if (method === "chat.history") {
          return { sessionKey: params?.sessionKey, messages: [] };
        }
        if (method === "agents.bridge.getSession") {
          return { session: null };
        }
      },
    });
    const { context: browserContext, page, pageErrors } = await openPage(browser, service, key);
    try {
      console.log("K8-3: browser opened");
      await page.getByText("换记录联测", { exact: true }).first().waitFor();
      const deadline = Date.now() + 5000;
      while (
        !service.calls.some(
          (call) => call.method === "thread.events.replay" && call.params.threadId === key,
        )
      ) {
        assert.ok(Date.now() < deadline, "active thread never replayed");
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
      }
      const marks = [
        ["sessions.compact", { key, maxLines: 1 }, "compaction", "压缩换记录"],
        ["daily", {}, "midnight_rollover", "跨天换记录"],
        ["sessions.reset", { key, reason: "reset" }, "new_session", "新会话记录"],
      ];
      let count = 0;
      const expected = [];
      for (const [method, params, reason, label] of marks) {
        console.log("K8-3: exercising " + method);
        if (method === "daily") {
          await emitGatewaySessionEndPluginHook({
            cfg,
            sessionKey: key,
            sessionId,
            storePath: store,
            reason: method,
            nextSessionId: randomUUID(),
          });
        } else {
          let response;
          await sessionsHandlers[method]({
            req: { type: "req", id: method, method },
            params,
            context,
            client: null,
            isWebchatConnect: () => false,
            respond: (ok, payload, error) => {
              response = { ok, payload, error };
            },
          });
          assert.equal(response?.ok, true, JSON.stringify(response));
          if (method === "sessions.compact") {
            assert.equal(response.payload.compacted, true);
          }
        }
        const divider = page.getByRole("separator", { name: label, exact: true });
        await divider.waitFor();
        assert.equal(await divider.count(), 1);
        count++;
        expected.push(reason);
        const replacements = service.wire.filter(
          (frame) => frame.event === "thread.event" && frame.payload.kind === "session_replaced",
        );
        assert.deepEqual(
          replacements.map((frame) => frame.payload.payload.reason),
          expected,
        );
        assert.deepEqual(
          replacements.map((frame) => frame.payload.sequence),
          Array.from({ length: count }, (_, i) => i + 1),
        );
      }
      assert.deepEqual(
        threads.events
          .replayAfter(key)
          .events.filter((row) => row.kind === "session_replaced")
          .map((row) => row.payload.reason),
        expected,
      );
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(service.failures, []);
      console.log(
        "K8-3: compaction/daily/reset each produced one WS event, one DOM divider, zero page errors",
      );
    } finally {
      await browserContext.close();
    }
  } finally {
    await service.close();
  }
}

const boardParent = "score-parent";
const boardOpenerVoice = "score-opener";
const approvalVoice = "score-child";
const denyVoice = "score-sibling";
const externalVoice = "score-external";

async function createBoardFixture(threads) {
  const { createAgentsBridge } = await import("../../src/gateway/agents-bridge/index.ts");
  const { createAgentsBridgeHandlers } =
    await import("../../src/gateway/server-methods/agents-bridge.ts");
  const { createMetreBoardHandlers } =
    await import("../../src/gateway/server-methods/metre-board.ts");
  const { createThreadEventsHandlers } =
    await import("../../src/gateway/server-methods/thread-events.ts");

  threads.registerThread({ threadId: boardParent, title: "合成总谱" });
  threads.registerThread({
    threadId: boardOpenerVoice,
    title: "观察声部",
    parentThreadId: boardParent,
  });
  const approvals = [
    { id: "score-approve", threadId: approvalVoice, title: "晨星", summary: "合成待批准" },
    { id: "score-deny", threadId: denyVoice, title: "暮云", summary: "合成待拒绝" },
  ];
  for (const { id, threadId, title, summary } of approvals) {
    threads.registerThread({ threadId, title, parentThreadId: boardParent });
    threads.pending.registerPending({
      id,
      threadId,
      source: "exec_approval",
      payload: { summary },
    });
  }
  const decisions = [];
  const turns = [];
  const interrupted = [];
  const noop = () => undefined;
  const runtime = {
    ensureThread: () => ({ providerThreadId: "fixture-engine" }),
    resumeThread: noop,
    startTurn: (params) => turns.push(params),
    steerTurn: noop,
    interruptTurn: (params) => interrupted.push(params),
    respondToRuntimeRequest: noop,
    readThreadSnapshot: () => ({}),
    rollbackThread: noop,
    forkThread: noop,
    events: [],
  };
  const bridge = createAgentsBridge({
    adapters: { codex: runtime },
    threadEventStore: threads.events,
    lifecycleTracker: threads.lifecycle,
    pendingRequestStore: threads.pending,
    continuationTracker: threads.continuation,
    registerThread: threads.registerThread,
  });
  await bridge.startSession({
    threadId: externalVoice,
    provider: "codex",
    parentThreadId: boardParent,
    title: "晚星",
  });
  threads.events.append(externalVoice, "dispatch", { external: true, title: "晚星" });
  threads.events.append(approvalVoice, "agent_patch", {
    path: "sample.ts",
    before: "one",
    after: "one\ntwo",
  });
  threads.events.append(approvalVoice, "agent_patch", {
    path: "missing.ts",
    before: "one",
    after: "two",
  });
  let refuseResume = false;
  const boardHandlers = createMetreBoardHandlers(threads, {
    bridge,
    abortSession: async () => false,
  });
  const handlers = {
    ...createThreadEventsHandlers(threads, { resolveAgentsBridge: () => bridge }),
    ...createAgentsBridgeHandlers(bridge),
    ...boardHandlers,
    "sessions.list": ({ respond }) =>
      respond(true, {
        sessions: [
          { key: boardParent, displayName: "合成总谱" },
          { key: boardOpenerVoice, displayName: "观察声部", parentSessionKey: boardParent },
          ...approvals.map(({ threadId, title }) => ({
            key: threadId,
            displayName: title,
            parentSessionKey: boardParent,
          })),
          { key: externalVoice, displayName: "晚星", parentSessionKey: boardParent },
        ],
      }),
    "sessions.files.get": ({ params, respond }) => {
      assert.equal(params.sessionKey, approvalVoice);
      if (params.path === "missing.ts") {
        return respond(false, undefined, { code: "UNAVAILABLE", message: "合成文件缺失" });
      }
      assert.equal(params.path, "sample.ts");
      return respond(true, {
        sessionKey: approvalVoice,
        file: { path: "sample.ts", content: "合成文件正文" },
      });
    },
    "pinkie.guard.metreStatus": ({ respond }) => respond(true, { ok: true, locked: false }),
    "pinkie.metre.memory": ({ params, respond }) => {
      assert.equal(params.action, "list");
      return respond(true, {
        ok: true,
        items: [
          {
            id: "m",
            text: "合成记忆",
            category: "general",
            categoryName: "约定",
            pinned: false,
            updatedAt: 1,
          },
        ],
      });
    },
    "metre.board.resume": (request) => {
      if (refuseResume) {
        return request.respond(false, undefined, {
          code: "UNAVAILABLE",
          message: "合成服务暂不可用",
        });
      }
      return boardHandlers["metre.board.resume"](request);
    },
  };
  return {
    initial: boardOpenerVoice,
    handlers,
    context: {
      execApprovalManager: {
        resolve: (...args) => {
          decisions.push(args);
          return true;
        },
        getSnapshot: () => null,
      },
      broadcast: noop,
    },
    bridge,
    threads,
    approvals,
    decisions,
    turns,
    interrupted,
    setResumeFailure: (value) => {
      refuseResume = value;
    },
  };
}

async function verifyBoardPage(page, fixture, calls) {
  const top = page.locator("metre-topbar");
  const score = top.getByRole("button", { name: "总谱", exact: true });
  const board = page.locator("metre-ensemble-board");
  const bar = page.locator("metre-board-controls");
  const waiting = page.locator("metre-waiting-card");
  const btn = (id) => bar.locator(`[data-contract-btn="board-${id}"]`);
  const matching = (start, method) => calls.slice(start).filter((call) => call.method === method);
  const choose = (id) =>
    page.waitForFunction(
      (selected) => new URL(location.href).searchParams.get("session") === selected,
      id,
    );
  const focused = (locator) => locator.evaluate((el) => el.getRootNode().activeElement === el);
  const open = async () => {
    await score.click();
    await bar.waitFor();
    await bar.locator(`[data-thread-id="${externalVoice}"]`).waitFor();
    assert.ok(
      matching(0, "metre.board.snapshot").some(
        (call) => call.params.parentThreadId === boardParent,
      ),
    );
  };

  await open();
  await board.getByRole("button", { name: "收起总谱", exact: true }).focus();
  await page.keyboard.press("Escape");
  await board.waitFor({ state: "detached" });
  assert.ok(await focused(score), "Escape returns focus to the score opener");
  await open();

  // Waiting-card and parts-list controls both enter the existing approval modal.
  // The board intentionally does not have a second, direct-write approval control.
  const modal = page.locator("metre-approval-modal");
  for (const [index, { id, threadId, summary }] of fixture.approvals.entries()) {
    const row = waiting.locator(`[data-id="${id}"]`);
    await row.getByText(summary, { exact: true }).waitFor();
    const start = calls.length;
    if (index === 0) {
      await row.getByRole("button", { name: "去回答", exact: true }).click();
    } else {
      await board
        .getByRole("option")
        .filter({ hasText: "暮云" })
        .getByRole("button", { name: "去处理", exact: true })
        .click();
    }
    await choose(threadId);
    await modal.waitFor({ state: "attached" });
    assert.equal(fixture.threads.pending.get(id)?.state, "pending");
    const allow = index === 0;
    if (allow) {
      await modal.getByRole("button", { name: "允许一次", exact: true }).click();
    } else {
      await modal.getByRole("button", { name: "拒绝", exact: true }).click();
      assert.equal(fixture.threads.pending.get(id)?.state, "pending");
      await modal.getByRole("button", { name: "确认拒绝", exact: true }).click();
    }
    await modal.waitFor({ state: "detached" });
    await row.waitFor({ state: "detached" });
    const method = allow ? "thread.pending.resolve" : "thread.pending.cancel";
    assert.deepEqual(matching(start, method), [
      {
        method,
        params: {
          threadId,
          requestId: id,
          descendant: false,
          ...(allow ? { resolution: { decision: "approve" } } : {}),
        },
      },
    ]);
    assert.equal(fixture.threads.pending.get(id)?.state, allow ? "resolved" : "cancelled");
    assert.deepEqual(fixture.decisions[index], [
      id,
      allow ? "allow-once" : "deny",
      "thread.pending",
    ]);
  }
  assert.equal(fixture.decisions.length, 2);

  const part = board.locator(`[role="option"][data-thread-id="${boardOpenerVoice}"]`);
  await part.click();
  await choose(boardOpenerVoice);
  const command = async (id, method, pressed) => {
    const start = calls.length;
    await btn(id).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector("metre-app")
          .shadowRoot.querySelector("metre-board-controls")
          .controller.getSnapshot().busyAction === null,
    );
    assert.equal(await btn("pause").getAttribute("aria-pressed"), String(pressed));
    assert.deepEqual(matching(start, method), [
      { method, params: { parentThreadId: boardParent } },
    ]);
  };
  await command("pause", "metre.board.pause", true);
  const voice = bar.locator(`[data-thread-id="${externalVoice}"]`);
  await voice.getByRole("button", { name: "打开 晚星" }).click();
  await choose(externalVoice);
  assert.equal(await btn("pause").getAttribute("aria-pressed"), "true");
  fixture.setResumeFailure(true);
  await command("resume", "metre.board.resume", true);
  await bar.getByRole("alert").getByText("合成服务暂不可用", { exact: true }).waitFor();
  fixture.setResumeFailure(false);
  await command("resume", "metre.board.resume", false);
  await bar.getByRole("alert").waitFor({ state: "detached" });

  const beforeSend = calls.length;
  await voice.getByRole("textbox", { name: "给 晚星 发消息" }).fill("合成声部消息");
  await voice.getByRole("button", { name: "给 晚星 发消息" }).click();
  const stop = voice.getByRole("button", { name: "停止 晚星" });
  await stop.waitFor();
  const send = matching(beforeSend, "agents.bridge.sendTurn");
  assert.equal(send.length, 1);
  const turnId = send[0]?.params.turnId;
  assert.match(turnId, /\S/);
  assert.deepEqual(send[0]?.params, { threadId: externalVoice, input: "合成声部消息", turnId });
  assert.equal(fixture.turns.length, 1);
  assert.equal(
    fixture.bridge.listSessions().find((row) => row.threadId === externalVoice)?.activeTurnId,
    turnId,
  );
  await stop.click();
  await stop.waitFor({ state: "detached" });
  assert.deepEqual(matching(beforeSend, "agents.bridge.stop"), [
    {
      method: "agents.bridge.stop",
      params: { threadId: externalVoice },
    },
  ]);
  assert.equal(
    fixture.bridge.listSessions().find((row) => row.threadId === externalVoice)?.status,
    "closed",
  );
  assert.equal(fixture.interrupted.length, 1);
  await voice.getByRole("button", { name: "打开 晚星" }).click();
  await choose(externalVoice);
  assert.deepEqual(
    calls.slice(beforeSend).filter((call) => /^chat\.(send|abort)$/.test(call.method)),
    [],
  );

  await part.click();
  await choose(boardOpenerVoice);
  assert.equal(await part.getAttribute("aria-selected"), "true");
  await command("stop-all", "metre.board.stopAll", true);
  await command("refresh", "metre.board.snapshot", true);
  const actions = fixture.threads.events
    .replayAfter(boardParent)
    .events.filter((event) => event.kind === "metre.board.control")
    .map((event) => event.payload.action);
  assert.deepEqual(actions, ["pause", "resume", "stopAll"]);

  await board.getByRole("button", { name: "收起总谱", exact: true }).click();
  await board.waitFor({ state: "detached" });
  assert.ok(await focused(score), "close button returns focus to the score opener");
  await open();

  const memory = page.locator("metre-tuning-rehearsal-card");
  await memory.getByRole("button", { name: "编辑记忆" }).click();
  await page.getByRole("dialog", { name: "项目记忆", exact: true }).waitFor();
  await page.getByRole("button", { name: "关闭项目记忆", exact: true }).click();
  await page.getByRole("dialog", { name: "项目记忆", exact: true }).waitFor({ state: "detached" });

  const patches = page.locator("metre-measures-patches-card");
  const workbench = page.locator("metre-workbench-pane");
  const readPatch = async (relativePath) => {
    const start = calls.length;
    await patches.locator(".patch-file-btn").filter({ hasText: relativePath }).click();
    await choose(approvalVoice);
    await workbench.waitFor({ state: "attached" });
    assert.deepEqual(matching(start, "sessions.files.get"), [
      {
        method: "sessions.files.get",
        params: { sessionKey: approvalVoice, path: relativePath },
      },
    ]);
  };
  await readPatch("missing.ts");
  await workbench.getByRole("alert").getByText("文件无法预览").waitFor();
  await score.click();
  await readPatch("sample.ts");
  await workbench.getByText("合成文件正文", { exact: true }).waitFor();
  assert.equal(await workbench.getByRole("alert").count(), 0);
  // The score opens a file tab; the adjacent Diff view consumes the live patch
  // event through a different production path.
  fixture.threads.events.append(approvalVoice, "agent_patch", {
    path: "sample.ts",
    before: "one",
    after: "one\ntwo",
  });
  await top.getByRole("button", { name: "差异", exact: true }).click();
  const diff = page.locator("metre-diff-panel");
  await diff.getByRole("treeitem").filter({ hasText: "sample.ts" }).click();
  await diff.getByRole("region", { name: "代码差异" }).getByText("two", { exact: true }).waitFor();
  await diff.getByRole("button", { name: "收起差异" }).click();
  await diff.waitFor({ state: "detached" });
}

async function verifyBoard(browser) {
  const { createThreadEventsSubsystem } =
    await import("../../src/gateway/thread-events-subsystem.ts");
  const { createGatewayThreadEventsBridge } =
    await import("../../src/gateway/thread-events-gateway-bridge.ts");
  const threads = createThreadEventsSubsystem();
  const service = await createLoopback(threads, createGatewayThreadEventsBridge(threads));
  try {
    const fixture = await createBoardFixture(threads);
    service.use(fixture);
    const { context, page, pageErrors } = await openPage(browser, service, fixture.initial);
    try {
      await verifyBoardPage(page, fixture, service.calls);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(service.failures, []);
      console.log(
        "K8-4: score controls, approval decisions, navigation, and file preview/recovery; zero page errors",
      );
    } finally {
      await context.close();
    }
  } finally {
    await service.close();
  }
}

async function cleanupFixtureHome(home) {
  try {
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    // Windows may keep the fixture's SQLite file locked until Node exits.
    if (process.platform !== "win32" || !["EBUSY", "EPERM"].includes(error?.code)) {
      throw error;
    }
    console.warn(`K8 crosslayer: temporary fixture cleanup deferred (${error.code})`);
  }
}

const home = await mkdtemp(path.join(tmpdir(), "cle-k8-crosslayer-"));
try {
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.OPENCLAW_HOME = home;
  process.env.OPENCLAW_STATE_DIR = path.join(home, "state");
  process.env.OPENCLAW_CONFIG_PATH = path.join(home, "fixture.json");
  await mkdir(process.env.OPENCLAW_STATE_DIR);
  const browser = await chromium.launch({ headless: true });
  try {
    await verifyReplacements(browser, home);
    await verifyBoard(browser);
  } finally {
    await browser.close();
  }
} finally {
  await cleanupFixtureHome(home);
}
