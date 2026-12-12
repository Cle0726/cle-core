#!/usr/bin/env node
// Paired hosted Chromium only: real /metre/ Diff panel via a read-only
// loopback gateway and inert git diff fixtures (not native desktop or production data).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = "apps/metre-web";
const FILE = APP + "/src/components/diff/diff-tree-store.ts";
const SCRIPT = "tools/pr-shots/metre-diff-path-transition.mjs";
const BASE = "707acbcada4953c63ec720d1b327331dcf483c1f";
const CANDIDATE = "8935f81dfc1b26f4fa3ee6d303fbd23e77799165";
const HEADS = new Map([
  [BASE, { keepsChild: false, blob: "43192130e03acc399f5c08f8028bbf2d35c439db", tree: "7b4c3065a25fea0ee84afc118da7db9580b87d76" }],
  [CANDIDATE, { keepsChild: true, blob: "3830606a194593107bc574c60c515c85f3b4cea7", tree: "0720bd0173d13db2990f1119e2377fa955725e8e" }],
]);
const HERE = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(HERE), "../..");
const ROOT = path.join(REPO, "dist", "metre-web");
const SESSION = "agent:main:qa-diff-path-transition";
const HISTORY = "Diff route fixture: no repository reads or writes.";
const CONTROL = "z-control/normal.txt";
const PARENT = "src/doc";
const CHILD = "src/doc/draft.md";
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff": "font/woff", ".woff2": "font/woff2",
};

// Fields are the raw diffs from two synthetic commits, private fixture only.
const ADD_PARENT = "diff --git a/src/doc b/src/doc\nnew file mode 100644\nindex 0000000..1a07af1\n--- /dev/null\n+++ b/src/doc\n@@ -0,0 +1 @@\n+synthetic old file\n";
const DELETE_PARENT = "diff --git a/src/doc b/src/doc\ndeleted file mode 100644\nindex 1a07af1..0000000\n--- a/src/doc\n+++ /dev/null\n@@ -1 +0,0 @@\n-synthetic old file\n";
const ADD_CHILD = "diff --git a/src/doc/draft.md b/src/doc/draft.md\nnew file mode 100644\nindex 0000000..28bfd1f\n--- /dev/null\n+++ b/src/doc/draft.md\n@@ -0,0 +1 @@\n+synthetic new child\n";
const DELETE_CHILD = "diff --git a/src/doc/draft.md b/src/doc/draft.md\ndeleted file mode 100644\nindex 28bfd1f..0000000\n--- a/src/doc/draft.md\n+++ /dev/null\n@@ -1 +0,0 @@\n-synthetic new child\n";
const NORMAL = "diff --git a/z-control/normal.txt b/z-control/normal.txt\nindex 1111111..2222222 100644\n--- a/z-control/normal.txt\n+++ b/z-control/normal.txt\n@@ -1 +1 @@\n-neutral before\n+neutral after\n";

const CASES = [
  { name: "file-to-directory", diff: DELETE_PARENT + ADD_CHILD, parentBadge: "删除", childBadge: "新增", parentKind: "del", childKind: "add" },
  { name: "directory-to-file", diff: ADD_PARENT + DELETE_CHILD, parentBadge: "新增", childBadge: "删除", parentKind: "add", childKind: "del" },
];

function pin(head, requested, blob, clean) {
  assert.equal(head, requested, "wrong dispatch checkout");
  const reviewed = HEADS.get(head);
  assert(reviewed && reviewed.blob === blob && clean, "unreviewed scope, blob, or dirty product");
  return reviewed;
}

function frame(sequence, diff) {
  return { type: "event", event: "thread.event", payload: {
    sequence, threadId: SESSION, kind: "agent_patch", at: 1700000060000 + sequence, payload: { diff },
  } };
}

function verifyRows(titles, follows) {
  assert.deepEqual(titles, follows ? [CHILD, PARENT, CONTROL] : [PARENT, CONTROL]);
}

const possibleWrite = /(?:^|\.)(?:send|abort|steer|resolve|cancel|set|patch|apply|update|put|delete|install|start|stop|purge|add|remove|mutate|create|copy|attach|bind|select)(?:\.|$)/;
function reply(method, params, now) {
  const threadId = params?.threadId ?? SESSION;
  switch (method) {
    case "sessions.list":
      return { sessions: [{ key: SESSION, label: "Diff route fixture", updatedAt: now, hasActiveRun: false }] };
    case "chat.history":
      return { sessionKey: SESSION, messages: [{ id: "before-patches", role: "assistant",
        content: [{ type: "text", text: HISTORY }], timestamp: now }] };
    case "thread.events.replay":
      return { threadId, mode: "snapshot", events: [], lastSequence: 0, synchronized: true };
    case "thread.pending.list":
      return { threadId, pending: [], descendants: [] };
    case "thread.background.list":
      return { threadId, jobs: [] };
    case "exec.approvals.get":
      return { hash: "diff-fixture", file: { version: 1, agents: {} } };
    case "agents.bridge.getSession":
      return { session: null };
    case "pinkie.guard.metreStatus":
    case "pinkie.guard.status":
      return { locked: false };
  }
}

