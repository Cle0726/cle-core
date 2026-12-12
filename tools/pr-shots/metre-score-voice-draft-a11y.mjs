#!/usr/bin/env node
// Two true mounted score draft textboxes, read-only localhost fixture,
// real Chromium AX and an unsent local draft. No usage or action clicks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
const APP = "apps/metre-web";
const PRODUCT = APP + "/src/components/ensemble/metre-board-controls.ts";
const SCRIPT = "tools/pr-shots/metre-score-voice-draft-a11y.mjs";
const BASE = "f4cd4992a85353078ee748c1dda6f5bfd5f85889";
const CANDIDATE = "af88c11587d100d71d0065d4218d79953f46cf86";
const HEADS = new Map([
  [BASE, { names: false, blob: "26776653a1d231b8b83ca78922d33bb20d25442a", tree: "7446e46f885ba83f403cf5a1b941fa2f4db2c814" }],
  [CANDIDATE, { names: true, blob: "780a627e0ca01c0ab4157a78f8c4677f964cf1a8", tree: "4f2c717a34abafd9ad805dc76467a9fdb73a1924" }],
]);
const HERE = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(HERE), "../..");
const ROOT = path.join(REPO, "dist", "metre-web");
const DRAFT = "synthetic unsent draft";
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".woff": "font/woff",
};

// Exact read-only live Score fixtures already witnessed in #804:
// f3da57f0193868850e00e20c7562e11566fcfe56, distilled originally from 471-board-wire.
const SESSION_KEY = "agent:main:demo-1";
const SESSION_LABEL = "接口调整";
const NOW = Date.now();
const MEMORY_TEXT = "保留旧字段，兼容已有项目。";
const usage = { inputTokens: 1200, outputTokens: 800, totalTokens: 2000, points: 3 };
const voice = (threadId, title, extra = {}) => ({
  threadId,
  parentThreadId: SESSION_KEY,
  title,
  model: "gpt-5.5",
  external: false,
  provider: null,
  mark: "run",
  status: null,
  doing: true,
  startedAt: 1_700_000_000_000,
  endedAt: null,
  requestAt: null,
  usage,
  ...extra,
});
const snapshot = {
  generatedAt: 1_700_000_060_000,
  voices: [
    voice("agent:main:subagent:api-review", "整理接口"),
    voice("agent:main:subagent:contract-tests", "补单测", { doing: false }),
  ],
  plan: [
    { id: "s1", text: "核对接口契约", state: "done" },
    { id: "s2", text: "同步接口快照", state: "active" },
    { id: "s3", text: "复核边界状态", state: "pending" },
  ],
  pending: [
    {
      id: "p1",
      threadId: "agent:main:subagent:contract-tests",
      source: "user_question",
      summary: "是否沿用旧字段名？",
      createdAt: 1_700_000_030_000,
    },
  ],
  changes: [
    {
      threadId: "agent:main:subagent:api-review",
      path: "src/contracts.ts",
      added: 78,
      removed: 0,
      at: 1_700_000_040_000,
    },
  ],
  measures: [
    {
      id: "m1",
      sequence: 1,
      threadId: "agent:main:subagent:api-review",
      kind: "tool",
      label: "读取接口定义",
      at: 1_700_000_020_000,
    },
  ],
  errors: [],
  usage,
  rawCount: 4,
  lastSequence: 1,
};

const sessions = [{ key: SESSION_KEY, label: SESSION_LABEL, updatedAt: NOW, model: "gpt-5.5" }];

