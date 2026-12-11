#!/usr/bin/env node
// Native permission popup viewport regression: merged #784 baseline versus exact fix.
// Hosted Chromium only: stock 471 plus synthetic read-only allowlist rows.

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
    `permission-popup-bounds requires an exact ${role} SHA`,
  );
}
const file = "tools/pr-shots/metre-permission-popup-bounds.mjs";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), candidate, "app checkout not the input SHA");
assert.equal(
  git("hash-object", "--no-filters", file),
  git("rev-parse", "--verify", `${helper}:${file}`),
  "permission-popup-bounds tool not the pinned helper blob",
);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "candidate source changed after checkout",
);
assert.ok(!process.argv.includes("--skip-build"), "permission-popup-bounds requires a fresh build");
console.log(
  `permission-popup-bounds app ${candidate}; helper ${helper}; stock 471 read-only mock data`,
);

const BASELINE = "966abe1d046585aa8e497db1d0f81e7fb204f449";
const FIX = "4a95e812dfb07071aac4dac97b583b6f5b819161";
assert.ok(candidate === BASELINE || candidate === FIX, "not an exact reviewed baseline or fix SHA");
const phase = candidate === BASELINE ? "baseline" : "candidate";
if (phase === "candidate") {
  assert.equal(
    git("rev-parse", "HEAD^"),
    BASELINE,
    "candidate must be directly based on merged #784 main",
  );
  const expected = new Map([
    [
      "apps/metre-web/src/components/permissions/metre-perm-chips.ts",
      "90e7756b3e00e42559a05f7d78d0e798a6b893e8",
    ],
    [
      "apps/metre-web/src/components/permissions/metre-perm-chips-popup.test.ts",
      "b71918d81ebba7729fb2c3ba8366befc2de09127",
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

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
console.log("permission-popup-bounds: building apps/metre-web...");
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

const POPUP_MARGIN = 8;
const FIXTURE_COUNT = 24;
const allowPatterns = Array.from({ length: FIXTURE_COUNT }, (_, i) => ({
  id: "fixture-" + (i + 1),
  pattern: "fixture-read-only-" + (i + 1),
}));

function requirePopupEvidence(evidence, scenario) {
  const { mode, measured } = evidence;
  assert.equal(measured.rows, FIXTURE_COUNT, scenario + ": incomplete synthetic catalog");
  assert.ok(measured.width > 0 && measured.height > 0, scenario + ": no popup box");
  if (mode === "baseline") {
    assert.equal(measured.boxSizing, "content-box", "legacy popup chrome did not reproduce");
    if (evidence.width === 260) {
      assert.ok(
        measured.right > measured.viewportWidth + 1,
        scenario + ": legacy clipping missing",
      );
    }
    return;
  }
  assert.equal(measured.boxSizing, "border-box", "popup must own its CSS padding and border");
  const nominal = Math.min(260, measured.viewportWidth - 2 * POPUP_MARGIN);
  assert.ok(Math.abs(measured.width - nominal) <= 1, scenario + ": incorrect outer width");
  assert.ok(
    measured.left >= POPUP_MARGIN - 1 &&
      measured.right <= measured.viewportWidth - POPUP_MARGIN + 1 &&
      measured.top >= POPUP_MARGIN - 1 &&
      measured.bottom <= measured.viewportHeight - POPUP_MARGIN + 1,
    scenario + ": popup clips the real visible viewport",
  );
  assert.ok(
    measured.scrollHeight > measured.clientHeight + 50,
    scenario + ": long synthetic list did not create internal scrolling",
  );
  assert.ok(evidence.scroll?.reachedEnd, scenario + ": last row cannot be fully reached");
  assert.ok(
    Math.abs(measured.left - evidence.scroll.left) <= 1 &&
      Math.abs(measured.top - evidence.scroll.top) <= 1,
    scenario + ": list scroll moved the popup itself",
  );
}

async function observePermissionPopup(page, width, theme) {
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
  );

  const permissions = app.locator("metre-composer-bar metre-perm-chips");
  const trigger = permissions.getByRole("button", { name: "允许清单", exact: true });
  const currentLevel = permissions.locator('[data-chip-id="level"]');
  assert.equal((await currentLevel.textContent()).trim(), "问我", "wrong initial permission level");
  // No permission edit: open only the readonly fixture's existing inspector.
  await trigger.click();
  const popup = permissions.getByRole("dialog", { name: "允许清单", exact: true });
  await popup.waitFor({ state: "visible" });
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  assert.ok(
    await trigger.evaluate((button) => button.matches(":focus")),
    "open moved trigger focus",
  );
  await popup.locator(".pk-perm-allow__row").last().waitFor({ state: "attached" });
  const measured = await popup.evaluate((menu) => {
    const { left, right, top, bottom, width, height } = menu.getBoundingClientRect();
    return {
      left,
      right,
      top,
      bottom,
      width,
      height,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: document.documentElement.clientHeight,
      bodyScrollY: scrollY,
      boxSizing: getComputedStyle(menu).boxSizing,
      clientHeight: menu.clientHeight,
      scrollHeight: menu.scrollHeight,
      rows: menu.querySelectorAll(".pk-perm-allow__row").length,
    };
  });
  let scroll = null;
  if (phase === "candidate") {
    // Move only the real scroll container. No model, approval, add or remove action.
    scroll = await popup.evaluate((menu) => {
      const lastRow = Array.from(menu.querySelectorAll(".pk-perm-allow__row")).at(-1);
      const desired = lastRow?.querySelector(".pk-perm-allow__pattern");
      const oldBox = menu.getBoundingClientRect();
      if (!desired) {
        throw new Error("synthetic last row missing");
      }
      // Scroll just far enough to show the final list row, above add/remove controls.
      const row = desired.closest(".pk-perm-allow__row");
      menu.scrollTop = row.getBoundingClientRect().bottom - oldBox.bottom + 32;
      const newBox = menu.getBoundingClientRect();
      const rowBounds = row.getBoundingClientRect();
      return {
        reachedEnd:
          menu.scrollTop > 0 &&
          rowBounds.top >= newBox.top + menu.clientTop - 1 &&
          rowBounds.bottom <= newBox.top + menu.clientTop + menu.clientHeight + 1 &&
          desired.textContent.trim() === "fixture-read-only-24",
        left: newBox.left,
        top: newBox.top,
      };
    });
  }
  console.log(JSON.stringify({ app: candidate, helper, phase, width, theme, measured, scroll }));
  requirePopupEvidence({ mode: phase, width, measured, scroll }, width + "px/" + theme);
  await page.screenshot({
    path: path.join(out, `permission-popup-bounds-${phase}-${width}-${theme}-open.png`),
  });
  if (phase === "candidate") {
    await trigger.click();
  } else {
    // Baseline clipping can occlude the chip. Exercise the native toggle
    // without treating any other approval control as clickable.
    await trigger.press("Space");
  }
  await popup.waitFor({ state: "detached" });
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  assert.ok(await trigger.evaluate((button) => button.matches(":focus")), "focus left the trigger");
  assert.equal(
    (await currentLevel.textContent()).trim(),
    "问我",
    "permission level changed on close",
  );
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
  for (const [width, theme] of [
    [260, "day"],
    [260, "night"],
    [390, "day"],
    [390, "night"],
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
    const page = await context.newPage();
    try {
      await page.addInitScript((mode) => localStorage.setItem("pk.metre.theme.mode", mode), theme);
      await page.goto(`${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`);
      await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
      const visibleTheme = theme === "night" ? "dark" : "light";
      await page.locator(`html[data-theme="${visibleTheme}"]`).waitFor({ state: "attached" });
      await observePermissionPopup(page, width, theme);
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
      await page.screenshot({
        path: path.join(out, `permission-popup-bounds-${phase}-${width}-${theme}-closed.png`),
      });
    } catch (error) {
      await page.screenshot({
        path: path.join(out, `permission-popup-bounds-${phase}-${width}-${theme}-debug.png`),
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