function selfTest() {
  assert.equal(pin(BASE, BASE, HEADS.get(BASE).blob, true).keepsChild, false);
  assert.equal(pin(CANDIDATE, CANDIDATE, HEADS.get(CANDIDATE).blob, true).keepsChild, true);
  assert.throws(() => pin(CANDIDATE, BASE, HEADS.get(CANDIDATE).blob, true));
  assert.throws(() => pin(CANDIDATE, CANDIDATE, HEADS.get(BASE).blob, true));
  assert.throws(() => pin(BASE, BASE, HEADS.get(BASE).blob, false));
  assert.throws(() => pin("unknown", "unknown", "", true));
  verifyRows([PARENT, CONTROL], false);
  verifyRows([CHILD, PARENT, CONTROL], true);
  assert.throws(() => verifyRows([PARENT, CONTROL], true));
  assert.throws(() => verifyRows([CHILD, CONTROL], true));
  assert.throws(() => verifyRows([CHILD, PARENT, CONTROL], false));
  for (const c of CASES) {
    assert.deepEqual(c.diff.match(/^diff --git .+$/gm),
      ["diff --git a/src/doc b/src/doc", "diff --git a/src/doc/draft.md b/src/doc/draft.md"]);
    assert.equal(frame(2,c.diff).payload.payload.diff, c.diff);
  }
  assert.equal(reply("chat.history", {}, 0).messages[0].content[0].text, HISTORY);
  assert.equal(reply("pinkie.fs.read", {}, 0), undefined);
  assert.equal(reply("pinkie.engines.diff", {}, 0), undefined);
  assert.equal(reply("sessions.patch", {}, 0), undefined);
  assert(possibleWrite.test("sessions.patch"));
  const opened = [];
  globalThis.location = new URL("http://127.0.0.1:43117/metre/");
  globalThis.window = { WebSocket: class WitnessCtor {
    constructor(input) { opened.push(input); }
  } };
  try {
    restrictWebSockets();
    new window.WebSocket("ws://127.0.0.1:43117/");
    for (const wrong of ["ws://127.0.0.1:43117/ws", "ws://127.0.0.1:43117/?s=1",
      "ws://127.0.0.1:43118/", "wss://127.0.0.1:43117/", "ws://example.invalid:43117/"]) {
      assert.throws(() => new window.WebSocket(wrong));
    }
    assert.deepEqual(opened, ["ws://127.0.0.1:43117/"]);
  } finally {
    delete globalThis.location;
    delete globalThis.window;
  }
  console.log("diff-transition helper: offline identity, fixture, root-only socket, and red/green assertions passed");
}

// Capture-only guard: routes stay on the synthetic host; never use a real gateway.
function restrictWebSockets() {
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;
  const Native = window.WebSocket;
  window.WebSocket = class CheckedLoopbackSocket extends Native {
    constructor(input, protocols) {
      const u = new URL(input, location.href);
      if (u.protocol !== "ws:" || u.hostname !== location.hostname ||
          u.port !== location.port || u.pathname !== "/" || u.search || u.hash || u.username || u.password) {
        throw new Error("non-fixture gateway connection rejected");
      }
      if (protocols === undefined) super(input);
      else super(input, protocols);
    }
  };
}

async function visibleSelection(panel, title, kind, line) {
  const view = panel.locator("metre-diff-view");
  await view.locator(".path-header").getByText(title, { exact: true }).waitFor();
  const code = view.locator("tr." + kind + " td.content").filter({ hasText: line });
  await code.waitFor();
  assert.equal(await code.textContent(), line);
}

async function trustedClick(row) {
  await row.evaluate((el) => {
    delete el.dataset.qaTrustedClick;
    el.addEventListener("click", (event) => {
      if (event.isTrusted && !event.defaultPrevented) el.dataset.qaTrustedClick = "yes";
    }, { once: true });
  });
  await row.click();
  assert.equal(await row.getAttribute("data-qa-trusted-click"), "yes");
}

