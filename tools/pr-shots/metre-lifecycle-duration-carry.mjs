#!/usr/bin/env node
// Read-only hosted A/B of completed lifecycle strips through standalone current Metre.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const script = "tools/pr-shots/metre-lifecycle-duration-carry.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "652e7f444626f51ff49947e3edbdaa292a10c84a";
const candidate = "3aeb686313a6155447d30a8b2d0ee32919bf6126";
const product = {
  "apps/metre-web/src/components/thread/metre-lifecycle-duration.test.ts":
    "8dda718c15fc7a824d6785513d3eb890f22e47c9",
  "apps/metre-web/src/components/thread/turn-item-formatters.ts":
    "cc2e55e52819307e4ba56fdf53ab878a39f22510",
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

const key = "agent:main:lifecycle-duration-fixture";
const now = Date.now();
const durations = [119_499, 119_500, 119_999, 120_000, 120_500];
const events = durations.map((duration, index) => {
  const sequence = index + 1;
  const startedAt = now - (durations.length - index) * 180_000;
  const endedAt = startedAt + duration;
  return {
    threadId: key,
    sequence,
    kind: "agent_lifecycle",
    timestamp: endedAt,
    payload: {
      runId: "duration-probe-" + sequence,
      stream: "lifecycle",
      data: { phase: "end", startedAt, endedAt },
    },
  };
});
const replies = new Map([
  ["connect", { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }],
  [
    "sessions.list",
    { sessions: [{ key, label: "计时格式核对", updatedAt: now, model: "gpt-5.5" }] },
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
    { exists: true, hash: "duration-fixture", file: { version: 1, agents: {} } },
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
    payload: { nonce: "lifecycle-duration-fixture" },
  });
  socket.on("message", (bytes) => {
    const message = JSON.parse(String(bytes));
    if (message.type !== "req") {
      return;
    }
    const { method, params } = message;
    calls.push(method);
    let payload = replies.get(method);
    if (method === "thread.events.replay" && params?.threadId === key) {
      replayCalls.push({ threadId: params.threadId, afterSequence: params.afterSequence ?? null });
      payload = {
        threadId: key,
        mode: "snapshot",
        events,
        lastSequence: events.length,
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
    // Observe built production components. Never set app properties, HTML, or result text.
    const rows = page.locator("metre-timeline").locator("metre-turn-item");
    const strips = rows.locator('[data-testid="turn-lifecycle-strip"][role="status"]');
    await strips.nth(durations.length - 1).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    assert.equal(await strips.count(), durations.length);
    assert.equal(await page.locator("metre-app").count(), 1);
    const samples = await rows.evaluateAll((nodes) =>
      nodes.map((node) => {
        const strip = node.shadowRoot.querySelector(
          '[data-testid="turn-lifecycle-strip"][role="status"]',
        );
        if (!strip) {
          return null;
        }
        const { left, top, right, bottom, height, width } = strip.getBoundingClientRect();
        return {
          key: node.item.threadId,
          id: node.item.id,
          tone: strip.dataset.tone,
          spans: [...strip.querySelectorAll("span")].map((span) => span.textContent.trim()),
          durationVisible:
            Boolean(strip.children[1]?.getClientRects().length) &&
            getComputedStyle(strip.children[1]).visibility === "visible",
          inView:
            height > 0 &&
            width > 0 &&
            left >= 0 &&
            top >= 0 &&
            right <= innerWidth &&
            bottom <= innerHeight,
        };
      }),
    );
    const expected =
      phase === "baseline"
        ? ["1 分 59 秒", "1 分 60 秒", "1 分 60 秒", "2 分钟", "2 分 1 秒"]
        : ["1 分 59 秒", "2 分钟", "2 分钟", "2 分钟", "2 分 1 秒"];
    assert.deepEqual(
      samples.map((sample) => sample?.id),
      events.map((event) => "ev-" + event.sequence),
    );
    assert.ok(
      samples.every(
        (sample) =>
          sample.key === key && sample.tone === "done" && sample.inView && sample.durationVisible,
      ),
      "visible selected lifecycle rows from the mocked wire",
    );
    assert.deepEqual(
      samples.map((sample) => sample.spans[1]),
      expected.map((label) => "· 用时 " + label),
    );
    assert.ok(calls.includes("connect") && replayCalls.some((entry) => entry.threadId === key));
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    await page.screenshot({
      path: path.join(out, "metre-lifecycle-duration-" + phase + "-1440-day.png"),
    });
    console.log(
      JSON.stringify({
        app: appPin,
        helper,
        helperBlob,
        phase,
        durations,
        samples,
        replayCalls,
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
