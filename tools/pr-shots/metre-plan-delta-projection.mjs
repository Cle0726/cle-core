#!/usr/bin/env node
// Read-only hosted A/B of native Codex plan projection and replay in standalone Metre.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const script = "tools/pr-shots/metre-plan-delta-projection.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "bd06bb4e76bd1c6132c61903bda76cb2d35b6737";
const candidate = "c53070451df223cfe3f6fb6bef2c596eee26f117";
const product = {
  "apps/metre-web/src/state/thread-store-plan-delta.test.ts":
    "9536be03d0b4b235c16d1c6719bbbc93cdc54fdb",
  "apps/metre-web/src/state/thread-store.ts": "ffe87c93386445aace7012e1c0309084517986e2",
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

const key = "agent:main:plan-delta-fixture";
const now = Date.now();
const turnA = "fixture-turn-a";
const turnB = "fixture-turn-b";
const codex = { provider: "codex", turnId: turnA };
const events = [
  { ...codex, delta: "核对" },
  { ...codex, turnId: turnB, delta: "尚未定稿的另一项计划" },
  { ...codex, delta: "清单" },
  {
    provider: "antigravity",
    turnId: turnA,
    plan: [{ content: "保留另一提供方清单", status: "completed", priority: "medium" }],
  },
  {
    ...codex,
    plan: [
      { step: "核对清单", status: "completed" },
      { step: "复查结果", status: "pending" },
    ],
  },
].map((payload, index) => ({
  threadId: key,
  sequence: index + 1,
  kind: "plan.updated",
  payload,
  timestamp: now + index,
}));
let revision = 0;
let handshakes = 0;
const replies = new Map([
  ["connect", { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }],
  [
    "sessions.list",
    { sessions: [{ key, label: "计划展示核对", updatedAt: now, model: "gpt-5.5" }] },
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
  ["exec.approvals.get", { exists: true, hash: "plan-fixture", file: { version: 1, agents: {} } }],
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
    payload: { nonce: "plan-delta-fixture" },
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
      const through = revision === 0 ? 4 : 5;
      replayCalls.push({
        threadId: params.threadId,
        afterSequence: params.afterSequence ?? null,
        revision,
        through,
      });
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
        const card = row.shadowRoot.querySelector('[data-testid="turn-plan-card"]');
        const pre = row.shadowRoot.querySelector("pre");
        const { left, right, top, bottom, width, height } = (
          card ??
          pre ??
          row
        ).getBoundingClientRect();
        return {
          id: row.item.id,
          thread: row.item.threadId,
          kind: row.item.kind,
          wire: row.item.envelope.payload,
          preview: pre?.textContent ?? null,
          progress: card?.querySelector(".plan-progress")?.textContent?.trim() ?? null,
          steps: card
            ? [...card.querySelectorAll(".plan-step")].map((step) => ({
                status: step.getAttribute("data-status"),
                spoken: step.firstElementChild.getAttribute("aria-label"),
                text: step.lastElementChild.textContent.trim(),
              }))
            : null,
          inView:
            width > 0 &&
            height > 0 &&
            left >= 0 &&
            right <= innerWidth &&
            top >= 0 &&
            bottom <= innerHeight,
        };
      }),
    };
  });
}

function checkSnapshot(sample, expected, checklistPresent) {
  assert.equal(sample.session, key);
  assert.equal(sample.routeSession, key);
  assert.deepEqual(
    sample.rows.map((row) => row.id),
    expected.map((seq) => "ev-" + seq),
  );
  assert.equal(new Set(sample.rows.map((row) => row.id)).size, expected.length);
  assert.ok(
    sample.rows.every((row) => row.thread === key && row.kind === "plan.updated" && row.inView),
  );
  for (const [index, seq] of expected.entries()) {
    const row = sample.rows[index];
    const target = events[seq - 1].payload;
    assert.deepEqual(row.wire, target, "unchanged identity and exact supported payload");
    if (typeof target.delta === "string") {
      assert.equal(row.steps, null);
      assert.deepEqual(JSON.parse(row.preview), target);
    } else {
      assert.equal(row.preview, null);
    }
  }
  const foreign = sample.rows.find((row) => row.id === "ev-4");
  assert.equal(foreign.progress, "1/1");
  assert.deepEqual(foreign.steps, [
    { status: "completed", spoken: "已完成", text: "保留另一提供方清单" },
  ]);
  if (checklistPresent) {
    const card = sample.rows.find((row) => row.id === "ev-5");
    assert.equal(card.progress, "1/2");
    assert.deepEqual(card.steps, [
      { status: "completed", spoken: "已完成", text: "核对清单" },
      { status: "pending", spoken: "待办", text: "复查结果" },
    ]);
  }
}

function dropLoopbackSocket() {
  const active = [...wss.clients].filter((client) => client.readyState === 1);
  assert.equal(active.length, 1, "exactly one selected live loopback connection");
  active[0].close(1012, "read-only fixture reconnect");
}

async function waitForReplay(wantRevision, cursor, sockets) {
  const target = Date.now() + 30_000;
  for (;;) {
    if (
      handshakes >= sockets &&
      replayCalls.some((call) => call.revision === wantRevision && call.afterSequence === cursor)
    ) {
      return;
    }
    assert.ok(Date.now() < target, "native reconnect did not send the previous cursor");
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
    // Actual Lit application only; synthetic data enters through the supported wire snapshot.
    const timeline = page.locator("metre-timeline");
    const warmCard = timeline.getByText("保留另一提供方清单", { exact: true });
    await warmCard.waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    assert.equal(await page.locator("metre-app").count(), 1);
    await waitForReplay(0, null, 1);
    const warm = await takeSnapshot(page);
    checkSnapshot(warm, [1, 2, 3, 4], false);
    assert.equal(handshakes, 1);
    const shot = (stage) =>
      page.screenshot({
        path: path.join(out, "metre-plan-delta-" + phase + "-" + stage + "-1440-day.png"),
      });
    await shot("before-checklist");

    revision = 1;
    dropLoopbackSocket();
    const completedCard = timeline.getByText("核对清单", { exact: true });
    await completedCard.waitFor({ timeout: 35_000 });
    await waitForReplay(1, 4, 2);
    const expected = phase === "baseline" ? [1, 2, 3, 4, 5] : [2, 4, 5];
    const afterChecklist = await takeSnapshot(page);
    checkSnapshot(afterChecklist, expected, true);
    assert.equal(handshakes, 2);
    await shot("checked");

    // Wait for actual Lit publication from the unchanged replay response, not mere request receipt.
    const previousItems = await timeline.evaluateHandle((node) => node.items);
    try {
      revision = 2;
      dropLoopbackSocket();
      await waitForReplay(2, 5, 3);
      await page.waitForFunction((previous) => {
        const app = document.querySelector("metre-app");
        const live = app.shadowRoot.querySelector("metre-timeline");
        return app.model.connection === "connected" && live.items !== previous;
      }, previousItems);
    } finally {
      await previousItems.dispose();
    }
    const repeated = await takeSnapshot(page);
    checkSnapshot(repeated, expected, true);
    assert.deepEqual(repeated, afterChecklist);
    assert.equal(handshakes, 3);
    assert.ok(calls.includes("sessions.list") && calls.includes("chat.history"));
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        app: appPin,
        helper,
        helperBlob,
        phase,
        warm,
        afterChecklist,
        repeated,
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
