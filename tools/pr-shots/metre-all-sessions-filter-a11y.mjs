#!/usr/bin/env node
// Paired hosted Chromium only. Native All Sessions entry and filter buttons;
// localhost synthetic views, no production backend or assistive-device claim.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = "apps/metre-web";
const PRODUCT = APP + "/src/components/panes/metre-all-sessions-board.ts";
const SCRIPT = "tools/pr-shots/metre-all-sessions-filter-a11y.mjs";
const BASE = "1b4bc6e52b58387423bcf1130f37cde05265eefa";
const CANDIDATE = "60c70aee56fcd47545f961aac4419b53dd7a1da2";
const HEADS = new Map([
  [BASE, { exposes: false, blob: "010caf15de3594601a7bd0a28e7271aba51cc530", tree: "21931b124fefc1a6408cdc790198a1fb5dd8c129" }],
  [CANDIDATE, { exposes: true, blob: "e02fabf77ef61ac930059dc3167d12649984bb1a", tree: "f6eb114370cab93fab511694ff1f346ee28edd82" }],
]);
const HERE = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(HERE), "../..");
const ROOT = path.join(REPO, "dist", "metre-web");
const SESSION = "agent:main:all-sessions-qa-idle";
const HISTORY = "全部会话筛选的只读验收夹具。";
const FIXTURE = [
  { key: SESSION, label: "空闲对照", timeOffset: 0 },
  { key: "agent:main:all-sessions-qa-run", label: "在跑样本", hasActiveRun: true, timeOffset: 1 },
  { key: "agent:main:all-sessions-qa-wait", label: "等待样本", timeOffset: 2 },
  { key: "agent:main:all-sessions-qa-unread", label: "未读样本", timeOffset: 3 },
  { key: "agent:main:all-sessions-qa-error", label: "出错样本", timeOffset: 4 },
];
const STEPS = [
  { filter: "all", title: "全部", rows: FIXTURE.map(({ label }) => label) },
  { filter: "running", title: "在跑", rows: ["在跑样本"] },
  { filter: "waiting", title: "等你", rows: ["等待样本"] },
  { filter: "unread", title: "未读", rows: ["未读样本"] },
  { filter: "error", title: "出错", rows: ["出错样本"] },
];
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".woff": "font/woff",
};

function pin(head, requested, blob, tree, clean) {
  assert.equal(head, requested, "wrong dispatch checkout");
  const reviewed = HEADS.get(head);
  assert(reviewed && reviewed.blob === blob && reviewed.tree === tree && clean, "wrong or dirty pinned input");
  return reviewed;
}

function verify(state, selected, exposes) {
  const expected = STEPS[selected];
  const expectedPressed = STEPS.map((_, i) => exposes ? String(i === selected) : null);
  assert.deepEqual(state.labels, STEPS.map(({ title }) => title));
  assert.deepEqual(state.labels, state.accessibleLabels, "accessible names changed");
  assert.deepEqual(state.active, STEPS.map((_, i) => i === selected));
  assert.deepEqual(state.domPressed, expectedPressed);
  assert.deepEqual(state.axPressed, expectedPressed);
  assert.deepEqual(state.rows, expected.rows, "visible session filter contents differ");
}

function readReply(method, params, now) {
  const threadId = params?.threadId ?? SESSION;
  switch (method) {
    case "sessions.list":
      return { sessions: params?.archived === true ? [] : FIXTURE.map(
        ({ timeOffset, ...row }) => ({ ...row, updatedAt: now - timeOffset * 1000 }),
      ) };
    case "chat.history":
      return { sessionKey: SESSION, messages: [{ id: "all-sessions-history", role: "assistant",
        content: [{ type: "text", text: HISTORY }], timestamp: now }] };
    case "thread.events.replay":
      return { threadId, mode: "snapshot", events: [], lastSequence: 0, synchronized: true };
    case "thread.pending.list":
      return { threadId, pending: [], descendants: [] };
    case "thread.background.list":
      return { threadId, jobs: [] };
    case "exec.approvals.get":
      return { hash: "all-sessions-fixture", file: { version: 1, agents: {} } };
    case "agents.bridge.getSession":
      return { session: null };
    case "pinkie.guard.metreStatus":
    case "pinkie.guard.status":
      return { locked: false };
  }
}
// Boot 842 asks once for telemetry on the exact five-key synthetic catalog.
function isFixtureRecapRead(params) {
  if (!params || !Array.isArray(params.sessions) ||
      Object.keys(params).sort().join(",") !== "month,sessions" ||
      typeof params.month !== "string" || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(params.month)) {
    return false;
  }
  return JSON.stringify(params.sessions) === JSON.stringify(FIXTURE.map(({ key }) => key).sort());
}
const writeMethod = /(?:^|\.)(?:send|abort|steer|resolve|cancel|set|patch|apply|update|put|delete|install|start|stop|purge|add|remove|mutate|create|copy|attach|bind|select)(?:\.|$)/;