function reply(method, params) {
  const threadId = params?.threadId ?? SESSION_KEY;
  switch (method) {
    case "sessions.list":
      return { sessions };
    case "chat.history":
      return {
        sessionKey: SESSION_KEY,
        messages: [
          {
            id: "api-u1",
            role: "user",
            content: [{ type: "text", text: "核对这一轮接口调整。" }],
            timestamp: NOW - 60000,
          },
          {
            id: "api-a1",
            role: "assistant",
            content: [{ type: "text", text: "正在核对旧项目的兼容行为。" }],
            timestamp: NOW,
          },
        ],
      };
    case "metre.board.snapshot":
      return snapshot;
    case "metre.board.pendingCount":
      return { count: snapshot.pending.length };
    case "metre.board.externalVoices":
      return { voices: [] };
    case "thread.events.replay":
      return { threadId, mode: "snapshot", events: [], lastSequence: 0, synchronized: true };
    case "thread.pending.list":
      return { threadId, pending: [] };
    case "thread.background.list":
      return { threadId, jobs: [] };
    case "exec.approvals.get":
      return {
        exists: true,
        hash: "approvals-1",
        file: { version: 1, defaults: { security: "allowlist", ask: "on-miss" }, agents: {} },
      };
    case "pinkie.guard.metreStatus":
    case "pinkie.guard.status":
      return { locked: false };
    case "pinkie.metre.memory":
      return {
        ok: true,
        items: [
          {
            id: "memory-1",
            category: "project",
            categoryName: "项目约定",
            pinned: false,
            text: MEMORY_TEXT,
            updatedAt: NOW,
          },
        ],
      };
    default:
      return method === "agents.bridge.getSession" ? { session: null } : undefined;
  }
}


const TITLES = ["整理接口", "补单测"];
const NAMES = ["给 整理接口 发消息", "给 补单测 发消息"];
const dangerousRpc = /(?:^|\.)(?:send|abort|steer|resolve|cancel|set|patch|apply|update|put|delete|install|start|stop|purge|add|remove|mutate|create|copy|attach|bind|select)(?:\.|$)/;
function isKnownRecap(params) {
  return Boolean(params && Array.isArray(params.sessions) &&
    Object.keys(params).sort().join(",") === "month,sessions" &&
    params.sessions.length === 1 && params.sessions[0] === SESSION_KEY &&
    typeof params.month === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(params.month));
}

function pin(head, requested, blob, tree, clean) {
  assert.equal(head, requested, "wrong requested checkout");
  const reviewed = HEADS.get(head);
  assert(reviewed && reviewed.blob === blob && reviewed.tree === tree && clean, "unreviewed or dirty product");
  return reviewed;
}

function verify(state, names) {
  assert.deepEqual(state.titles, TITLES);
  assert.deepEqual(state.domNames, names ? NAMES : ["", ""]);
  assert.deepEqual(state.axNames, names ? NAMES : ["", ""]);
  assert.deepEqual(state.types, ["text", "text"]);
  assert.deepEqual(state.disabled, [false, false]);
  assert(state.axNames.every((name) => snapshot.voices.every((voice) => !name.includes(voice.threadId))));
}

function selfTest() {
  const prior = HEADS.get(BASE);
  assert.equal(pin(BASE, BASE, prior.blob, prior.tree, true).names, false);
  assert.throws(() => pin(BASE, CANDIDATE, prior.blob, prior.tree, true));
  assert.throws(() => pin(BASE, BASE, prior.blob, "other", true));
  assert.throws(() => pin(BASE, BASE, prior.blob, prior.tree, false));
  assert.deepEqual(reply("metre.board.snapshot", {}).voices.map((voice) => voice.title), TITLES);
  const known = { sessions: [SESSION_KEY], month: "2026-12" };
  assert(isKnownRecap(known));
  assert.equal(reply("sessions.usage", known), undefined);
  assert(!isKnownRecap({ ...known, sessions: [snapshot.voices[0].threadId] }));
  assert(!isKnownRecap({ key: SESSION_KEY }));
  assert(!isKnownRecap({ ...known, key: SESSION_KEY }));
  assert(dangerousRpc.test("chat.send") && dangerousRpc.test("chat.abort"));
  const old = { titles: TITLES, domNames: ["", ""], axNames: ["", ""], types: ["text", "text"], disabled: [false, false] };
  const candidate = { ...old, domNames: NAMES, axNames: NAMES };
  verify(old, false);
  verify(candidate, true);
  assert.throws(() => verify(old, true));
  assert.throws(() => verify({ ...candidate, axNames: [snapshot.voices[0].threadId, NAMES[1]] }, true));
  assert.throws(() => verify({ ...candidate, disabled: [true,true] }, true));
  console.log("Score voice draft helper: pinned inputs, synthetic fixtures, and strict no-ID AX checks passed");
}

