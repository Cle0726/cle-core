import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export const STOCK = "bd06bb4e76bd1c6132c61903bda76cb2d35b6737";
export const PRODUCT = "e403112c177a4e821c7c0a5bd0b1e07967193b23";
export const SESSION = "agent:metre:compare-stop-fixture";
export const PROMPTS = { old: "只读测试：旧一轮", current: "只读测试：新一轮" };
export const MODELS = ["model-alpha", "model-beta"];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const T0 = 1_793_923_200_000;
const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const TEXT = {
  old: { a: "旧一轮 A · 已收到开头", b: "旧一轮 B · 已完成" },
  current: { a: "新一轮 A · 仍在生成", b: "新一轮 B · 仍在生成" },
  currentAFinal: "新一轮 A · 正常完成",
  currentBTail: "新一轮 B · 停止回执前仍有进展",
};
const STATUS = { streaming: "正在生成…", complete: "已完成", error: "出错" };

function verify(condition, kind) {
  if (!condition) {
    throw new Error("Fixture refused: " + kind);
  }
}

/** Only this fake server owns its fixed scenario. No calls to a backend, provider, credential or endpoint. */
export function createCompareFixture() {
  const state = {
    phase: "old-start",
    hello: 0,
    peers: 0,
    reads: 0,
    rounds: {
      old: { a: null, b: null },
      current: { a: null, b: null },
    },
    sent: [],
    stops: [],
    live: [],
    held: {},
    blocked: [],
  };
  const reads = {
    "sessions.list": (p) => ({
      sessions: p.archived ? [] : [{ key: SESSION, label: "停止回执 · 只读夹具", updatedAt: T0 }],
    }),
    "chat.history": (p) => {
      verify(p.sessionKey === SESSION, "history session");
      return {
        sessionKey: SESSION,
        messages: [
          { id: "history-fixture", role: "assistant", content: "比较回执校验", timestamp: T0 },
        ],
      };
    },
    "thread.events.replay": () => ({
      threadId: SESSION,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
      synchronized: true,
    }),
    "thread.pending.list": () => ({ threadId: SESSION, pending: [], descendants: [] }),
    "thread.background.list": () => ({ threadId: SESSION, jobs: [] }),
    "metre.board.snapshot": () => ({
      generatedAt: T0,
      voices: [],
      pending: [],
      rawCount: 0,
      lastSequence: 0,
    }),
    "metre.board.pendingCount": () => ({ count: 0 }),
    "metre.board.externalVoices": () => ({ voices: [] }),
    "pinkie.guard.metreStatus": () => ({
      configured: false,
      required: false,
      locked: false,
      unlocked: true,
      lockedUntil: 0,
    }),
    "agents.bridge.catalog": () => ({
      items: [
        {
          provider: "claude",
          status: "ready",
          available: true,
          models: MODELS,
          capabilities: {
            supportsEffort: false,
            supportsInterject: false,
            supportsModelSelection: true,
            supportsApproval: false,
          },
        },
      ],
    }),
    "agents.bridge.getSession": () => ({ session: null }),
    "agents.bridge.listSessions": () => ({ sessions: [] }),
    "commands.list": () => ({ commands: [] }),
    "sessions.usage": () => ({ sessions: [], totals: { input: 0, output: 0 } }),
    "exec.approvals.get": () => ({
      path: "/mock/exec-approvals.json",
      exists: true,
      hash: "fixture-only",
      file: { version: 1, defaults: { security: "allowlist", ask: "on-miss" }, agents: {} },
    }),
  };
  let output;
  function respond(id, payload) {
    output({ type: "res", id, ok: true, payload });
  }
  function publish(round, side, status, text) {
    const runId = state.rounds[round]?.[side];
    verify(typeof runId === "string", "event owner");
    state.live.push({ round, side, status });
    output({
      type: "event",
      event: "chat",
      payload: { runId, sessionKey: SESSION, state: status, ...(text ? { text } : {}) },
    });
  }
  function classifySend(params) {
    const round =
      state.phase === "old-start" ? "old" : state.phase === "current-start" ? "current" : null;
    verify(
      round && params.sessionKey === SESSION && params.message === PROMPTS[round],
      "send round",
    );
    const side = params.model === MODELS[0] ? "a" : params.model === MODELS[1] ? "b" : null;
    verify(side && !state.rounds[round][side] && state.sent.length < 4, "send model/count");
    const run = params.idempotencyKey;
    const match = typeof run === "string" && /^compare-([a-z0-9-]{8,80})-([ab])$/i.exec(run);
    verify(match && match[2] === side && !state.sent.some((item) => item.run === run), "run id");
    const counterpart = state.rounds[round][side === "a" ? "b" : "a"];
    if (counterpart) {
      verify(counterpart.slice(0, -2) === run.slice(0, -2), "round identity");
    }
    if (round === "current") {
      verify(
        state.rounds.old.a && state.rounds.old.a.slice(0, -2) !== run.slice(0, -2),
        "replacement round reused",
      );
    }
    state.rounds[round][side] = run;
    state.sent.push({ round, side, run });
    return { round, side, run };
  }
  function classifyStop(params, id) {
    const round =
      state.phase === "old-working"
        ? "old"
        : state.phase === "current-a-finished"
          ? "current"
          : null;
    const run = round === "old" ? state.rounds.old.a : state.rounds.current.b;
    const side = round === "old" ? "a" : "b";
    verify(round && params.sessionKey === SESSION && run && params.runId === run, "stop owner");
    verify(!state.held[round] && state.stops.length < 2, "duplicate stop intent");
    state.held[round] = { id, run, heldAt: performance.now() };
    state.stops.push({ round, side, run });
    state.phase = round === "old" ? "old-stop-held" : "current-stop-held";
  }
  function open(send, close) {
    state.peers += 1;
    if (state.peers !== 1) {
      state.blocked.push("unexpected second socket");
      close();
      return () => {};
    }
    output = send;
    send({ type: "event", event: "connect.challenge", payload: { nonce: "safe-compare-qa" } });
    return (raw) => {
      let frame;
      try {
        frame = JSON.parse(String(raw));
        const { id, type, method, params = {} } = frame ?? {};
        verify(type === "req" && typeof id === "string" && id.length <= 100, "malformed request");
        if (method === "connect") {
          verify(
            !state.hello && !Object.hasOwn(params, "auth") && !Object.hasOwn(params, "device"),
            "connect shape",
          );
          state.hello += 1;
          respond(id, { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } });
          return;
        }
        verify(state.hello === 1, "request before hello");
        if (method === "chat.send") {
          const { round, side, run } = classifySend(params);
          // This is a fixture-only return value, not a dispatched message.
          respond(id, { runId: run });
          publish(
            round,
            side,
            round === "old" && side === "b" ? "final" : "delta",
            TEXT[round][side],
          );
          if (state.rounds[round].a && state.rounds[round].b) {
            state.phase = round === "old" ? "old-working" : "current-working";
          }
          return;
        }
        if (method === "chat.abort") {
          // Store the local synthetic request, never invoke a real abort.
          classifyStop(params, id);
          return;
        }
        verify(Object.hasOwn(reads, method) && state.reads < 80, "out-of-contract operation");
        verify(!params.threadId || params.threadId === SESSION, "read thread");
        state.reads += 1;
        respond(id, reads[method](params));
      } catch (error) {
        state.blocked.push(
          error instanceof Error && error.message.startsWith("Fixture refused:")
            ? error.message
            : "malformed fixture frame",
        );
        if (typeof frame?.id === "string") {
          output({
            type: "res",
            id: frame.id,
            ok: false,
            error: { code: "unavailable", message: "Synthetic compare fixture refused request" },
          });
        }
      }
    };
  }
  return {
    state,
    open,
    terminalOldBeforeAck() {
      verify(state.phase === "old-stop-held", "old terminal sequence");
      state.phase = "current-start";
      publish("old", "a", "aborted");
    },
    releaseOldAck() {
      verify(state.phase === "current-working", "old ack before replacement");
      const { id, run } = state.held.old;
      delete state.held.old;
      state.phase = "old-ack-released";
      respond(id, { ok: true, aborted: true, runIds: [run] });
      return id;
    },
    finishCurrentA() {
      verify(state.phase === "old-ack-released", "current A before old verdict");
      state.phase = "current-a-finished";
      publish("current", "a", "final", TEXT.currentAFinal);
    },
    publishCurrentBProgress() {
      verify(state.phase === "current-stop-held", "progress order");
      state.phase = "current-stop-progress";
      publish("current", "b", "delta", TEXT.currentBTail);
    },
    releaseCurrentAck() {
      verify(state.phase === "current-stop-progress", "current ack before progress");
      const { id, run } = state.held.current;
      delete state.held.current;
      state.phase = "finished";
      // No terminal *event* for this side: exercise the existing ACK-only UI fallback.
      respond(id, { ok: true, aborted: true, runIds: [run] });
      return id;
    },
  };
}