function selfTest() {
  const base = HEADS.get(BASE);
  assert.equal(pin(BASE, BASE, base.blob, base.tree, true).exposes, false);
  assert.throws(() => pin(BASE, CANDIDATE, base.blob, base.tree, true));
  assert.throws(() => pin(BASE, BASE, base.blob, "bad", true));
  assert.throws(() => pin(BASE, BASE, base.blob, base.tree, false));
  assert.equal(readReply("sessions.list", {}, 1).sessions.length, 5);
  assert.deepEqual(readReply("sessions.list", { archived: true }, 1), { sessions: [] });
  assert.equal(readReply("sessions.patch", {}, 1), undefined);
  assert(writeMethod.test("sessions.patch"));
  const sortedKeys = FIXTURE.map(({ key }) => key).sort();
  assert(isFixtureRecapRead({ sessions: sortedKeys, month: "2026-12" }));
  assert(!isFixtureRecapRead({ key: SESSION }));
  assert(!isFixtureRecapRead({ sessions: [SESSION], month: "2026-12" }));
  assert(!isFixtureRecapRead({ sessions: sortedKeys, month: "2026-14" }));
  assert(!isFixtureRecapRead({ sessions: [...sortedKeys, "unknown"], month: "2026-12" }));
  assert(!isFixtureRecapRead({ sessions: sortedKeys, month: "2026-12", key: SESSION }));
  assert.equal(readReply("sessions.usage", { sessions: sortedKeys, month: "2026-12" }, 0), undefined);
  for (let i = 0; i < STEPS.length; i++) {
    const labels = STEPS.map(({ title }) => title);
    const active = STEPS.map((_, k) => i === k);
    const nullStates = labels.map(() => null);
    const states = active.map(String);
    const old = { labels, accessibleLabels: labels, active, domPressed: nullStates,
      axPressed: nullStates, rows: STEPS[i].rows };
    const candidate = { ...old, domPressed: states, axPressed: states };
    verify(old, i, false);
    verify(candidate, i, true);
    assert.throws(() => verify(old, i, true));
    assert.throws(() => verify({ ...candidate, axPressed: nullStates }, i, true));
  }
  console.log("all-sessions filter helper: immutable pin, source fixture, and strict AX self-checks passed");
}

