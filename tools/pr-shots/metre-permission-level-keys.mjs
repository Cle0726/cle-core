#!/usr/bin/env node
// Native Metre permission-level menu keyboard parity: exact baseline versus reviewed fix.
// Hosted Chromium + fresh app build only. No commands, permission writes or model calls.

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

assert.equal(process.env.GITHUB_ACTIONS, "true", "permission popup evidence is CI-only");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch", "pass an exact reviewed app SHA");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use a hosted runner");
assert.equal(process.env.SHOTS_MODE, "bare", "use the native standalone fixture");
const candidate = event.inputs?.sha;
const helper = process.env.GITHUB_SHA;
for (const [sha, role] of [
  [candidate, "candidate"],
  [helper, "helper"],
]) {
  assert.match(
    sha ?? "",
    /^[0-9a-f]{40}$/,
    `permission-level-keys requires an exact ${role} SHA`,
  );
}
const file = "tools/pr-shots/metre-permission-level-keys.mjs";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), candidate, "app checkout not the input SHA");
assert.equal(
  git("hash-object", "--no-filters", file),
  git("rev-parse", "--verify", `${helper}:${file}`),
  "permission-level-keys tool not the pinned helper blob",
);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "candidate source changed after checkout",
);
assert.ok(!process.argv.includes("--skip-build"), "permission-level-keys requires a fresh build");
console.log(
  `permission-level-keys app ${candidate}; helper ${helper}; stock 471 read-only mock data`,
);

const BASELINE = "023e405bb4d6922042784785f4a80ff59fda19aa";
// Two-file product review candidate; allow only its exact immutable commit.
const FIX = "2f06c53e0db375a3d8e0cedbf3fb648acfcda639";
const EXPECTED_TREES = {
  baseline: "11dce33f87fcd0bd55a24c79dafad152e363acde",
  candidate: "7b8d66806b36a440b4b118b7f153703a60cf2e91",
};
assert.match(FIX ?? "", /^[0-9a-f]{40}$/, "freeze the reviewed permission-level product candidate before either arm");
assert.notEqual(FIX, BASELINE, "candidate and baseline must be independent arms");
assert.ok(candidate === BASELINE || candidate === FIX, "not an exact reviewed baseline or fix SHA");
const phase = candidate === BASELINE ? "baseline" : "candidate";
assert.equal(git("rev-parse", "HEAD^{tree}"), EXPECTED_TREES[phase], "unexpected Git root tree");
if (phase === "candidate") {
  assert.equal(
    git("rev-parse", "HEAD^"),
    BASELINE,
    "candidate must have the exact reviewed current-main parent",
  );
  const expected = new Map([
    [
      "apps/metre-web/src/components/permissions/metre-perm-chips.ts",
      "9718d85b2e25955c23e1b9efe095346f8088841b",
    ],
    [
      "apps/metre-web/src/components/permissions/metre-perm-chips-popup.test.ts",
      "fe7767b55fe7ac6e66e11b1589d975ce0f9c6099",
    ],
  ]);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", BASELINE, candidate).split("\n").toSorted(),
    [...expected.keys()].toSorted(),
    "candidate has unrelated changes",
  );
  for (const [sourcePath, blob] of expected) {
    assert.equal(git("ls-tree", candidate, "--", sourcePath), `100644 blob ${blob}\t${sourcePath}`);
  }
}

for (const [sourcePath, blob] of [
  ["apps/metre-web/src/components/permissions/metre-perm-chips.ts", "90e7756b3e00e42559a05f7d78d0e798a6b893e8"],
  ["apps/metre-web/src/components/permissions/metre-perm-chips-popup.test.ts", "b71918d81ebba7729fb2c3ba8366befc2de09127"],
]) {
  assert.equal(git("ls-tree", BASELINE, "--", sourcePath), `100644 blob ${blob}\t${sourcePath}`);
}

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
console.log("permission-level-keys: building apps/metre-web...");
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
  const assetPath = path.resolve(distRoot, relative);
  if (assetPath !== distRoot && !assetPath.startsWith(distRoot + path.sep)) {
    res.writeHead(403);
    res.end("path escapes dist root");
    return;
  }
  if (!fs.existsSync(assetPath) || !fs.statSync(assetPath).isFile()) {
    res.writeHead(404);
    res.end(`missing ${relative}`);
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(assetPath)] || "application/octet-stream");
  res.end(fs.readFileSync(assetPath));
});