async function scenario(browser, origin, serverState, test, keepsChild, out) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1, colorScheme: "light", locale: "zh-CN", reducedMotion: "reduce",
    serviceWorkers: "block" });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(restrictWebSockets);
  const before = serverState.connections.length;
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", () => { errors.push("page error"); });
  try {
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION));
    await page.getByText(HISTORY, { exact: true }).waitFor({ timeout: 15000 });
    const app = page.locator("metre-app");
    const panel = app.locator("metre-diff-panel");
    const open = app.locator("metre-topbar").getByRole("button", { name: "差异", exact: true });
    await trustedClick(open);
    await panel.getByRole("heading", { name: "差异", exact: true }).waitFor({ timeout: 10000 });
    assert.equal(await panel.count(), 1);
    await panel.locator(".summary").getByText("共 0 个文件", { exact: true }).waitFor();
    const peer = serverState.connections[before];
    assert.equal(serverState.connections.length, before + 1, "wanted one live fixture socket");
    assert(peer?.connected, "fixture pane did not connect");
    let timer;
    try {
      await Promise.race([peer.selectedReplay, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("selected thread never requested replay")), 8000);
      })]);
    } finally {
      clearTimeout(timer);
    }
    const tree = panel.locator("metre-diff-tree");
    const rows = tree.locator("button.file-row");
    const titles = () => rows.evaluateAll((buttons) => buttons.map((b) => b.title));
    const parent = tree.getByTitle(PARENT, { exact: true });
    const child = tree.getByTitle(CHILD, { exact: true });
    const control = tree.getByTitle(CONTROL, { exact: true });
    const srcDir = tree.locator("button[aria-expanded]").filter({ hasText: /^\s*src\s*$/ });
    const docDir = tree.locator("button[aria-expanded]").filter({ hasText: /^\s*doc\s*$/ });

    peer.post(frame(1, NORMAL));
    await control.waitFor({ state: "visible" });
    await trustedClick(control);
    await visibleSelection(panel, CONTROL, "add", "neutral after");
    assert.deepEqual(await titles(), [CONTROL]);

    // Normal app event listener calls the actual diff-workbench bridge. No model
    // field or component property is assigned by this fixture or by Playwright.
    peer.post(frame(2, test.diff));
    await panel.locator(".summary").getByText("共 3 个文件", { exact: true }).waitFor();
    await parent.waitFor({ state: "visible" });
    await visibleSelection(panel, CONTROL, "add", "neutral after");
    assert.equal(await control.getAttribute("aria-current"), "true");
    verifyRows(await titles(), keepsChild);
    await panel.screenshot({ path: path.join(out, test.name + "-expanded.png") });

    if (keepsChild) {
      await docDir.waitFor({ state: "visible" });
      assert.equal(await child.locator(".badge").textContent(), test.childBadge);
      await trustedClick(child);
      await visibleSelection(panel, CHILD, test.childKind, "synthetic new child");
      assert.equal(await child.getAttribute("aria-current"), "true");
      await panel.screenshot({ path: path.join(out, test.name + "-child.png") });
      await trustedClick(docDir);
      assert.equal(await docDir.getAttribute("aria-expanded"), "false");
      assert.equal(await docDir.getAttribute("data-contains-current"), "true");
      assert.deepEqual(await titles(), [PARENT, CONTROL]);
    } else {
      assert.equal(await child.count(), 0);
      assert.equal(await docDir.count(), 0);
    }

    // Same title is an independent selectable file even if its directory is collapsed.
    assert.equal(await parent.locator(".badge").textContent(), test.parentBadge);
    await trustedClick(parent);
    await visibleSelection(panel, PARENT, test.parentKind, "synthetic old file");
    assert.equal(await parent.getAttribute("aria-current"), "true");
    if (keepsChild) assert.equal(await docDir.getAttribute("data-contains-current"), "false");
    await panel.screenshot({ path: path.join(out, test.name + "-parent.png") });

    // Common untouched control: the enclosing dir still collapses, keeps the
    // selected hunk, reveals only control; reopening preserves nested collapse.
    await trustedClick(srcDir);
    assert.equal(await srcDir.getAttribute("aria-expanded"), "false");
    assert.equal(await srcDir.getAttribute("data-contains-current"), "true");
    assert.deepEqual(await titles(), [CONTROL]);
    await visibleSelection(panel, PARENT, test.parentKind, "synthetic old file");
    await trustedClick(srcDir);
    assert.equal(await srcDir.getAttribute("aria-expanded"), "true");
    assert.deepEqual(await titles(), [PARENT, CONTROL]);
    if (keepsChild) {
      assert.equal(await docDir.getAttribute("aria-expanded"), "false");
      await trustedClick(docDir);
    }
    verifyRows(await titles(), keepsChild);
    assert.equal(await parent.getAttribute("aria-current"), "true");
    assert.equal(errors.length, 0);
    assert.deepEqual(serverState.writes, []);
    assert.deepEqual(serverState.outOfScopeReads, []);
    console.log(JSON.stringify({ case: test.name, rows: await titles(), keepsChild,
      genuineClicks: true, parentSelectable: true, retainedControl: true, collapsePreserved: true,
      syntheticWsFrames: peer.events, writes: 0, realFileOrDiffRpc: 0 }));
  } finally {
    await context.close();
  }
}

