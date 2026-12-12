#!/usr/bin/env node
// Read-only hosted A/B of queued background work copy in the real standalone Metre UI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const script = "tools/pr-shots/metre-background-pending-label.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "3aeb686313a6155447d30a8b2d0ee32919bf6126";
const candidate = "5172db816099364365d9683ea0d5165725d2bf14";
const product = {
  "apps/metre-web/src/components/thread/turn-item-formatters.test.ts":
    "3035d482f055b4d4ea3728aca420914ef684fd0f",
  "apps/metre-web/src/components/thread/turn-item-formatters.ts":
    "1b38a6dc06bb7baeeb6b25009d3ecf31bf025df3",
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(dispatch.inputs?.script, script);
const appPin = dispatch.inputs?.sha;
const helper = process.env.GITHUB_SHA;
assert.ok(appPin === baseline || appPin === candidate, "use reviewed exact app pins only");
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = appPin === baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin);
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + baseline);
assert.equal(git("diff", "--name-only", "--no-renames", baseline, helper), script);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + baseline);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", baseline, appPin).split("\n").toSorted(),
    Object.keys(product).toSorted(),
  );
  for (const [name, blob] of Object.entries(product)) {
    assert.equal(git("ls-tree", appPin, "--", name), "100644 blob " + blob + "\t" + name);
  }
}
console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase }));
const outIndex = process.argv.indexOf("--out");
assert.ok(outIndex === -1 || process.argv[outIndex + 1], "missing output directory");
const out = path.resolve(outIndex === -1 ? "pr-shots" : process.argv[outIndex + 1]);
fs.mkdirSync(out, { recursive: true });

const dist = path.join(root, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: path.join(root, "apps", "metre-web"),
    stdio: "inherit",
  },
);
assert.ok(fs.existsSync(path.join(dist, "index.html")));
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
const calls = [];
const writes = [];
const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    writes.push(req.method);
    res.writeHead(405).end();
    return;
  }
  const url = new URL(req.url, "http://fixture");
  if (url.pathname === "/metre/control-ui-config.json") {
    res.setHeader("Content-Type", mime[".json"]);
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
        wsUrl: "ws://127.0.0.1:" + port + "/ws",
      }),
    );
    return;
  }
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404).end();
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(dist, relative);
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});

const key = "agent:main:queued-background-fixture";
const now = Date.now();
// Genuine background_work envelope shape from the gateway's adapter projection. These
// status events are fictional input to its browser client, not provider execution.
const work = [
  ["job-a", "pending"],
  ["job-a", "running"],
  ["job-a", "completed"],
  ["job-b", "future-protocol-state"],
  ["job-c", "cancelled"],
];
const events = work.map(([jobId, status], index) => ({
  threadId: key,
  sequence: index + 1,
  kind: "background_work",
  payload: { provider: "antigravity", jobId, id: jobId, status },
  timestamp: now + index,
}));
const counts = [1, 2, events.length];
const statuses = [
  phase === "baseline" ? "后台任务运行中" : "后台任务等待执行",
  "后台任务运行中",
  "后台任务已完成",
  "后台任务运行中",
  "后台任务已取消",
];
let revision = 0;
let handshakes = 0;
const replies = new Map([
  ["connect", { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }],
  [
    "sessions.list",
    { sessions: [{ key, label: "后台任务状态核对", updatedAt: now, model: "gpt-5.5" }] },
  ],
  ["chat.history", { sessionKey: key, messages: [] }],
  [
    "metre.board.snapshot",
    {
      generatedAt: now,
      voices: [],
      plan: [],
      pending: [],
      changes: [],
      measures: [],
      errors: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
      rawCount: 0,
      lastSequence: 0,
    },
  ],
  ["metre.board.pendingCount", { count: 0 }],
  ["metre.board.externalVoices", { voices: [] }],
  ["thread.pending.list", { threadId: key, pending: [] }],
  ["thread.background.list", { threadId: key, jobs: [] }],
  [
    "exec.approvals.get",
    { exists: true, hash: "background-status-fixture", file: { version: 1, agents: {} } },
  ],
  ["pinkie.guard.metreStatus", { locked: false }],
  ["pinkie.guard.status", { locked: false }],
  ["agents.bridge.status", { ok: true, agents: [] }],
  ["agents.bridge.list", { ok: true, agents: [] }],
]);
const knownWrites =
  /^(?:chat\.(?:send|abort)|sessions\.(?:patch|delete|archive|reset|create)|thread\.pending\.(?:resolve|cancel)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval)|pinkie\.guard\.(?:unlock|lock))$/;