function restrictWebSockets() {
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;
  const Native = window.WebSocket;
  window.WebSocket = class GuardedSocket extends Native {
    constructor(input, protocols) {
      const u = new URL(input, location.href);
      if (u.protocol !== "ws:" || u.hostname !== location.hostname || u.port !== location.port ||
          u.pathname !== "/" || u.search || u.hash || u.username || u.password) {
        throw new Error("non-fixture gateway connection rejected");
      }
      if (protocols === undefined) super(input);
      else super(input, protocols);
    }
  };
}

async function readAx(cdp) {
  const result = [];
  for (let i = 0; i < 2; i++) {
    const expression = "document.querySelector('metre-app').shadowRoot"
      + ".querySelector('metre-board-controls').shadowRoot.querySelectorAll('input.voice-input')[" + i + "]";
    const remote = await cdp.send("Runtime.evaluate", { expression });
    const objectId = remote.result.objectId;
    assert(objectId, "score voice textbox not addressable through actual app");
    try {
      const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId, fetchRelatives: false });
      const inputs = nodes.filter((node) => !node.ignored && String(node.role?.value).toLowerCase() === "textbox");
      assert.equal(inputs.length, 1, "native textbox missing from Chromium accessibility tree");
      result.push(inputs[0].name?.value ?? "");
    } finally {
      await cdp.send("Runtime.releaseObject", { objectId });
    }
  }
  return result;
}

async function testPage(browser, origin, seen, names, out) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1, colorScheme: "light", locale: "zh-CN", reducedMotion: "reduce", serviceWorkers: "block" });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(restrictWebSockets);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", () => errors.push("uncaught page error"));
  let cdp;
  try {
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION_KEY));
    await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor({ timeout: 15000 });
    const app = page.locator("metre-app");
    await app.locator("metre-topbar").getByRole("button", { name: "总谱", exact: true }).click();
    const pane = app.locator("metre-live-layout .stack-workbench");
    await pane.waitFor({ state: "visible" });
    // The board is assigned to the layout slot; find its light element in the app tree.
    const controls = app.locator("metre-board-controls");
    await controls.waitFor({ state: "visible" });
    assert.equal(await controls.count(), 1);
    for (const title of TITLES) await controls.getByText(title, { exact: true }).waitFor();
    const rows = controls.locator(".voice-row");
    const inputs = controls.locator("input.voice-input");
    assert.equal(await inputs.count(), 2);
    await inputs.first().waitFor({ state: "visible" });
    await inputs.last().waitFor({ state: "visible" });
    cdp = await context.newCDPSession(page);
    const collect = async () => {
      const state = await inputs.evaluateAll((elements) => ({
        domNames: elements.map((element) => element.getAttribute("aria-label") ?? ""),
        types: elements.map((element) => element.type),
        disabled: elements.map((element) => element.disabled),
        drafts: elements.map((element) => element.value),
        focused: elements.map((element) => element.getRootNode().activeElement === element),
      }));
      state.titles = await rows.locator(".voice-title").evaluateAll((nodes) =>
        nodes.map((node) => node.textContent.trim()));
      state.axNames = await readAx(cdp);
      verify(state, names);
      const box = await controls.boundingBox();
      const bounds = await pane.boundingBox();
      assert(box && bounds && box.width > 0 && box.height > 0 && box.x + box.width <= 1440 && box.x >= 0);
      assert(box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width + 1);
      return { ...state, pane: { x: box.x, y: box.y, width: box.width, height: box.height } };
    };
    const initial = await collect();
    assert.deepEqual(initial.drafts, ["",""]);
    await controls.screenshot({ path: path.join(out, "score-voice-drafts-initial.png") });

    // No Enter, no submit/stop/open/usage controls. Actual Chromium keys affect only this local draft.
    await inputs.first().click();
    await page.keyboard.type(DRAFT);
    const typed = await collect();
    assert.deepEqual(typed.drafts, [DRAFT, ""]);
    assert.deepEqual(typed.focused, [true, false]);
    await controls.screenshot({ path: path.join(out, "score-voice-drafts-unsent.png") });
    await inputs.last().click();
    const switched = await collect();
    assert.deepEqual(switched.drafts, [DRAFT, ""]);
    assert.deepEqual(switched.focused, [false, true]);
    assert.equal(seen.connects, 1);
    assert(seen.boardReads > 0, "board was not populated via actual fixture reads");
    assert.equal(seen.bootRecapDenied, 1);
    assert.deepEqual(seen.writeMethods, []);
    assert.deepEqual(seen.outOfScope, []);
    assert.equal(errors.length, 0);
    console.log(JSON.stringify({ initial, typed, switched, writes: 0, knownRecapReadDenied: 1,
      perSessionUsageOrFileReads: 0, liveGateway: false }));
  } finally {
    await cdp?.detach();
    await context.close();
  }
}

