import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export const STOCK = "bd06bb4e76bd1c6132c61903bda76cb2d35b6737";
export const PATCHED = "ce29440a91255e11652a7d1de672f517e19942d6";
export const THREAD = "agent:metre:k83-replay-proof";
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
const BODY = {
  1: "K83_PROOF_SEQ_1 · 重连前已显示",
  2: "K83_PROOF_SEQ_2 · 只通过回放补齐",
  3: "K83_PROOF_SEQ_3 · 触发回放的实时事件",
};

function event(sequence) {
  assert.ok(Object.hasOwn(BODY, sequence));
  return {
    threadId: THREAD,
    sequence,
    at: T0 + sequence * 1000,
    kind: "assistant_message",
    payload: { role: "assistant", text: BODY[sequence] },
  };
}

function stopFixture(kind) {
  // Never echo incoming params or request data into CI receipts.
  throw new Error("Rejected fixture request: " + kind);
}

export function createReplayFixture() {
  const s = {
    peers: [],
    accepted: 0,
    reads: {},
    lastReplayAt: 0,
    allReplays: [],
    live: [],
    phase: "bootstrap",
    heldHello: null,
    heldReplay: null,
    gapReplies: [],
    blocked: [],
  };
  const hello = { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } };
  const reads = {
    "sessions.list": (p) => ({
      sessions: p.archived ? [] : [{ key: THREAD, label: "回放校验 · 只读夹具", updatedAt: T0 }],
    }),
    "chat.history": (p) => {
      if (p.sessionKey !== THREAD) {
        stopFixture("history thread mismatch");
      }
      return { sessionKey: THREAD, messages: [] };
    },
    "thread.pending.list": () => ({ threadId: THREAD, pending: [], descendants: [] }),
    "thread.background.list": () => ({ threadId: THREAD, jobs: [] }),
    "metre.board.snapshot": () => ({
      generatedAt: T0,
      voices: [],
      pending: [],
      rawCount: 0,
      lastSequence: 0,
    }),
    "pinkie.guard.metreStatus": () => ({
      configured: false,
      required: false,
      locked: false,
      unlocked: true,
      lockedUntil: 0,
    }),
    "agents.bridge.catalog": () => ({ items: [] }),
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
  const respond = (peer, id, payload) => peer.send({ type: "res", id, ok: true, payload });
  function approveHello(peer, id) {
    peer.connected = true;
    s.accepted += 1;
    respond(peer, id, hello);
  }
  function replay(peer, id, cursor, end, stage) {
    const sequences = end === 1 ? (cursor === 0 ? [1] : []) : cursor === 1 ? [2, 3] : [];
    const reply = {
      threadId: THREAD,
      mode: cursor === 0 ? "snapshot" : "delta",
      events: sequences.map(event),
      lastSequence: end,
      synchronized: true,
    };
    if (stage === "gap") {
      s.gapReplies.push({ peer: peer.id, id, cursor, sequences, end });
    }
    respond(peer, id, reply);
  }
  function handleReplay(peer, id, params) {
    if (params.threadId !== THREAD || Object.hasOwn(params, "cursor")) {
      stopFixture("unexpected replay thread/shape");
    }
    const cursor = params.afterSequence ?? 0;
    if (!Number.isSafeInteger(cursor) || s.allReplays.length >= 12) {
      stopFixture("unexpected replay cursor/count");
    }
    s.lastReplayAt = Date.now();
    s.allReplays.push({ peer: peer.id, cursor, stage: s.phase });
    if (s.phase === "live-gap") {
      if (peer.id !== 2 || cursor !== 1 || s.heldReplay || s.gapReplies.length) {
        stopFixture("unexpected duplicate/foreign gap read");
      }
      s.heldReplay = { peer, id, cursor };
      return;
    }
    if (s.phase === "released") {
      if (peer.id !== 2 || cursor !== 3 || s.gapReplies.length !== 1) {
        stopFixture("unexpected extra gap replay");
      }
      replay(peer, id, cursor, 3, "gap");
      return;
    }
    if (cursor !== 0 && cursor !== 1) {
      stopFixture("pre-gap cursor moved unexpectedly");
    }
    replay(peer, id, cursor, 1, "pre-gap");
  }
  function accept(send, close) {
    const peer = { id: s.peers.length + 1, connected: false, send, close };
    if (peer.id > 2) {
      s.blocked.push("unexpected third socket");
      close();
      return () => {};
    }
    s.peers.push(peer);
    send({
      type: "event",
      event: "connect.challenge",
      payload: { nonce: "k83-pr-shots-fixture-" + peer.id },
    });
    return (input) => {
      let frame;
      try {
        frame = JSON.parse(String(input));
        const { type, id, method, params = {} } = frame ?? {};
        if (type !== "req" || typeof id !== "string" || id.length > 100) {
          stopFixture("malformed request");
        }
        if (method === "connect") {
          if (
            peer.connected ||
            s.heldHello ||
            Object.hasOwn(params, "auth") ||
            Object.hasOwn(params, "device")
          ) {
            stopFixture("unexpected connect shape");
          }
          if (peer.id === 1) {
            approveHello(peer, id);
          } else {
            s.heldHello = { peer, id };
          }
          return;
        }
        if (
          !peer.connected ||
          (!Object.hasOwn(reads, method) && method !== "thread.events.replay")
        ) {
          stopFixture("out-of-contract method");
        }
        if (Object.hasOwn(params, "threadId") && params.threadId !== THREAD) {
          stopFixture("out-of-contract thread");
        }
        s.reads[method] = (s.reads[method] ?? 0) + 1;
        if (Object.values(s.reads).reduce((sum, count) => sum + count, 0) > 90) {
          stopFixture("read limit exceeded");
        }
        if (method === "thread.events.replay") {
          handleReplay(peer, id, params);
        } else {
          respond(peer, id, reads[method](params));
        }
      } catch (error) {
        s.blocked.push(
          error instanceof Error && error.message.startsWith("Rejected fixture request: ")
            ? error.message
            : "malformed fixture frame",
        );
        if (typeof frame?.id === "string" && frame.id.length <= 100) {
          peer.send({
            type: "res",
            id: frame.id,
            ok: false,
            error: { code: "unavailable", message: "Synthetic fixture refused this request" },
          });
        }
      }
    };
  }
  return {
    s,
    accept,
    disconnect() {
      assert.equal(s.accepted, 1);
      assert.equal(s.phase, "bootstrap");
      s.phase = "reconnect";
      s.peers[0].close();
    },
    releaseHello() {
      assert.ok(s.heldHello);
      assert.equal(s.heldHello.peer.id, 2);
      const { peer, id } = s.heldHello;
      s.heldHello = null;
      approveHello(peer, id);
    },
    emitOnlyGap() {
      assert.equal(s.accepted, 2);
      assert.equal(s.phase, "reconnect");
      s.phase = "live-gap";
      s.live.push(3);
      s.peers[1].send({ type: "event", event: "thread.event", payload: event(3) });
    },
    releaseReplay() {
      assert.equal(s.phase, "live-gap");
      assert.ok(s.heldReplay);
      const { peer, id, cursor } = s.heldReplay;
      s.heldReplay = null;
      s.phase = "released";
      replay(peer, id, cursor, 3, "gap");
    },
  };
}

