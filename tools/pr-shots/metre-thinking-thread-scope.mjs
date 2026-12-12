#!/usr/bin/env node
// Paired real standalone Metre thread navigation plus gateway reconnect replay.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const captureScript = "tools/pr-shots/metre-thinking-thread-scope.mjs";
const baseline = "6b4a283c2ee2ca5bbc05387dcb89dfc65f4f5e3a";
const verifiedBehavior = "4084abec1c5e2ef77d4462cf93507519228ecd12";
const candidate = "b55798586db3a3913541fe22a35cc0ccf3eb6219";
const productBlobs = {
  "apps/metre-web/src/components/thread/metre-turn-item.ts":
    "fe1f36ce8ae6145db58a3d14e66cf9fc18726980",
  "apps/metre-web/src/components/thread/metre-turn-item.test.ts":
    "37851402aa61d812880752e188e1cd65e5364b99",
};
assert.equal(process.env.GITHUB_ACTIONS, "true", "use hosted Chromium only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const helperSha = process.env.GITHUB_SHA;
assert.match(helperSha ?? "", /^[a-f0-9]{40}$/);
assert.equal(dispatch.inputs?.script, captureScript);
const appPin = dispatch.inputs?.sha;
assert.ok(appPin === baseline || appPin === candidate, "exact application pin required");
const phase = appPin === baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin, "wrong application checkout");
const helperBlob = git("rev-parse", helperSha + ":" + captureScript);
assert.equal(git("hash-object", "--no-filters", captureScript), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + verifiedBehavior);
  assert.equal(
    git("rev-list", "--parents", "-n", "1", verifiedBehavior),
    verifiedBehavior + " " + baseline,
  );
  const typeOnly = "apps/metre-web/src/components/thread/metre-turn-item.test.ts";
  const runtimePath = "apps/metre-web/src/components/thread/metre-turn-item.ts";
  assert.equal(git("diff", "--name-only", "--no-renames", verifiedBehavior, appPin), typeOnly);
  assert.equal(
    git("rev-parse", verifiedBehavior + ":" + typeOnly),
    "afaddc372887aad0a401a04d98ef21c56672057f",
  );
  assert.equal(git("rev-parse", verifiedBehavior + ":" + runtimePath), productBlobs[runtimePath]);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", baseline, appPin).split("\n").toSorted(),
    Object.keys(productBlobs).toSorted(),
  );
  for (const [filePath, blob] of Object.entries(productBlobs)) {
    assert.equal(git("ls-tree", appPin, "--", filePath), "100644 blob " + blob + "\t" + filePath);
  }
}
console.log(JSON.stringify({ app: appPin, phase, helper: helperSha, helperBlob }));

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distRoot, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distRoot, "index.html")}`);
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

let port = 0;
const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    operations.push(req.method);
    res.writeHead(405).end("fixture read-only");
    return;
  }
  const url = new URL(req.url, "http://fixture");
  if (url.pathname === "/metre/control-ui-config.json") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
        wsUrl: `ws://127.0.0.1:${port}/ws`,
      }),
    );
    return;
  }
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end("only /metre/* is served");
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distRoot, relative);
  if (file !== distRoot && !file.startsWith(distRoot + path.sep)) {
    res.writeHead(403);
    res.end("path escapes dist root");
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end(`missing ${relative}`);
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});

