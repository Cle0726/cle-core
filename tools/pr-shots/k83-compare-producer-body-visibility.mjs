import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export const STOCK = "f4cd4992a85353078ee748c1dda6f5bfd5f85889";
export const PRODUCT = "ee4dc6daf5eaf92573bb6ae7ab5d996e854160a1";
export const SESSION = "agent:metre:compare-body-fixture";
const PROMPT = "只读合成测试：比较回复正文";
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
const STATUS = { streaming: "正在生成…", complete: "已完成" };
const A1 = "甲 · 实际流式开头";
const A2 = "继续追加";
const A3 = "甲 · 用新文本替换";
const A4 = "甲 · 内层最终正文";
const A5 = "完成后的第二段";
const B1 = "乙 · 旧格式正文";
const B2 = "乙 · 旧格式完成";
const FOREIGN_THREAD = "not visible: foreign thread";
const FOREIGN_RUN = "not visible: foreign run";
const TOOL = "not visible: tool result";
const REASONING = "not visible: reasoning";
const METADATA = "not visible: raw metadata";
const textBlock = (value) => ({ type: "text", text: value });
const snapshot = (...content) => ({ role: "assistant", content });

function verify(condition, reason) {
  if (!condition) {
    throw new Error("Fixture refused: " + reason);
  }
}

