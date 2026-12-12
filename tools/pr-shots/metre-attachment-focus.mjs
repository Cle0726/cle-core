#!/usr/bin/env node
// Hosted A/B: native keyboard activation on the real composer tray, synthetic in-memory files only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const script = "tools/pr-shots/metre-attachment-focus.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "1c887f18982f0bf658e6d05a6d9c40ea87a8ec88";
const candidate = "7ce9b00f397f517e72d9214e16a6f0a73629e29a";
const product = {
  "apps/metre-web/src/components/attachments/metre-attachment-tray.test.ts": "41b4a14bb068032d2d5ebd9afce49458b7a9004c",
  "apps/metre-web/src/components/attachments/metre-attachment-tray.ts": "a2a99799a4228c3f893b319684f81a9d0efe03cb",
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

const key = "agent:main:attachment-focus-fixture";
const now = Date.now();
const events = [];
let handshakes = 0;
const replies = new Map([
  ["connect", { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }],
  [
    "sessions.list",
    { sessions: [{ key, label: "附件操作核对", updatedAt: now, model: "gpt-5.5" }] },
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
    { exists: true, hash: "attachment-focus-fixture", file: { version: 1, agents: {} } },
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
    payload: { nonce: "attachment-focus-fixture" },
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

// No page source/profile/filesystem attachments. Only the browser's file-input change
// path receives these explicitly constructed in-memory Playwright file payloads.
function fakeFiles(names) {
  return names.map((name) => ({ name: name + ".txt", mimeType: "text/plain", buffer: Buffer.from("fixture-" + name) }));
}
async function observe(bar) {
  return bar.evaluate((composer) => {
    const tray = composer.shadowRoot.querySelector("metre-attachment-tray");
    const buttons = [...(tray?.shadowRoot?.querySelectorAll("button.remove") ?? [])];
    const labels = buttons.map((button) => button.getAttribute("aria-label"));
    const entries = (tray?.model.entries ?? []).map((entry) => ({ id: entry.file.id, name: entry.displayName }));
    const index = buttons.findIndex((button) => button === tray.shadowRoot.activeElement);
    return {
      entries, labels,
      focus: index < 0 ? null : entries[index].name,
      focusedId: index < 0 ? null : entries[index].id,
      inputFocused: composer.shadowRoot.activeElement === composer.shadowRoot.querySelector("textarea.input"),
      draft: composer.shadowRoot.querySelector("textarea.input").value,
      removed: [...window.__attachmentShot.removed],
      activations: [...window.__attachmentShot.activations],
    };
  });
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
    const bar = page.locator("metre-composer-bar");
    const textarea = bar.locator("textarea.input");
    const picker = bar.locator("input.file-input");
    const button = (name) => bar.getByRole("button", { name: "移除附件 " + name + ".txt", exact: true });
    await textarea.waitFor({ state: "visible", timeout: 35_000 });
    const deadline = Date.now() + 30_000;
    while (!await textarea.isEnabled() || !replayCalls.length) {
      assert.ok(Date.now() < deadline, "live composer and known synthetic replay must be ready");
      await page.waitForTimeout(50);
    }
    assert.equal(await page.locator("metre-app").evaluate((app) => app.model.selectedKey), key);
    await page.evaluate(() => {
      window.__attachmentShot = { removed: [], activations: [] };
      document.addEventListener("metre-composer-attachment-remove", (e) => {
        window.__attachmentShot.removed.push(e.detail.id);
      }, true);
      document.addEventListener("click", (event) => {
        const b = event.composedPath().find((node) => node instanceof HTMLButtonElement && node.classList.contains("remove"));
        if (b) window.__attachmentShot.activations.push({
          label: b.getAttribute("aria-label"), trusted: event.isTrusted, detail: event.detail,
        });
      }, true);
    });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const marks = [];
    async function checked(names) {
      const until = Date.now() + 8000;
      const expected = names.map((s) => s + ".txt");
      while (true) {
        const snap = await observe(bar);
        if (JSON.stringify(snap.entries.map((e) => e.name)) === JSON.stringify(expected) &&
            JSON.stringify(snap.labels) === JSON.stringify(expected.map((s) => "移除附件 " + s))) return snap;
        assert.ok(Date.now() < until, "expected composer entries: " + names.join(",") + " saw " + JSON.stringify(snap));
        await page.waitForTimeout(25);
      }
    }
    async function shot(name, data) {
      marks.push({ name, data });
      await page.screenshot({ path: path.join(out, phase + "-attachment-" + name + "-1440.png") });
    }
    function removal(prev, next, name, trusted) {
      const file = prev.entries.find((e) => e.name === name + ".txt");
      assert.ok(file);
      assert.deepEqual(next.removed, [...prev.removed, file.id], "record the actual ID emitted by the composer");
      assert.deepEqual(next.activations, [...prev.activations, { label: "移除附件 " + name + ".txt", trusted, detail: 0 }]);
      assert.deepEqual(next.entries, prev.entries.filter((e) => e.id !== file.id), "survivor identity and order");
    }
    // .click() here intentionally does NOT focus the unrelated chip, unlike a regular Chromium
    // pointer click. It is the source of the model update, NOT the keyboard action under test.
    const unrelatedRemove = (name) => button(name).evaluate((b) => b.click());
    const setFiles = (names) => picker.setInputFiles(fakeFiles(names));
    async function enterOn(name) {
      const state = await observe(bar);
      assert.equal(state.focus, name + ".txt", "do not send Enter to the message input");
      await page.keyboard.press("Enter");
    }
    await setFiles(["a", "b", "c"]);
    await checked(["a", "b", "c"]);
    await button("a").focus();
    await page.keyboard.press("Tab");
    const start = await checked(["a", "b", "c"]);
    assert.equal(start.focus, "b.txt");
    await shot("before", start);
    await unrelatedRemove("a");
    const shifted = await checked(["b", "c"]);
    removal(start, shifted, "a", false);
    const selected = phase === "baseline" ? "c" : "b";
    assert.equal(shifted.focus, selected + ".txt");
    await shot("after-sibling", shifted);
    await enterOn(selected);
    const survivor = phase === "baseline" ? "b" : "c";
    const entered = await checked([survivor]);
    removal(shifted, entered, selected, true);
    await shot("after-enter", entered);
    await unrelatedRemove(survivor);
    await checked([]);

    // Fresh controls from the real picker: first, middle and last deletions; a separate
    // action while the unsent text field owns focus must not steal it.
    await setFiles(["d", "e", "f"]);
    await checked(["d", "e", "f"]);
    await button("d").focus();
    const first = await checked(["d", "e", "f"]);
    await enterOn("d");
    const noFirst = await checked(["e", "f"]);
    removal(first, noFirst, "d", true);
    assert.equal(noFirst.focus, "e.txt");
    await setFiles(["g"]);
    await checked(["e", "f", "g"]);
    await button("f").focus();
    const middle = await checked(["e", "f", "g"]);
    await enterOn("f");
    const noMiddle = await checked(["e", "g"]);
    removal(middle, noMiddle, "f", true);
    assert.equal(noMiddle.focus, "g.txt");
    await enterOn("g");
    const noLast = await checked(["e"]);
    removal(noMiddle, noLast, "g", true);
    if (phase === "candidate") assert.equal(noLast.focus, "e.txt");
    await shot("after-last", noLast);
    await setFiles(["h"]);
    await checked(["e", "h"]);
    await textarea.fill("合成草稿，未发送");
    const ext = await checked(["e", "h"]);
    assert.equal(ext.inputFocused, true);
    await unrelatedRemove("e");
    const keep = await checked(["h"]);
    removal(ext, keep, "e", false);
    assert.equal(keep.inputFocused, true);
    assert.equal(keep.draft, "合成草稿，未发送");
    await shot("outside-focus", keep);
    assert.ok(replayCalls.some((call) => call.threadId === key));
    assert.equal(await page.locator("metre-app").evaluate((app) => app.model.selectedKey), key);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    const receipt = { app: appPin, helper, helperBlob, phase, marks, first, noFirst, middle, noMiddle, replayCalls, calls, writes, errors };
    fs.writeFileSync(path.join(out, phase + "-attachment-receipt.json"), JSON.stringify(receipt, null, 2));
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