async function poll(message, condition, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await condition()) {
      return;
    }
    await delay(35);
  }
  throw new Error(message);
}

async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "Use the reviewed hosted PR-shots workflow");
  assert.equal(process.env.SHOTS_MODE, "bare", "Requires existing bare app-only build mode");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const phase = head === STOCK ? "baseline" : head === PATCHED ? "candidate" : null;
  assert.ok(phase, "Run only exact stock bd06 or lint-corrected product ce29440a");
  const appPaths = [
    "apps/metre-web/src/components/metre-app.ts",
    "apps/metre-web/src/transport/thread-stream-client.ts",
  ];
  const blobs = appPaths.map((file) =>
    execFileSync("git", ["rev-parse", head + ":" + file], { cwd: ROOT, encoding: "utf8" }).trim(),
  );
  assert.deepEqual(
    blobs,
    phase === "candidate"
      ? ["fba2ed224720fae73499742654e4f2c26e50b22e", "033e680dcb176853d80bfe80b8f96c8e07c6a0bc"]
      : ["49ed38960766fb7671181fe5d58ecb02360742db", "d29da6fbc259cb4b2ad2045cebeee7df44f095ef"],
    "Exact implementation blobs required",
  );
  assert.equal(
    execFileSync(
      "git",
      ["status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"],
      {
        cwd: ROOT,
        encoding: "utf8",
      },
    ).trim(),
    "",
    "App checkout is not clean",
  );
  const outAt = process.argv.indexOf("--out");
  assert.ok(outAt === -1 || process.argv[outAt + 1], "--out directory missing");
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
  const fx = createReplayFixture();
  const s = fx.s;
  let origin;
  let wsUrl;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    if (req.method !== "GET") {
      s.blocked.push("unexpected HTTP method");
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
  server.on("upgrade", (req, socket, headBytes) => {
    // Stock resolveWebSocketUrl strips the trailing /metre and dials the same host at /.
    if (req.url !== "/" || req.headers.origin !== origin || socket.remoteAddress !== "127.0.0.1") {
      s.blocked.push("non-fixture websocket upgrade");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, headBytes, (ws) => wss.emit("connection", ws));
  });
  wss.on("connection", (ws) => {
    const handle = fx.accept(
      (frame) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(frame));
        }
      },
      () => ws.close(1012, "synthetic boot cycle"),
    );
    ws.on("message", handle);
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
    const pageErrors = [];
    const outside = [];
    const socketUrls = [];
    const deliveredResponses = new Set();
    const deliveredLive = [];
    page.on("pageerror", (error) => pageErrors.push(error.message.slice(0, 250)));
    page.on("websocket", (socket) => {
      socketUrls.push(socket.url());
      socket.on("framereceived", ({ payload }) => {
        const frame = JSON.parse(String(payload));
        if (frame.type === "res" && frame.ok === true) {
          deliveredResponses.add(frame.id);
        } else if (frame.type === "event" && frame.event === "thread.event") {
          deliveredLive.push(frame.payload.sequence);
        }
      });
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== origin || request.method() !== "GET") {
        outside.push("unexpected HTTP origin/method");
        await route.abort();
        return;
      }
      await route.continue();
    });
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(THREAD), {
      waitUntil: "domcontentloaded",
    });
    const linked = (connection) =>
      page.waitForFunction(
        ({ connection, thread }) => {
          const model = document.querySelector("metre-app")?.model;
          return model?.selectedKey === thread && model.connection === connection;
        },
        { connection, thread: THREAD },
        { timeout: 9000 },
      );
    const rows = () =>
      page.locator("metre-timeline metre-turn-item").evaluateAll((items) => {
        const mounted = [];
        const visible = [];
        for (const row of items) {
          const seq = [
            ...(row.shadowRoot?.textContent?.matchAll(/K83_PROOF_SEQ_(\d+)/g) ?? []),
          ].map((m) => Number(m[1]));
          mounted.push(...seq);
          const box = row.getBoundingClientRect();
          const clip = row.closest(".scroll")?.getBoundingClientRect();
          const style = getComputedStyle(row);
          if (
            row.isConnected &&
            clip &&
            style.visibility === "visible" &&
            style.display !== "none" &&
            Math.min(clip.right, box.right, window.innerWidth) > Math.max(0, clip.left, box.left) &&
            Math.min(clip.bottom, box.bottom, window.innerHeight) > Math.max(0, clip.top, box.top)
          ) {
            visible.push(...seq);
          }
        }
        return { mounted, visible };
      });
    const painted = async () => (await rows()).visible;
    function clean() {
      assert.deepEqual(outside, []);
      assert.deepEqual(s.blocked, []);
      assert.deepEqual(pageErrors, []);
      assert.ok(socketUrls.every((u) => u === wsUrl));
    }
    const shotHashes = {};
    async function shot(label) {
      clean();
      const filename = "metre-k83-gap-" + phase + "-" + label + ".png";
      const bytes = await page.screenshot({
        path: path.join(out, filename),
        animations: "disabled",
      });
      shotHashes[filename] = createHash("sha256").update(bytes).digest("hex");
    }

    await linked("connected");
    await poll(
      "initial authorized fixture row did not paint",
      async () => (await painted()).join() === "1",
    );
    fx.disconnect();
    await poll("reconnect hello was not held on the second real socket", () =>
      Boolean(s.heldHello),
    );
    await linked("reconnecting");
    const banner = page.locator("metre-offline-banner [role=status]");
    assert.ok(await banner.isVisible(), "ordinary reconnect banner did not appear");
    assert.equal(await banner.getAttribute("data-status"), "reconnecting");
    const send = page
      .locator("metre-composer-bar")
      .getByRole("button", { name: "发送", exact: true });
    assert.ok(await send.isDisabled(), "send button enabled before reconnect");
    fx.releaseHello();
    await linked("connected");
    await poll(
      "active-thread reconnect read did not settle",
      () =>
        s.allReplays.some((read) => read.peer === 2 && read.cursor === 1) &&
        Date.now() - s.lastReplayAt >= 350,
    );
    assert.equal(await banner.count(), 0, "transport banner did not clear when connected");
    assert.deepEqual(await painted(), [1]);
    const preGapCount = s.allReplays.length;
    fx.emitOnlyGap();
    await poll("real seq3 did not start a held replay from cursor 1", () => Boolean(s.heldReplay));
    assert.deepEqual(deliveredLive, [3], "unexpected live input before verdict");
    assert.deepEqual(await painted(), [1], "gap displayed an unconfirmed partial tail");
    await shot("held");

    fx.releaseReplay();
    await poll(
      "did not observe the exact released and coalesced browser replies",
      () =>
        s.gapReplies.length === 2 &&
        s.gapReplies.every((entry) => deliveredResponses.has(entry.id)),
    );
    if (phase === "candidate") {
      await poll(
        "settled replay did not itself paint recovered rows",
        async () => (await painted()).join() === "1,2,3",
      );
    }
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    await delay(600);
    const { mounted, visible: seen } = await rows();
    assert.deepEqual(mounted, seen, "a fixture row is mounted but clipped");
    assert.deepEqual(seen, phase === "candidate" ? [1, 2, 3] : [1], "unexpected verdict rows");
    assert.equal(new Set(seen).size, seen.length);
    assert.deepEqual(deliveredLive, [3], "later input supplied a sentinel");
    assert.deepEqual(s.live, [3], "fixture emitted another live event");
    assert.deepEqual(
      s.gapReplies.map(({ cursor, sequences, end }) => ({ cursor, sequences, end })),
      [
        { cursor: 1, sequences: [2, 3], end: 3 },
        { cursor: 3, sequences: [], end: 3 },
      ],
    );
    assert.equal(s.allReplays.length - preGapCount, 2, "read count changed");
    assert.equal(s.accepted, 2, "expected two real loopback handshakes");
    assert.equal(socketUrls.length, 2, "expected two observed browser sockets");
    assert.equal(await page.locator("metre-app .live-error-banner").count(), 0);
    await shot("verdict");
    const receipt = {
      version: 1,
      head,
      phase,
      blobs,
      scope:
        "stock standalone browser on real loopback WebSocket; mock data; not two native windows",
      browserSockets: socketUrls.length,
      handshakes: s.accepted,
      deliveredLive,
      afterReplayDeliveredToBrowser: [2, 3],
      visibleBeforeRelease: [1],
      mountedVerdict: mounted,
      visibleVerdict: seen,
      replayCursors: s.allReplays.map(({ peer, cursor, stage }) => ({ peer, cursor, stage })),
      gapReplays: s.gapReplies.map(({ cursor, sequences, end }) => ({ cursor, sequences, end })),
      sentOrMutated: 0,
      blocked: [],
      pageErrors: [],
      shotHashes,
    };
    fs.writeFileSync(
      path.join(out, "metre-k83-gap-" + phase + ".json"),
      JSON.stringify(receipt, null, 2) + "\n",
    );
    console.log("[k83-gap]", JSON.stringify(receipt));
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