const wss = new WebSocketServer({ server });
const replayCalls = [];
wss.on("connection", (socket) => {
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({
    type: "event",
    event: "connect.challenge",
    payload: { nonce: "background-status-fixture" },
  });
  socket.on("message", (bytes) => {
    const message = JSON.parse(String(bytes));
    if (message.type !== "req") {
      return;
    }
    const { method, params } = message;
    calls.push(method);
    if (method === "connect") {
      handshakes += 1;
    }
    let payload = replies.get(method);
    if (method === "thread.events.replay" && params?.threadId === key) {
      const through = counts[revision];
      const afterSequence = params.afterSequence ?? null;
      replayCalls.push({ threadId: params.threadId, afterSequence, revision, through });
      payload = {
        threadId: key,
        mode: "snapshot",
        events: events.slice(0, through),
        lastSequence: through,
        synchronized: true,
      };
    } else if (method === "pinkie.metre.memory" && params?.action === "list") {
      payload = { ok: true, items: [] };
    } else if (knownWrites.test(method) || method === "pinkie.metre.memory") {
      writes.push(method);
    }
    send(
      payload === undefined
        ? {
            type: "res",
            id: message.id,
            ok: false,
            error: { code: "fixture-read-only-or-unsupported" },
          }
        : { type: "res", id: message.id, ok: true, payload },
    );
  });
});
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const port = server.address().port;
const origin = "http://127.0.0.1:" + port;

function takeSnapshot(page) {
  return page.evaluate(() => {
    const app = document.querySelector("metre-app");
    const timeline = app.shadowRoot.querySelector("metre-timeline");
    const rows = [...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
    return {
      session: app.model.selectedKey,
      routeSession: new URL(location.href).searchParams.get("session"),
      rows: rows.map((row) => {
        const hint = row.shadowRoot.querySelector('.hint[role="status"]');
        const { left, top, right, bottom, width, height } = hint.getBoundingClientRect();
        return {
          id: row.item.id,
          thread: row.item.threadId,
          kind: row.item.kind,
          wire: row.item.envelope.payload,
          labels: [...hint.querySelectorAll("span")].map((span) => span.textContent.trim()),
          visible:
            width > 0 &&
            height > 0 &&
            left >= 0 &&
            top >= 0 &&
            right <= innerWidth &&
            bottom <= innerHeight,
        };
      }),
    };
  });
}

function checkSnapshot(snapshot, count) {
  assert.equal(snapshot.session, key);
  assert.equal(snapshot.routeSession, key);
  assert.equal(snapshot.rows.length, count);
  for (const [idx, row] of snapshot.rows.entries()) {
    assert.equal(row.id, "ev-" + (idx + 1));
    assert.equal(row.kind, "background_work");
    assert.equal(row.thread, key);
    assert.deepEqual(row.wire, events[idx].payload);
    assert.deepEqual(row.labels, [statuses[idx], "· " + events[idx].payload.jobId]);
    assert.ok(row.visible, "projected background hint must fit in the actual viewport");
  }
}

function dropLoopbackSocket() {
  const active = [...wss.clients].filter((client) => client.readyState === 1);
  assert.equal(active.length, 1, "one live loopback connection");
  active[0].close(1012, "synthetic reconnect");
}

async function waitForReplay(stage, cursor) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (
      handshakes === stage + 1 &&
      replayCalls.some(
        (call) =>
          call.revision === stage &&
          call.afterSequence === cursor &&
          call.through === counts[stage],
      )
    ) {
      return;
    }
    assert.ok(Date.now() < deadline, "real reconnect must carry the previous cursor");
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort("blockedbyclient"),
    );
    await context.routeWebSocket("**", async (socket) => {
      const url = new URL(socket.url());
      if (url.origin === origin.replace(/^http:/, "ws:") && ["/", "/ws"].includes(url.pathname)) {
        socket.connectToServer();
      } else {
        await socket.close({ code: 1008, reason: "loopback fixture only" });
      }
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("pk.metre.theme.mode", "day"));
    await page.goto(origin + "/metre/?theme=day&session=" + encodeURIComponent(key));
    const timeline = page.locator("metre-timeline");
    const hints = timeline.locator("metre-turn-item").locator('.hint[role="status"]');
    const samples = [];
    for (const [stage, name] of ["pending", "running", "terminal-controls"].entries()) {
      if (stage > 0) {
        revision = stage;
        dropLoopbackSocket();
      }
      await hints.nth(counts[stage] - 1).waitFor({ timeout: 35_000 });
      assert.equal(await page.locator("metre-app").count(), 1);
      await waitForReplay(stage, stage === 0 ? null : counts[stage - 1]);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const sample = await takeSnapshot(page);
      checkSnapshot(sample, counts[stage]);
      samples.push(sample);
      await page.screenshot({
        path: path.join(out, "metre-background-pending-" + phase + "-" + name + "-1440-day.png"),
      });
    }
    assert.deepEqual(samples[1].rows.slice(0, 1), samples[0].rows);
    assert.deepEqual(samples[2].rows.slice(0, 2), samples[1].rows);
    assert.equal(handshakes, 3);
    assert.ok(calls.includes("sessions.list") && calls.includes("chat.history"));
    assert.deepEqual(writes, [], "the fixture never changes the product or permission state");
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        app: appPin,
        helper,
        helperBlob,
        phase,
        samples,
        replayCalls,
        handshakes,
        writes,
      }),
    );
  } finally {
    await context.close();
  }
} finally {
  await browser?.close();
  for (const socket of wss.clients) {
    socket.terminate();
  }
  wss.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
}
