#!/usr/bin/env node
// Hosted A/B of the actual /metre tool card, using only fictional loopback RPC data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const script = "tools/pr-shots/metre-acp-terminal-tool.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "f4cd4992a85353078ee748c1dda6f5bfd5f85889";
const candidate = "355134ded363dad25f6490f74384afce4c701857";
const product = {
  "apps/metre-web/src/components/tool-cards/metre-tool-card.test.ts": "93f8b36b4b640b15025ec304047ee1b5d4c7d20b",
  "apps/metre-web/src/components/tool-cards/tool-card-state.ts": "5b8752ce3f5f03b5f84d837eb1ba6d77e8c98382",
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

const key = "agent:main:acp-terminal-tool-fixture";
const now = Date.now();
// Antigravity emits turn_item.updated with an item; the bridge preserves it on tool_call.
const nested = (status, toolCallId = "job-one", sessionUpdate = "tool_call_update") => ({
  provider: "antigravity", turnId: "turn-one",
  item: {
    sessionUpdate, toolCallId, status, kind: "execute",
    title: "NESTED_FIXTURE_TITLE",
    rawInput: { command: "NESTED_FIXTURE_COMMAND" },
    rawOutput: "NESTED_FIXTURE_OUTPUT",
  },
});
const running = "运行中";
const cases = [
  { name: "pending", payload: nested("pending", "job-one", "tool_call"), status: running },
  { name: "complete", payload: nested("completed"), status: phase === "candidate" ? "已完成" : running },
  { name: "failed", payload: nested("failed", "job-two"), status: phase === "candidate" ? "失败" : running },
  { name: "outer-running", payload: { ...nested("completed"), status: "running" }, status: running },
  { name: "outer-unknown", payload: { ...nested("failed"), state: "future-state" }, status: running },
  { name: "other-provider", payload: { ...nested("completed"), provider: "codex" }, status: running },
  { name: "unrelated-shape", payload: nested("completed", "job-three", "not_a_tool_call"), status: running },
  { name: "flat-control", payload: { toolName: "read", status: "completed", stdout: "VISIBLE_FIXTURE_CONTROL" }, status: "已完成" },
];
const events = cases.map((spec, idx) => ({
  threadId: key, sequence: idx + 1, kind: "tool_call", payload: spec.payload, timestamp: now + idx,
}));
let handshakes = 0;
const replies = new Map([
  ["connect", { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }],
  [
    "sessions.list",
    { sessions: [{ key, label: "ACP 工具状态核对", updatedAt: now, model: "gpt-5.5" }] },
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
    { exists: true, hash: "acp-terminal-fixture", file: { version: 1, agents: {} } },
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
    payload: { nonce: "acp-terminal-fixture" },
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
      const through = events.length;
      replayCalls.push({ threadId: key, afterSequence: params.afterSequence ?? null, through });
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

async function inspectCard(locator, spec, idx) {
  const row = await locator.evaluate((card) => {
    const owner = card.getRootNode().host;
    const header = card.shadowRoot.querySelector("button.header");
    return {
      tag: owner.localName, cardId: card.id, rowId: owner.item.id,
      kind: owner.item.kind, thread: owner.item.threadId, wire: owner.item.envelope.payload,
      status: header.querySelector(".status").textContent.trim(),
      title: header.querySelector(".title").textContent.trim(),
      folded: header.getAttribute("aria-expanded"), hasBody: !!card.shadowRoot.querySelector(".body"),
    };
  });
  assert.equal(row.tag, "metre-turn-item");
  assert.equal(row.cardId, "ev-" + (idx + 1));
  assert.equal(row.rowId, row.cardId);
  assert.equal(row.thread, key);
  assert.equal(row.kind, "tool_call");
  assert.deepEqual(row.wire, spec.payload);
  assert.equal(row.status, spec.status, spec.name);
  assert.equal(row.title, spec.name === "flat-control" ? "read" : "工具调用");
  assert.equal(row.folded, "false");
  assert.equal(row.hasBody, false);

  const header = locator.locator("button.header");
  // A real pointer click through the product, not an assignment to component properties.
  await header.click();
  const body = locator.locator('.body[role="region"]');
  await body.waitFor({ state: "visible" });
  assert.equal(await header.getAttribute("aria-expanded"), "true");
  assert.equal(await body.getAttribute("id"), await header.getAttribute("aria-controls"));
  const text = await body.innerText();
  assert.ok(!text.includes("NESTED_FIXTURE_"));
  if (spec.name === "flat-control") {
    assert.equal((await body.locator("pre").innerText()).trim(), "VISIBLE_FIXTURE_CONTROL");
    assert.equal(await body.locator("button.copy").count(), 1);
  } else {
    assert.equal(await body.locator("pre, button.copy").count(), 0);
    assert.equal(text.trim(), "无输出");
  }
  if (["complete", "failed", "other-provider", "flat-control"].includes(spec.name)) {
    await locator.screenshot({ path: path.join(out, phase + "-" + spec.name + "-card.png") });
  }
  await header.click();
  await body.waitFor({ state: "detached" });
  return { sequence: idx + 1, name: spec.name, status: row.status, title: row.title, bodyText: text.trim() };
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
    const cards = timeline.locator("metre-turn-item").locator("metre-tool-card");
    await cards.nth(cases.length - 1).waitFor({ timeout: 35_000 });
    assert.equal(await cards.count(), cases.length);
    assert.equal(await page.locator("metre-app").count(), 1);
    assert.equal(await page.locator("metre-app").evaluate((el) => el.model.selectedKey), key);
    assert.equal(new URL(page.url()).searchParams.get("session"), key);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: path.join(out, phase + "-mounted-timeline-1440.png") });
    const observed = [];
    for (const [idx, spec] of cases.entries()) {
      observed.push(await inspectCard(cards.nth(idx), spec, idx));
    }
    assert.ok(replayCalls.some((call) => call.threadId === key && call.through === cases.length));
    assert.ok(handshakes >= 1);
    assert.ok(calls.includes("sessions.list") && calls.includes("chat.history"));
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    const receipt = { app: appPin, helper, helperBlob, phase, observed, replayCalls, handshakes, writes, errors };
    fs.writeFileSync(path.join(out, phase + "-acp-tool-receipt.json"), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify(receipt));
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