// Same root socket route as the verified bare #807 witness, not /ws.
function restrictWebSockets() {
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;
  const Native = window.WebSocket;
  window.WebSocket = class CheckedLoopbackSocket extends Native {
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
  const accessibleLabels = [], axPressed = [], axRoles = [];
  for (let i = 0; i < STEPS.length; i++) {
    const expression = "document.querySelector('metre-app').shadowRoot"
      + ".querySelector('metre-all-sessions-board').shadowRoot.querySelectorAll('button.filter-pill')[" + i + "]";
    const remote = await cdp.send("Runtime.evaluate", { expression });
    const objectId = remote.result.objectId;
    assert(objectId, "filter button not addressable in Chromium");
    try {
      const result = await cdp.send("Accessibility.getPartialAXTree", { objectId, fetchRelatives: false });
      const buttons = result.nodes.filter((node) => !node.ignored &&
        ["button", "togglebutton"].includes(String(node.role?.value).toLowerCase()));
      assert.equal(buttons.length, 1, "missing exact button from Chromium accessibility tree");
      const button = buttons[0];
      accessibleLabels.push(button.name?.value);
      axRoles.push(button.role.value);
      const p = button.properties?.find((field) => field.name === "pressed");
      const value = p === undefined ? null : String(p.value.value);
      assert(value === null || value === "true" || value === "false");
      axPressed.push(value);
    } finally {
      await cdp.send("Runtime.releaseObject", { objectId });
    }
  }
  return { accessibleLabels, axPressed, axRoles };
}

async function testPage(browser, origin, seen, exposes, out) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1, locale: "zh-CN", colorScheme: "light", reducedMotion: "reduce",
    serviceWorkers: "block" });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(restrictWebSockets);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", () => { pageErrors.push("uncaught page error"); });
  let cdp;
  try {
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION));
    await page.getByText(HISTORY, { exact: true }).waitFor({ timeout: 15000 });
    const app = page.locator("metre-app");
    const entry = app.locator("button.sidebar-footer-all-sessions");
    assert.equal(await entry.count(), 1, "missing native All Sessions entry");
    assert.equal((await entry.textContent()).trim(), "全部会话");
    assert.equal(await entry.getAttribute("aria-pressed"), "false");
    await entry.click();
    assert.equal(await entry.getAttribute("aria-pressed"), "true");
    const panel = app.locator("metre-all-sessions-board");
    await panel.getByRole("heading", { name: "全部会话", exact: true }).waitFor();
    assert.equal(await panel.count(), 1);
    const filters = panel.locator(".filters");
    const pills = filters.locator("button.filter-pill");
    const rows = panel.locator(".row-title");
    cdp = await context.newCDPSession(page);
    const observe = async (selected) => {
      const expected = STEPS[selected];
      const button = filters.getByRole("button", { name: expected.title, exact: true });
      await button.and(filters.locator("button.filter-pill.active")).waitFor();
      for (const title of expected.rows) {
        await panel.getByRole("button", { name: title, exact: true }).waitFor();
      }
      const state = await pills.evaluateAll((buttons) => ({
        labels: buttons.map((button) => button.textContent.trim()),
        active: buttons.map((button) => button.classList.contains("active")),
        domPressed: buttons.map((button) => button.getAttribute("aria-pressed")),
      }));
      state.rows = await rows.evaluateAll((items) => items.map((item) => item.textContent.trim()));
      Object.assign(state, await readAx(cdp));
      verify(state, selected, exposes);
      const box = await panel.boundingBox();
      assert(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= 1440);
      console.log(JSON.stringify({ filter: expected.filter, visibleCount: state.rows.length, ...state,
        pane: { x: box.x, y: box.y, width: box.width, height: box.height } }));
      return button;
    };
    await observe(0);
    await panel.screenshot({ path: path.join(out, "all-sessions-filter-all.png") });
    for (let i = 1; i < STEPS.length; i++) {
      const target = filters.getByRole("button", { name: STEPS[i].title, exact: true });
      if (i === 2) await target.press("Space"); // Actual native keyboard activation.
      else await target.click();
      await observe(i);
      if (i === 2) {
        const focused = await target.evaluate((element) => element.getRootNode().activeElement === element);
        assert(focused, "native Space did not leave keyboard focus on the expected filter");
        console.log(JSON.stringify({ waitingNativeFocus: focused }));
      }
      await panel.screenshot({ path: path.join(out, "all-sessions-filter-" + STEPS[i].filter + ".png") });
    }
    await filters.getByRole("button", { name: "全部", exact: true }).click();
    await observe(0);
    assert.equal(seen.connects, 1);
    assert(seen.activeLists > 0, "did not read synthetic session catalog");
    assert.deepEqual(seen.writes, []);
    assert.deepEqual(seen.outOfScope, []);
    assert.equal(seen.bootRecapDenied, 1, "expected exactly one denied stock recap metadata request");
    assert.equal(pageErrors.length, 0);
    console.log(JSON.stringify({ reopenedAll: true, naturalSpaceActivation: true, syntheticGatewayWrites: 0,
      fixtureRecapReadsDenied: seen.bootRecapDenied, perSessionUsageAndSessionActions: 0 }));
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
  const head = git("rev-parse", "HEAD");
  const helper = process.env.GITHUB_SHA;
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
    if (req.method !== "GET" || !pathname.startsWith("/metre/")) {
      res.writeHead(404).end(); return;
    }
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
  const seen = { connects: 0, activeLists: 0, writes: [], outOfScope: [], bootRecapDenied: 0 };
  const now = Date.now();
  wss.on("connection", (socket) => {
    const send = (frame) => socket.send(JSON.stringify(frame));
    send({ type: "event", event: "connect.challenge", payload: { nonce: "qa-all-sessions-a11y" } });
    socket.on("message", (data) => {
      const req = JSON.parse(String(data));
      if (req.type !== "req") return;
      if (writeMethod.test(req.method)) seen.writes.push(req.method);
      if (req.method === "sessions.usage") {
        if (isFixtureRecapRead(req.params)) seen.bootRecapDenied++;
        else seen.outOfScope.push(req.method);
      } else if (req.method === "sessions.get" ||
          req.method === "pinkie.fs.read" || req.method === "pinkie.engines.diff") {
        seen.outOfScope.push(req.method);
      }
      if (req.method === "connect") seen.connects++;
      if (req.method === "sessions.list" && req.params?.archived !== true) seen.activeLists++;
      const payload = req.method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } }
        : readReply(req.method, req.params, now);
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
    console.log("all-sessions filter Chromium " + browser.version());
    await testPage(browser, "http://127.0.0.1:" + server.address().port, seen, which.exposes, out);
  } finally {
    await browser?.close();
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  }
}
if (process.argv.length === 3 && process.argv[2] === "--self-test") selfTest();
else await run();