const FIXTURE_COUNT = 24;
const allowPatterns = Array.from({ length: FIXTURE_COUNT }, (_, i) => ({
  id: "fixture-" + (i + 1),
  pattern: "fixture-read-only-" + (i + 1),
}));

async function observePermissionLevel(page, width, theme) {
  const app = page.locator("metre-app");
  const layout = app.locator("metre-live-layout");
  const sidebar = layout.locator(".stack-sidebar");
  if ((await sidebar.getAttribute("hidden")) === null) {
    await app.getByTestId("topbar-nav-toggle").click();
  }
  await layout.locator(".stack-sidebar[hidden]").waitFor({ state: "attached" });
  await layout.locator(".stack-workbench[hidden]").waitFor({ state: "attached" });
  assert.equal(
    await layout.locator(".shell[data-split-mode]").getAttribute("data-split-mode"),
    "overlay",
    "fixture must exercise the native narrow layout",
  );

  const perms = app.locator("metre-composer-bar metre-perm-chips");
  assert.equal(await perms.count(), 1, "ambiguous native permissions host");
  const opener = perms.locator('button.pk-perm-chip[data-chip-id="level"]');
  await perms.locator('button.pk-perm-chip[data-chip-id="level"]:enabled').waitFor({
    state: "visible",
  });
  assert.equal(await opener.count(), 1, "more than one direct permission level trigger");
  assert.equal((await opener.textContent()).trim(), "问我", "requires the nonfirst checked level");
  assert.equal(await opener.getAttribute("aria-expanded"), "false");
  const focused = (loc) => loc.evaluate((node) => node.matches(":focus"));
  let tabSteps = 0;
  while (!(await focused(opener)) && tabSteps < 48) {
    await page.keyboard.press("Tab");
    tabSteps++;
  }
  assert.ok(await focused(opener), "normal Tab order cannot reach permission level");

  await page.keyboard.press("Enter");
  const menu = perms.getByRole("menu", { name: "放手程度", exact: true });
  await menu.waitFor({ state: "visible" });
  const checked = menu.locator('button[role="menuitemradio"][aria-checked="true"]');
  assert.equal(await checked.count(), 1, "selected permission menu item lacks its native role");
  assert.equal((await checked.textContent()).trim(), "问我");
  if (phase === "candidate") {
    await menu.locator('button[role="menuitemradio"][aria-checked="true"]:focus').waitFor({
      state: "visible",
    });
  } else {
    assert.equal(await focused(opener), true, "stock unexpectedly moved initial focus");
    assert.equal(await focused(checked), false, "stock no longer reproduces lost menu focus");
  }
  assert.equal(await opener.getAttribute("aria-expanded"), "true");

  const beforeEscape = await checked.evaluate((node) => node.matches(":focus"));
  const rect = await menu.boundingBox();
  assert.ok(rect && rect.width > 0 && rect.height > 0, "native menu has no painted bounds");
  await page.screenshot({
    path: path.join(out, ["permission-level-keys", phase, width, theme, "open.png"].join("-")),
  });

  await page.keyboard.press("Escape");
  if (phase === "candidate") {
    await menu.waitFor({ state: "detached" });
    assert.ok(await focused(opener), "Escape did not return focus to the true opener");
    assert.equal(await opener.getAttribute("aria-expanded"), "false");
  } else {
    await page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    assert.ok(await menu.isVisible(), "stock unexpectedly dismisses on native Escape");
    assert.equal(await opener.getAttribute("aria-expanded"), "true");
  }
  const afterEscape = await opener.evaluate((node) => node.matches(":focus"));
  const keyboard = await page.evaluate(() =>
    window.__metrePermissionLevelKeys.filter(({ key }) => key === "Enter" || key === "Escape"),
  );
  assert.deepEqual(
    keyboard,
    [
      { key: "Enter", trusted: true, target: "level" },
      { key: "Escape", trusted: true, target: phase === "candidate" ? "checked-level" : "level" },
    ],
    "test did not use real keyboard events targeted inside the app",
  );
  await page.screenshot({
    path: path.join(out, ["permission-level-keys", phase, width, theme, "after-escape.png"].join("-")),
  });
  if (phase === "baseline") {
    assert.ok(afterEscape);
    await page.keyboard.press("Space");
    await menu.waitFor({ state: "detached" });
  }
  assert.equal((await opener.textContent()).trim(), "问我", "read-only fixture changed level");
  console.log(JSON.stringify({
    app: candidate, helper, phase, width, theme, tabSteps, beforeEscape, afterEscape, keyboard, rect,
  }));
}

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
        file: {
          version: 1,
          defaults: { security: "allowlist", ask: "on-miss" },
          agents: { metre: { allowlist: allowPatterns } },
        },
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
      return method.startsWith("agents.bridge.") ? { ok: true, agents: [] } : undefined;
  }
}