const A = "agent:main:fixture-a";
const B = "agent:main:fixture-b";
const TEXT_A = "甲会话正在核对接口。";
const TEXT_B = "乙会话正在核对类型。";
const REPLAY_MARK = "重连回放已补回这一条。";
const now = Date.now();
const sessionRows = [
  { key: A, label: "甲会话", updatedAt: now, model: "gpt-5.5" },
  { key: B, label: "乙会话", updatedAt: now - 10000, model: "gpt-5.5" },
];
let revision = 0;
let handshakes = 0;
const replayCalls = [];
const operations = [];
const readOnlyMethods = new Set([
  "connect",
  "sessions.list",
  "chat.history",
  "thread.events.replay",
  "metre.board.snapshot",
  "metre.board.pendingCount",
  "metre.board.externalVoices",
  "thread.pending.list",
  "thread.background.list",
  "exec.approvals.get",
  "pinkie.guard.metreStatus",
  "pinkie.guard.status",
  "pinkie.metre.memory",
  "agents.bridge.status",
  "agents.bridge.list",
]);
const wss = new WebSocketServer({ server });
function turn(threadId, sequence, kind, payload) {
  return { threadId, sequence, kind, payload, timestamp: now + sequence };
}
function reply(method, params) {
  const key = params?.threadId === A || params?.threadId === B ? params.threadId : null;
  switch (method) {
    case "connect":
      handshakes += 1;
      return { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } };
    case "sessions.list":
      return { sessions: sessionRows };
    case "chat.history":
      return { sessionKey: params?.sessionKey, messages: [] };
    case "thread.events.replay": {
      if (!key) {
        return undefined;
      }
      const rev = key === A ? revision : 0;
      const text = key === A ? TEXT_A : TEXT_B;
      const events = [
        turn(key, 7, "agent_thinking", {
          runId: key,
          stream: "thinking",
          data: { text, delta: text },
        }),
      ];
      if (rev === 1) {
        events.push(turn(key, 8, "assistant_message", { role: "assistant", text: REPLAY_MARK }));
      }
      replayCalls.push({ key, rev, after: params?.afterSequence ?? null });
      return {
        threadId: key,
        mode: "snapshot",
        events,
        lastSequence: rev === 1 ? 8 : 7,
        synchronized: true,
      };
    }
    case "metre.board.snapshot":
      return {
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
      };
    case "metre.board.pendingCount":
      return { count: 0 };
    case "metre.board.externalVoices":
      return { voices: [] };
    case "thread.pending.list":
      return { threadId: key, pending: [] };
    case "thread.background.list":
      return { threadId: key, jobs: [] };
    case "exec.approvals.get":
      return { exists: true, hash: "thinking-fixture", file: { version: 1, agents: {} } };
    case "pinkie.guard.metreStatus":
    case "pinkie.guard.status":
      return { locked: false };
    case "pinkie.metre.memory":
      return params?.action === "list" ? { ok: true, items: [] } : undefined;
    case "agents.bridge.status":
    case "agents.bridge.list":
      return { ok: true, agents: [] };
    default:
      return undefined;
  }
}
const knownWrite =
  /^(?:chat\.(?:send|abort)|sessions\.(?:patch|delete|archive|reset|create)|thread\.pending\.(?:resolve|cancel)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval)|pinkie\.guard\.(?:unlock|lock))$/;
wss.on("connection", (socket) => {
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({
    type: "event",
    event: "connect.challenge",
    payload: { nonce: "thinking-thread-fixture" },
  });
  socket.on("message", (inputFrame) => {
    let frame;
    try {
      frame = JSON.parse(String(inputFrame));
    } catch {
      return;
    }
    if (frame?.type !== "req") {
      return;
    }
    const { method, params } = frame;
    if (
      knownWrite.test(method) ||
      (method === "pinkie.metre.memory" && params?.action !== "list")
    ) {
      operations.push(method);
      send({ type: "res", id: frame.id, ok: false, error: { code: "fixture-read-only" } });
      return;
    }
    const payload = readOnlyMethods.has(method) ? reply(method, params) : undefined;
    send(
      payload === undefined
        ? { type: "res", id: frame.id, ok: false, error: { code: "unavailable" } }
        : { type: "res", id: frame.id, ok: true, payload },
    );
  });
});
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
port = server.address().port;
const origin = "http://127.0.0.1:" + port;

function observe(page, handles) {
  return page.evaluate(({ timelineRef, rowRef, blockRef }) => {
    const app = document.querySelector("metre-app");
    const timeline = app.shadowRoot.querySelector("metre-timeline");
    const row = timeline?.shadowRoot.querySelector("metre-turn-item");
    const block = row?.shadowRoot.querySelector("metre-thinking-block");
    const header = block?.shadowRoot.querySelector(".header");
    return {
      route: new URL(location.href).searchParams.get("session"),
      selected: app.model.selectedKey,
      rowThread: row?.item.threadId,
      rowId: row?.item.id,
      blockId: block?.getAttribute("block-id"),
      expanded: header?.getAttribute("aria-expanded"),
      body: block?.shadowRoot.querySelector(".body p")?.textContent ?? null,
      sameTimeline: timeline === timelineRef,
      sameRow: row === rowRef,
      sameBlock: block === blockRef,
    };
  }, handles);
}