async function waitFor(message, condition, ms = 7000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await condition()) {
      return;
    }
    await delay(30);
  }
  throw new Error(message);
}

function sha(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "Existing hosted PR-shots workflow only");
  assert.equal(process.env.SHOTS_MODE, "bare");
  const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  const head = git(["rev-parse", "HEAD"]);
  const phase = head === STOCK ? "baseline" : head === PRODUCT ? "candidate" : null;
  assert.ok(phase, "Exact compare candidate or stock required");
  const pins = {
    "apps/metre-web/src/components/metre-app.ts": "49ed38960766fb7671181fe5d58ecb02360742db",
    "apps/metre-web/src/components/compare/metre-compare.ts":
      "4ed902826f71aa79fc0e156252d15b14de60acc0",
    "apps/metre-web/src/main.ts": "107d5ba58a2be6ad4bced3442a50e505a38bafae",
    "apps/metre-web/src/controllers/compare-live-wire.ts":
      "48997923cb53f99cab610dca95f68326d1edbbfe",
    "apps/metre-web/src/controllers/compare-live-controller.ts":
      phase === "baseline"
        ? "ab34c660770a45e745fc1227320a488babf7287e"
        : "bebf28383022eb9dd2188e7484f98893d37353dd",
  };
  for (const [file, expected] of Object.entries(pins)) {
    assert.equal(git(["rev-parse", head + ":" + file]), expected);
  }
  assert.equal(git(["status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"]), "");
  const outAt = process.argv.indexOf("--out");
  assert.ok(outAt === -1 || process.argv[outAt + 1]);
  const out = path.resolve(outAt === -1 ? "pr-shots" : process.argv[outAt + 1]);
  fs.mkdirSync(out, { recursive: true });
  execFileSync(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: path.join(ROOT, "apps/metre-web"),
    stdio: "inherit",
  });
  const dist = path.join(ROOT, "dist/metre-web");
  assert.ok(fs.existsSync(path.join(dist, "index.html")));
  const { chromium } = await import("playwright");
  const { WebSocketServer, WebSocket } = await import("ws");
  const fx = createCompareFixture();
  let origin;
  let wsUrl;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    if (req.method !== "GET") {
      fx.state.blocked.push("non-get HTTP");
      res.writeHead(405).end();
      return;
    }
    if (url.pathname === "/metre/control-ui-config.json") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ basePath: "/metre", metreWebEnabled: true }));
      return;
    }
    if (!url.pathname.startsWith("/metre/")) {
      res.writeHead(404).end();
      return;
    }
    const rel = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
    const asset = path.resolve(dist, rel);
    if (
      !asset.startsWith(dist + path.sep) ||
      !fs.existsSync(asset) ||
      !fs.statSync(asset).isFile()
    ) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(asset)] ?? "application/octet-stream",
      "content-security-policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "font-src 'self' data:; object-src 'none'; frame-src 'none'; connect-src 'self' " +
        wsUrl,
    });
    res.end(fs.readFileSync(asset));
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 65536 });
  server.on("upgrade", (req, socket, bytes) => {
    // Proven production resolver strips /metre, leaving the same-host root WS.
    if (req.url !== "/" || req.headers.origin !== origin || socket.remoteAddress !== "127.0.0.1") {
      fx.state.blocked.push("foreign socket");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, bytes, (peer) => wss.emit("connection", peer));
  });
  wss.on("connection", (ws) => {
    ws.on(
      "message",
      fx.open(
        (frame) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(frame));
          }
        },
        () => ws.close(),
      ),
    );
  });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address().port;
    origin = "http://127.0.0.1:" + port;
    wsUrl = "ws://127.0.0.1:" + port + "/";
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 950 },
      locale: "zh-CN",
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const external = [];
    const errors = [];
    const sockets = [];
    const responses = new Set();
    const actualLive = [];
    page.on("pageerror", (error) => errors.push(error.message.slice(0, 250)));
    page.on("websocket", (socket) => {
      sockets.push(socket.url());
      socket.on("framereceived", ({ payload }) => {
        const f = JSON.parse(String(payload));
        if (f.type === "res" && f.ok === true) {
          responses.add(f.id);
        } else if (f.type === "event" && f.event === "chat") {
          actualLive.push({ run: f.payload.runId, status: f.payload.state });
        }
      });
    });
    await page.route("**/*", async (route) => {
      if (new URL(route.request().url()).origin !== origin || route.request().method() !== "GET") {
        external.push("foreign browser resource");
        await route.abort();
        return;
      }
      await route.continue();
    });
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION), {
      waitUntil: "domcontentloaded",
    });
    const start = page.locator('metre-app [data-testid="compare-start-btn"]');
    const stop = page.locator('metre-app [data-testid="compare-abort-btn"]');
    const reset = page.locator('metre-app [data-testid="compare-reset-btn"]');
    const view = page.locator("metre-compare");
    const column = (side) => view.locator("section.column").nth(side === "a" ? 0 : 1);
    async function assertColumn(side, status, body, stopped = false) {
      const col = column(side);
      const title = col.locator(".status");
      await waitFor(
        "actual compare status/body did not render: " + side + " " + status,
        async () =>
          (await col.isVisible()) &&
          (await title.isVisible()) &&
          (await title.textContent()) === STATUS[status] &&
          (await col.locator(".body").textContent()) === body,
      );
      assert.equal(await title.getAttribute("data-status"), status);
      const alert = col.getByRole("alert");
      assert.equal(await alert.count(), stopped ? 1 : 0);
      if (stopped) {
        assert.ok(await alert.isVisible());
        assert.equal(await alert.textContent(), "已停止");
      }
      const box = await col.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0 && box.y + box.height > 0 && box.y < 950);
      return {
        status: await title.textContent(),
        body: await col.locator(".body").textContent(),
        stopped: stopped ? await alert.textContent() : null,
      };
    }
    async function begin(round) {
      await start.waitFor({ state: "visible" });
      await page.locator("metre-composer-bar textarea").first().fill(PROMPTS[round]);
      await waitFor("compare launcher stayed disabled", () => start.isEnabled());
      await start.click();
      await view.waitFor({ state: "visible" });
      await waitFor("fixture did not observe both exact round sends", () =>
        Boolean(fx.state.rounds[round].a && fx.state.rounds[round].b),
      );
    }
    function clean() {
      assert.deepEqual(external, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(fx.state.blocked, []);
      assert.deepEqual(sockets, [wsUrl]);
    }
    const pictureHashes = {};
    async function shot(stage) {
      clean();
      const leaf = "metre-compare-stop-" + phase + "-" + stage + ".png";
      const bytes = await page.screenshot({ path: path.join(out, leaf), animations: "disabled" });
      pictureHashes[leaf] = sha(bytes);
    }
    await begin("old");
    await assertColumn("a", "streaming", TEXT.old.a);
    await assertColumn("b", "complete", TEXT.old.b);
    await stop.click();
    await waitFor("old A stop not captured", () => Boolean(fx.state.held.old));
    fx.terminalOldBeforeAck();
    await assertColumn("a", "error", TEXT.old.a, true);
    await view.getByRole("button", { name: "都不留", exact: true }).click();
    await reset.click();
    await view.waitFor({ state: "detached" });

    await begin("current");
    await assertColumn("a", "streaming", TEXT.current.a);
    await assertColumn("b", "streaming", TEXT.current.b);
    await shot("before-old-ack");
    const liveCount = actualLive.length;
    const oldHeldMs = Math.round(performance.now() - fx.state.held.old.heldAt);
    assert.ok(oldHeldMs < 9000, "old ack left pending too close to the 15s request timeout");
    const oldAck = fx.releaseOldAck();
    await waitFor("old mock ack did not reach browser", () => responses.has(oldAck));
    // Allow the actual controller and Lit update to settle without a substitute event.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    await delay(200);
    const afterOldA = await assertColumn(
      "a",
      phase === "candidate" ? "streaming" : "error",
      TEXT.current.a,
      phase === "baseline",
    );
    const afterOldB = await assertColumn("b", "streaming", TEXT.current.b);
    assert.equal(actualLive.length, liveCount);
    await shot("old-ack-verdict");

    fx.finishCurrentA();
    const currentAStatus = phase === "candidate" ? "complete" : "error";
    const currentABody = phase === "candidate" ? TEXT.currentAFinal : TEXT.current.a;
    await assertColumn("a", currentAStatus, currentABody, phase === "baseline");
    await stop.click();
    await waitFor("current B stop not captured", () => Boolean(fx.state.held.current));
    fx.publishCurrentBProgress();
    await assertColumn("b", "streaming", TEXT.currentBTail);
    const beforeControlAck = actualLive.length;
    const currentHeldMs = Math.round(performance.now() - fx.state.held.current.heldAt);
    assert.ok(
      currentHeldMs < 9000,
      "current ack left pending too close to the 15s request timeout",
    );
    const currentAck = fx.releaseCurrentAck();
    await waitFor("current mock ack did not reach browser", () => responses.has(currentAck));
    const afterCurrentB = await assertColumn("b", "error", TEXT.currentBTail, true);
    const afterCurrentA = await assertColumn(
      "a",
      currentAStatus,
      currentABody,
      phase === "baseline",
    );
    assert.equal(
      actualLive.length,
      beforeControlAck,
      "terminal event would bypass ACK-only control",
    );
    await shot("current-ack-control");

    assert.equal(fx.state.hello, 1);
    assert.equal(fx.state.sent.length, 4);
    assert.deepEqual(
      fx.state.stops.map(({ round, side }) => [round, side]),
      [
        ["old", "a"],
        ["current", "b"],
      ],
    );
    assert.deepEqual(
      actualLive,
      fx.state.live.map(({ round, side, status }) => ({
        run: fx.state.rounds[round][side],
        status,
      })),
    );
    assert.equal(await page.locator("metre-app .live-error-banner").count(), 0);
    const receipt = {
      head,
      phase,
      pins,
      scope: "real compare view/controller, only a local synthetic mock",
      rounds: fx.state.rounds,
      mockIntents: { send: fx.state.sent.length, stop: fx.state.stops },
      realRequests: 0,
      heldAckMs: { old: oldHeldMs, current: currentHeldMs },
      oldAck: { observed: true, eventCountUnchanged: true, oldRun: fx.state.rounds.old.a },
      replacementVerdict: { a: afterOldA, b: afterOldB },
      currentControlVerdict: { a: afterCurrentA, b: afterCurrentB },
      currentAck: {
        observed: true,
        eventCountUnchanged: true,
        outcome: "B stopped after continued text",
      },
      live: fx.state.live,
      pictureHashes,
      blocked: [],
      browserErrors: [],
    };
    fs.writeFileSync(
      path.join(out, "metre-compare-stop-" + phase + ".json"),
      JSON.stringify(receipt, null, 2) + "\n",
    );
    console.log("[k83-compare-stop]", JSON.stringify(receipt));
  } finally {
    try {
      await browser?.close();
    } finally {
      for (const peer of wss.clients) {
        peer.terminate();
      }
      wss.close();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? "")).href) {
  await main();
}