/** Synthetic isolated transport. Nothing is forwarded to a real service. */
export function createCompareFixture() {
  const state = { hello: 0, peers: 0, reads: 0, runs: {}, incoming: [], live: [], blocked: [] };
  const reads = {
    "sessions.list": (p) => ({
      sessions: p.archived ? [] : [{ key: SESSION, label: "比较正文 · 只读夹具", updatedAt: T0 }],
    }),
    "chat.history": (p) => {
      verify(p.sessionKey === SESSION, "history session");
      return {
        sessionKey: SESSION,
        messages: [
          { id: "history-fixture", role: "assistant", content: "比较正文校验", timestamp: T0 },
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
  function classifyStart(params) {
    verify(params.sessionKey === SESSION && params.message === PROMPT, "start session or content");
    const side = params.model === MODELS[0] ? "a" : params.model === MODELS[1] ? "b" : null;
    verify(side && !state.runs[side] && state.incoming.length < 2, "unexpected or duplicate start");
    const runId = params.idempotencyKey;
    const m = typeof runId === "string" && /^compare-([a-z0-9-]{8,80})-([ab])$/i.exec(runId);
    verify(m && m[2] === side, "start run identity");
    const counterpart = state.runs[side === "a" ? "b" : "a"];
    verify(!counterpart || counterpart.slice(0, -2) === runId.slice(0, -2), "round mismatch");
    state.runs[side] = runId;
    state.incoming.push({ side, runId });
    return runId;
  }
  function open(send, close) {
    state.peers += 1;
    if (state.peers !== 1) {
      state.blocked.push("unexpected second socket");
      close();
      return () => {};
    }
    output = send;
    send({ type: "event", event: "connect.challenge", payload: { nonce: "safe-compare-body-qa" } });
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
          // Two fake starts, one per column. No provider, subsequent send, or abort.
          respond(id, { runId: classifyStart(params) });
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
    publish(side, body) {
      verify(state.incoming.length === 2 && state.runs[side], "event before both starts");
      const payload = { sessionKey: SESSION, runId: state.runs[side], ...body };
      state.live.push(payload);
      output({ type: "event", event: "chat", payload });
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
      phase === "baseline"
        ? "48997923cb53f99cab610dca95f68326d1edbbfe"
        : "a9f65076c69f27c8a67cc611dad4da88e81309db",
    "apps/metre-web/src/controllers/compare-live-controller.ts":
      "ab34c660770a45e745fc1227320a488babf7287e",
    "apps/metre-web/src/transport/chat-history-client.ts":
      "0835c00597905d3438fe0c078ade6f721454b375",
    "src/gateway/server-chat.ts": "5d80e8ab3e055806a614fe660d2f3e144510dc99",
    "src/gateway/server-methods/chat.ts": "71554f6f4b5d015c1595a3aa8de64b585e88b7b1",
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
    const actualLive = [];
    page.on("pageerror", (error) => errors.push(error.message.slice(0, 250)));
    page.on("websocket", (socket) => {
      sockets.push(socket.url());
      socket.on("framereceived", ({ payload }) => {
        const f = JSON.parse(String(payload));
        if (f.type === "event" && f.event === "chat") {
          actualLive.push(f.payload);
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
    const view = page.locator("metre-compare");
    const columns = view.locator("section.column");
    const picker = page.locator("metre-composer-bar textarea").first();
    const records = {};
    function assertContainedTraffic() {
      assert.deepEqual(external, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(fx.state.blocked, []);
      assert.deepEqual(sockets, [wsUrl]);
    }
    async function stage(name, aStatus, aBody, bStatus, bBody) {
      const info = [
        { label: "回复 " + MODELS[0], status: aStatus, body: aBody },
        { label: "回复 " + MODELS[1], status: bStatus, body: bBody },
      ];
      await waitFor("real compare DOM did not reach " + name, async () => {
        if ((await columns.count()) !== info.length) {
          return false;
        }
        for (const [i, expectation] of info.entries()) {
          const col = columns.nth(i);
          const label = await col.getAttribute("aria-label");
          const status = col.locator(".status");
          const body = col.locator(".body");
          if (
            !(await col.isVisible()) ||
            !(await status.isVisible()) ||
            label !== expectation.label ||
            (await status.textContent()) !== STATUS[expectation.status] ||
            (await body.textContent()) !== expectation.body
          ) {
            return false;
          }
        }
        return true;
      });
      records[name] = [];
      for (const [i, expectation] of info.entries()) {
        const col = columns.nth(i);
        const status = col.locator(".status");
        const body = col.locator(".body");
        assert.equal(await status.getAttribute("data-status"), expectation.status);
        const box = await col.boundingBox();
        assert.ok(box && box.width > 0 && box.height > 0 && box.y + box.height > 0 && box.y < 950);
        if (expectation.body.length > 0) {
          assert.ok(await body.isVisible(), "expected rendered body to contribute visible layout");
          assert.equal(await body.textContent(), expectation.body);
        }
        assert.equal(await col.getByRole("alert").count(), 0);
        records[name].push({
          label: await col.getAttribute("aria-label"),
          status: await status.textContent(),
          body: await body.textContent(),
        });
      }
      const comparisonText = (await columns.allTextContents()).join("\n");
      for (const hidden of [FOREIGN_THREAD, FOREIGN_RUN, TOOL, REASONING, METADATA]) {
        assert.ok(!comparisonText.includes(hidden), "foreign body or private metadata rendered");
      }
      assertContainedTraffic();
    }
    async function witness(side, data) {
      fx.publish(side, data);
      const n = fx.state.live.length;
      await waitFor("fixture event " + n + " not delivered", () => actualLive.length >= n);
      assert.deepEqual(actualLive, fx.state.live);
      // No follow-up chat event is sent to make this repaint. Let the real Lit update settle.
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(resolve));
          }),
      );
    }
    const pictureHashes = {};
    async function shot(stageName) {
      const leaf = "metre-compare-body-" + phase + "-" + stageName + ".png";
      const bytes = await page.screenshot({ path: path.join(out, leaf), animations: "disabled" });
      pictureHashes[leaf] = sha(bytes);
    }
    const isCandidate = phase === "candidate";
    const shown = (body) => (isCandidate ? body : "");
    await start.waitFor({ state: "visible" });
    await picker.fill(PROMPT);
    await waitFor("compare launcher stayed disabled", () => start.isEnabled());
    await start.click();
    await view.waitFor({ state: "visible" });
    await waitFor("exact two local mock starts not observed", () => fx.state.incoming.length === 2);
    await stage("started", "streaming", "", "streaming", "");

    // Legacy top-level body proves the shell is alive on both production revisions.
    await witness("b", { state: "delta", seq: 1, text: B1 });
    await stage("flat-control", "streaming", "", "streaming", B1);
    // The ordinary producer sends cumulative assistant content alongside its incremental text.
    await witness("a", { state: "delta", seq: 1, deltaText: A1, message: snapshot(textBlock(A1)) });
    await stage("first-delta", "streaming", shown(A1), "streaming", B1);
    await witness("a", {
      state: "delta",
      seq: 2,
      deltaText: A2,
      message: snapshot(textBlock(A1 + A2)),
    });
    await stage("cumulative-delta", "streaming", shown(A1 + A2), "streaming", B1);
    await shot("cumulative-delta");

    // Exact A run elsewhere and a foreign run here must not overwrite or terminate A.
    await witness("a", {
      sessionKey: "agent:metre:other-fixture",
      state: "final",
      seq: 1,
      text: FOREIGN_THREAD,
      message: snapshot(textBlock(FOREIGN_THREAD)),
    });
    await stage("foreign-thread", "streaming", shown(A1 + A2), "streaming", B1);
    await witness("a", {
      runId: "fixture-non-owned-run",
      state: "final",
      seq: 1,
      text: FOREIGN_RUN,
      message: snapshot(textBlock(FOREIGN_RUN)),
    });
    await stage("foreign-run", "streaming", shown(A1 + A2), "streaming", B1);

    // B can complete first without interchanging the columns or changing A.
    await witness("b", { state: "final", seq: 2, text: B2 });
    await stage("flat-final", "streaming", shown(A1 + A2), "complete", B2);
    await witness("a", {
      state: "delta",
      seq: 3,
      deltaText: A3,
      replace: true,
      message: snapshot(textBlock(A3)),
    });
    await stage("replacement", "streaming", shown(A3), "complete", B2);
    await shot("replacement");
    // server-chat.ts can flush the delta and send a terminal event at the same sequence.
    await witness("a", {
      state: "final",
      seq: 3,
      message: {
        ...snapshot(
          textBlock(A4),
          { type: "thinking", text: REASONING },
          { type: "tool_result", text: TOOL },
          textBlock(A5),
        ),
        text: METADATA,
      },
    });
    await stage("nested-final", "complete", shown(A4 + "\n" + A5), "complete", B2);
    await shot("nested-final");
    assert.equal(fx.state.hello, 1);
    assert.equal(fx.state.incoming.length, 2);
    assert.deepEqual(fx.state.incoming.map(({ side }) => side).toSorted(), ["a", "b"]);
    assert.equal(actualLive.length, 8);
    assert.equal(await page.locator("metre-app .live-error-banner").count(), 0);
    assertContainedTraffic();
    const receipt = {
      head,
      phase,
      pins,
      scope:
        "Exact compiled Metre compare body, isolated synthetic loopback; no backend, bridge or provider",
      runs: fx.state.runs,
      mockIntents: { start: fx.state.incoming.length, resend: 0, stop: 0 },
      realRequests: 0,
      wire: actualLive.map(
        ({ runId, sessionKey, state, seq, deltaText, replace, message, text }) => ({
          runId,
          sessionKey,
          state,
          seq,
          deltaText,
          replace,
          blockTypes: message?.content?.map((block) => block.type),
          flatText: typeof text === "string",
        }),
      ),
      observed: records,
      pictureHashes,
      blocked: [],
      browserErrors: [],
    };
    fs.writeFileSync(
      path.join(out, "metre-compare-body-" + phase + ".json"),
      JSON.stringify(receipt, null, 2) + "\n",
    );
    console.log("[k83-compare-body]", JSON.stringify(receipt));
  } finally {
    try {
      await browser?.close();
    } finally {
      for (const peer of wss.clients) {
        peer.terminate();
      }
      wss.close();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    }
  }
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? "")).href) {
  await main();
}