async function run() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted only; use --self-test offline");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  assert(process.argv.length === 4 && process.argv[2] === "--out" && process.argv[3]);
  const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" }).trim();
  const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const head = git("rev-parse", "HEAD"), helper = process.env.GITHUB_SHA;
  assert.match(helper ?? "", /^[0-9a-f]{40}$/);
  const helperBlob = git("rev-parse", "--verify", helper + ":" + SCRIPT);
  assert.equal(git("hash-object", "--no-filters", SCRIPT), helperBlob);
  const appTree = git("rev-parse", head + ":" + APP);
  const which = pin(head, dispatch.inputs?.sha, git("hash-object", "--no-filters", PRODUCT), appTree,
    git("status", "--porcelain=v1", "--untracked-files=all", "--", APP, "pnpm-lock.yaml") === "");
  console.log(JSON.stringify({ head, helper, helperBlob, appTree, mode: "bare",
    helperSha256: createHash("sha256").update(fs.readFileSync(HERE)).digest("hex") }));
  execFileSync(process.execPath, [path.join(REPO, "node_modules", "vite", "bin", "vite.js"), "build"],
    { cwd: path.join(REPO, APP), stdio: "inherit" });
  assert(fs.existsSync(path.join(ROOT, "index.html")));
  const out = path.resolve(process.argv[3]);
  fs.mkdirSync(out, { recursive: true });

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://fixture").pathname;
    if (req.method !== "GET" || !pathname.startsWith("/metre/")) { res.writeHead(404).end(); return; }
    if (pathname === "/metre/control-ui-config.json") {
      res.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ metreWebEnabled: true, basePath: "/metre" }));
      return;
    }
    const file = path.resolve(ROOT, decodeURIComponent(pathname.slice("/metre/".length)) || "index.html");
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end(); return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" })
      .end(fs.readFileSync(file));
  });
  const { WebSocketServer } = await import("ws");
  const wss = new WebSocketServer({ server, path: "/" });
  const seen = { connects: 0, boardReads: 0, bootRecapDenied: 0, writeMethods: [], outOfScope: [] };
  wss.on("connection", (socket) => {
    const send = (frame) => socket.send(JSON.stringify(frame));
    send({ type: "event", event: "connect.challenge", payload: { nonce: "qa-score-voice-drafts" } });
    socket.on("message", (data) => {
      const req = JSON.parse(String(data));
      if (req.type !== "req") return;
      if (req.method === "connect") seen.connects++;
      if (req.method === "metre.board.snapshot") seen.boardReads++;
      if (dangerousRpc.test(req.method)) seen.writeMethods.push(req.method);
      if (req.method === "sessions.usage") {
        if (isKnownRecap(req.params)) seen.bootRecapDenied++;
        else seen.outOfScope.push(req.method);
      } else if (req.method === "pinkie.fs.read" || req.method === "pinkie.engines.diff") {
        seen.outOfScope.push(req.method);
      }
      const payload = req.method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } }
        : reply(req.method, req.params);
      send(payload === undefined
        ? { type: "res", id: req.id, ok: false, error: { code: "unavailable", message: "read-only fixture" } }
        : { type: "res", id: req.id, ok: true, payload });
    });
  });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    console.log("score voice draft Chromium " + browser.version());
    await testPage(browser, "http://127.0.0.1:" + server.address().port, seen, which.names, out);
  } finally {
    await browser?.close();
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  }
}
if (process.argv.length === 3 && process.argv[2] === "--self-test") selfTest();
else await run();