async function run() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted only; --self-test is offline");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  assert(process.argv.length === 4 && process.argv[2] === "--out" && process.argv[3]);
  const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" }).trim();
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const head = git("rev-parse", "HEAD");
  const helper = process.env.GITHUB_SHA;
  assert.match(helper ?? "", /^[0-9a-f]{40}$/);
  const helperBlob = git("rev-parse", "--verify", helper + ":" + SCRIPT);
  assert.equal(git("hash-object", "--no-filters", SCRIPT), helperBlob);
  const which = pin(head, event.inputs?.sha, git("hash-object", "--no-filters", FILE),
    git("status", "--porcelain=v1", "--untracked-files=all", "--", APP, "pnpm-lock.yaml") === "");
  const appTree = git("rev-parse", head + ":" + APP);
  assert.equal(appTree, which.tree, "unexpected app tree");
  console.log(JSON.stringify({ head, helper, helperBlob,
    helperSha256: createHash("sha256").update(fs.readFileSync(HERE)).digest("hex"),
    appTree, mode: "bare" }));
  execFileSync(process.execPath, [path.join(REPO,"node_modules","vite","bin","vite.js"),"build"],
    { cwd: path.join(REPO,APP), stdio: "inherit" });
  assert(fs.existsSync(path.join(ROOT, "index.html")));
  const out = path.resolve(process.argv[3]);
  fs.mkdirSync(out, { recursive: true });

  let port;
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://fixture").pathname;
    if (req.method !== "GET" || !pathname.startsWith("/metre/")) {
      res.writeHead(404).end(); return;
    }
    if (pathname === "/metre/control-ui-config.json") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        metreWebEnabled: true, basePath: "/metre",
      }));
      return;
    }
    const filename = path.resolve(ROOT, decodeURIComponent(pathname.slice("/metre/".length)) || "index.html");
    if (!filename.startsWith(ROOT + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      res.writeHead(404).end(); return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(filename)] || "application/octet-stream" })
      .end(fs.readFileSync(filename));
  });

  const { WebSocketServer } = await import("ws");
  // The production resolver strips "/metre" from the bootstrap basePath.
  // main.test.ts pins the resulting standalone gateway endpoint to "/".
  const wss = new WebSocketServer({ server, path: "/" });
  const state = { connections: [], writes: [], outOfScopeReads: [] };
  wss.on("connection", (socket) => {
    const send = (msg) => socket.send(JSON.stringify(msg));
    let selected;
    const selectedReplay = new Promise((resolve) => { selected = resolve; });
    const peer = { connected: false, selectedReplay, events: [],
      post(envelope) {
        assert.equal(socket.readyState, 1);
        assert.equal(envelope.payload.sequence, peer.events.length + 1);
        peer.events.push(envelope.payload.sequence);
        send(envelope);
      } };
    state.connections.push(peer);
    send({ type: "event", event: "connect.challenge", payload: { nonce: "qa-diff-read-only" } });
    socket.on("message", (bytes) => {
      const req = JSON.parse(String(bytes));
      if (req.type !== "req") return;
      if (possibleWrite.test(req.method)) state.writes.push(req.method);
      if (req.method === "pinkie.fs.read" || req.method === "pinkie.engines.diff") {
        state.outOfScopeReads.push(req.method);
      }
      if (req.method === "connect") peer.connected = true;
      const payload = req.method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } }
        : reply(req.method, req.params, 1700000060000);
      send(payload === undefined
        ? { type: "res", id: req.id, ok: false, error: { code: "unavailable", message: "read-only fixture" } }
        : { type: "res", id: req.id, ok: true, payload });
      if (req.method === "thread.events.replay" && req.params?.threadId === SESSION) selected();
    });
  });

  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    port = server.address().port;
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    console.log("diff transition Chromium " + browser.version());
    for (const c of CASES) {
      await scenario(browser, "http://127.0.0.1:" + port, state, c, which.keepsChild, out);
    }
    assert.deepEqual(state.connections.map((peer) => peer.events), [[1,2], [1,2]]);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.outOfScopeReads, []);
  } finally {
    await browser?.close();
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  }
}

if (process.argv.length === 3 && process.argv[2] === "--self-test") selfTest();
else await run();