const calls = [];
const wss = new WebSocketServer({ server });
wss.on("connection", (socket) => {
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({ type: "event", event: "connect.challenge", payload: { nonce: "board-471" } });
  socket.on("message", (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (frame?.type !== "req") {
      return;
    }
    calls.push(frame.method);
    const payload =
      frame.method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }
        : reply(frame.method, frame.params);
    send(
      payload === undefined
        ? {
            type: "res",
            id: frame.id,
            ok: false,
            error: { code: "unavailable", message: "method not configured" },
          }
        : { type: "res", id: frame.id, ok: true, payload },
    );
  });
});

await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  console.log(JSON.stringify({
    candidate, helper, browser: browser.version(), node: process.version,
    runnerImage: process.env.ImageVersion ?? null, runnerOS: process.env.RUNNER_OS ?? null,
  }));
  for (const [width, theme] of [
    [390, "day"],
    [390, "night"],
    [820, "day"],
    [820, "night"],
  ]) {
    const from = calls.length;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: theme === "night" ? "dark" : "light",
      locale: "zh-CN",
      reducedMotion: "reduce",
    });
    await context.route("**/*", (route) => {
      return new URL(route.request().url()).origin === origin ? route.continue() : route.abort();
    });
    await context.routeWebSocket("**/*", (socket) => {
      // The native /metre bootstrap resolves its gateway socket at the origin root.
      if (socket.url() === `ws://127.0.0.1:${port}/`) {
        socket.connectToServer();
      } else {
        socket.close({ code: 1008, reason: "read-only loopback fixture" });
      }
    });
    const page = await context.newPage();
    try {
      await page.addInitScript((mode) => {
        localStorage.setItem("pk.metre.theme.mode", mode);
        window.__metrePermissionLevelKeys = [];
        window.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== "Escape") {
            return;
          }
          const node = event.composedPath()[0];
          const target = node instanceof Element
            ? node.matches('[role="menuitemradio"][aria-checked="true"]')
              ? "checked-level"
              : node.getAttribute("data-chip-id")
            : null;
          window.__metrePermissionLevelKeys.push({ key: event.key, trusted: event.isTrusted, target });
        }, true);
      }, theme);
      await page.goto(`${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`);
      await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
      const visibleTheme = theme === "night" ? "dark" : "light";
      await page.locator(`html[data-theme="${visibleTheme}"]`).waitFor({ state: "attached" });
      await observePermissionLevel(page, width, theme);
      const observed = calls.slice(from);
      assert.ok(
        observed.includes("exec.approvals.get"),
        "stock read-only permission chips did not load",
      );
      assert.deepEqual(
        observed.filter((method) =>
          /^(?:chat\.(?:send|abort)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval))$/.test(
            method,
          ),
        ),
        [],
        "opening or closing the fixture wrote permissions",
      );
    } catch (error) {
      await page.screenshot({
        path: path.join(out, `permission-level-keys-${phase}-${width}-${theme}-debug.png`),
      });
      throw error;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  for (const client of wss.clients) {
    client.terminate();
  }
  wss.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
}