function assertIdentity(sample, key) {
  assert.equal(sample.route, key, "native session navigation updated URL");
  assert.equal(sample.selected, key);
  assert.equal(sample.rowThread, key);
  assert.equal(sample.rowId, "ev-7");
  assert.equal(sample.blockId, "ev-7");
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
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
        await socket.close({ code: 1008, reason: "fixture only" });
      }
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = (stage) =>
      page.screenshot({
        path: path.join(out, ["thinking-thread", phase, stage, "1440-day.png"].join("-")),
      });
    await page.addInitScript(() => localStorage.setItem("pk.metre.theme.mode", "day"));
    await page.goto(origin + "/metre/?theme=day&session=" + encodeURIComponent(B));
    const timeline = page.locator("metre-timeline");
    const turnRow = timeline.locator("metre-turn-item").first();
    const thinking = turnRow.locator("metre-thinking-block");
    const header = thinking.locator(".header");
    await thinking.getByText(TEXT_B, { exact: true }).waitFor();
    const warm = await observe(page, { timelineRef: null, rowRef: null, blockRef: null });
    assertIdentity(warm, B);
    assert.equal(warm.expanded, "true", "B was independently open before touching A");
    assert.equal(warm.body, TEXT_B);
    assert.ok(replayCalls.some((entry) => entry.key === B && entry.rev === 0));
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await shot("warm-b");

    const sidebar = page.locator("metre-sidebar-panel");
    const item = (key) => sidebar.locator('button.row-main[data-key="' + key + '"]');
    const sidebarSwitch = page
      .locator("metre-topbar")
      .getByRole("button", { name: "切换侧边栏", exact: true });
    if ((await sidebarSwitch.getAttribute("aria-expanded")) !== "true") {
      await sidebarSwitch.click();
    }
    await item(A).click();
    await thinking.getByText(TEXT_A, { exact: true }).waitFor();
    assert.equal(await item(A).getAttribute("aria-selected"), "true");
    const handles = {
      timelineRef: await timeline.elementHandle(),
      rowRef: await turnRow.elementHandle(),
      blockRef: await thinking.elementHandle(),
    };
    try {
      const aOpened = await observe(page, handles);
      assertIdentity(aOpened, A);
      assert.equal(aOpened.expanded, "true");
      // Check the real pointer action, not a direct property or event mutation.
      await header.evaluate((button) => {
        button.addEventListener(
          "click",
          (event) => {
            window.fixtureCollapsePointer = event.isTrusted && event.detail > 0;
          },
          { once: true },
        );
      });
      await header.click();
      await page.waitForFunction(() => window.fixtureCollapsePointer === true);
      assert.equal(await header.getAttribute("aria-expanded"), "false");
      assert.equal((await observe(page, handles)).body, null);
      await shot("collapse-a");

      // Drop the mock connection; the app itself reconnects and replays A.
      assert.ok(replayCalls.some((entry) => entry.key === A && entry.rev === 0));
      assert.equal(handshakes, 1, "one original standalone socket");
      const liveSockets = [...wss.clients].filter((socket) => socket.readyState === 1);
      assert.equal(liveSockets.length, 1);
      revision = 1;
      liveSockets[0].close(1012, "replay fixture");
      await timeline.getByText(REPLAY_MARK, { exact: true }).waitFor({ timeout: 35000 });
      assert.ok(handshakes >= 2, "fresh gateway handshake after fixture disconnect");
      assert.ok(
        replayCalls.some((entry) => entry.key === A && entry.rev === 1 && entry.after === 7),
      );
      const aReplayed = await observe(page, handles);
      assertIdentity(aReplayed, A);
      assert.ok(aReplayed.sameTimeline && aReplayed.sameRow && aReplayed.sameBlock);
      assert.equal(aReplayed.expanded, "false", "same-thread replay keeps the actual click state");
      assert.equal(aReplayed.body, null);
      await shot("replay-a");

      await item(B).click();
      await page.waitForFunction((wanted) => {
        const app = document.querySelector("metre-app");
        const retainedTimeline = app.shadowRoot.querySelector("metre-timeline");
        const first = retainedTimeline?.shadowRoot.querySelector("metre-turn-item");
        return first?.item.threadId === wanted;
      }, B);
      assert.equal(await item(B).getAttribute("aria-selected"), "true");
      assert.equal(await timeline.getByText(REPLAY_MARK, { exact: true }).count(), 0);
      const bSelected = await observe(page, handles);
      console.log(
        JSON.stringify({
          app: appPin,
          phase,
          helper: helperSha,
          warm,
          aOpened,
          aReplayed,
          bSelected,
          replayCalls,
          handshakes,
          operations,
        }),
      );
      assertIdentity(bSelected, B);
      assert.ok(
        bSelected.sameTimeline && bSelected.sameRow,
        "prove native reused row, not independent mock mounts",
      );
      await shot("return-b");
      if (phase === "baseline") {
        assert.equal(bSelected.sameBlock, true);
        assert.equal(
          bSelected.expanded,
          "false",
          "old same-sequence stream inherits A's collapsed state",
        );
        assert.equal(bSelected.body, null);
      } else {
        assert.equal(bSelected.sameBlock, false);
        assert.equal(bSelected.expanded, "true", "other thread restores this stream's default");
        assert.equal(bSelected.body, TEXT_B, "new active summary is not hidden");
      }
      assert.deepEqual(operations, []);
      assert.deepEqual(errors, []);
    } finally {
      await handles.timelineRef?.dispose();
      await handles.rowRef?.dispose();
      await handles.blockRef?.dispose();
    }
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
