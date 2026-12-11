#!/usr/bin/env node
// Standalone Metre toolbar regression, against the existing 471 synthetic board data.
// CI only: actual Chromium layout, no settings changes or real gateway.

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

assert.equal(process.env.GITHUB_ACTIONS, "true", "composer wrapping evidence is CI-only");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const name = process.env.GITHUB_EVENT_NAME;
const candidate =
  name === "pull_request"
    ? event.pull_request?.head?.sha
    : name === "workflow_dispatch"
      ? event.inputs?.sha
      : null;
const helper = name === "workflow_dispatch" ? process.env.GITHUB_SHA : candidate;
for (const [sha, role] of [
  [candidate, "candidate"],
  [helper, "helper"],
]) {
  assert.match(sha ?? "", /^[0-9a-f]{40}$/, `composer-wrap requires an exact ${role} SHA`);
}
const file = "tools/pr-shots/metre-composer-control-wrap.mjs";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), candidate, "app checkout not the input SHA");
assert.equal(
  git("hash-object", "--no-filters", file),
  git("rev-parse", "--verify", `${helper}:${file}`),
  "composer-wrap tool not the pinned helper blob",
);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "candidate source changed after checkout",
);
assert.ok(!process.argv.includes("--skip-build"), "composer-wrap requires a fresh build");
console.log(`composer-wrap app ${candidate}; helper ${helper}; stock 471 read-only mock data`);

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
console.log("composer-wrap: building apps/metre-web...");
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

function encloses(outer, inner, pad = 1) {
  return (
    inner.width > 0 &&
    inner.height > 0 &&
    outer.x - pad <= inner.x &&
    outer.y - pad <= inner.y &&
    outer.x + outer.width + pad >= inner.x + inner.width &&
    outer.y + outer.height + pad >= inner.y + inner.height
  );
}

function sharesRow(bounds) {
  return (
    bounds.length > 0 &&
    Math.min(...bounds.map((r) => r.y + r.height)) > Math.max(...bounds.map((r) => r.y))
  );
}

function requireOneLine({ text, whiteSpace, bounds, glyphs }, bar, viewport) {
  assert.equal(whiteSpace, "nowrap", `${text}: button may line-break`);
  assert.ok(encloses(bar, bounds) && encloses(viewport, bounds), `${text}: button clipped`);
  assert.ok(glyphs.length > 0, `${text}: no rendered glyphs`);
  assert.ok(
    Math.max(...glyphs.map((r) => r.y)) - Math.min(...glyphs.map((r) => r.y)) <= 1,
    `${text}: wraps across text lines`,
  );
  assert.ok(
    glyphs.every((r) => encloses(bounds, r)),
    `${text}: glyphs outside button`,
  );
}

async function verifyPage(page, outerWidth, dockOpen) {
  const app = page.locator("metre-app");
  const layout = app.locator("metre-live-layout.live-shell");
  const panel = layout.locator(".stack-workbench");
  const composer = app.locator("metre-composer-bar");
  const bar = composer.locator(".control-bar");
  const compare = composer.getByRole("button", { name: "并排答", exact: true });
  const ask = composer.getByRole("button", { name: "问我", exact: true });
  const allow = composer.getByRole("button", { name: "允许清单", exact: true });
  const tempo = composer.locator("metre-tempo-chip .trigger");
  await panel.waitFor({ state: dockOpen ? "visible" : "hidden" });
  await compare.waitFor({ state: "visible" });
  await ask.waitFor({ state: "visible" });
  await allow.waitFor({ state: "visible" });
  assert.equal(await layout.getAttribute("split-mode"), outerWidth === 820 ? "overlay" : "dock");
  assert.ok(await compare.isDisabled(), "stock mock must not enable Compare / run a model");
  // Trial clicks do not change permissions; actionability rejects obscured controls.
  await ask.click({ trial: true });
  await allow.click({ trial: true });

  const geometry = await bar.evaluate((el) => {
    const slot = el.querySelector('slot[name="leading"]');
    const tempoHost = el.querySelector('slot[name="tempo"]')?.assignedElements()[0];
    const leading = slot.assignedElements();
    const compareButton = leading.find((item) => item.matches(".compare-trigger-btn"));
    const permissions = leading.find((item) => item.matches("metre-perm-chips"))?.shadowRoot;
    const panelOf = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
    const labeled = [
      compareButton,
      permissions.querySelector('[data-chip-id="level"]'),
      permissions.querySelector('[data-chip-id="allowlist"]'),
    ].map((button) => {
      const walk = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      const glyphs = [];
      let textNode = walk.nextNode();
      while (textNode) {
        const raw = textNode.nodeValue;
        if (raw.trim()) {
          const range = document.createRange();
          range.setStart(textNode, raw.length - raw.trimStart().length);
          range.setEnd(textNode, raw.trimEnd().length);
          glyphs.push(
            ...Array.from(range.getClientRects(), panelOf).filter(
              (r) => r.width > 0 && r.height > 0,
            ),
          );
        }
        textNode = walk.nextNode();
      }
      return {
        text: button.textContent.trim(),
        whiteSpace: getComputedStyle(button).whiteSpace,
        bounds: panelOf(button.getBoundingClientRect()),
        glyphs,
      };
    });
    const stage = el.getRootNode().host;
    const groupControls = [
      ...el.querySelectorAll(".mode-switch button"),
      compareButton,
      ...permissions.querySelectorAll(".pk-perm-chip"),
      tempoHost.shadowRoot.querySelector(".trigger"),
      el.querySelector(".control-bar-trailing .more"),
    ];
    return {
      controls: groupControls.map((button) => panelOf(button.getBoundingClientRect())),
      bar: panelOf(el.getBoundingClientRect()),
      composer: panelOf(stage.getBoundingClientRect()),
      viewport: { x: 0, y: 0, width: innerWidth, height: innerHeight },
      labeled,
    };
  });
  assert.deepEqual(
    geometry.labeled.map(({ text }) => text),
    ["并排答", "问我", "允许清单"],
  );
  for (const label of geometry.labeled) {
    requireOneLine(label, geometry.bar, geometry.viewport);
  }
  if (outerWidth === 820) {
    assert.ok(geometry.composer.width < 475, "the open overlay did not create a narrow composer");
  }
  if (outerWidth === 1440) {
    assert.ok(geometry.composer.width > 480, "the desktop composer is not a wide sample");
    assert.ok(sharesRow(geometry.controls), "the wide toolbar left its single row");
  }

  await bar.getByRole("button", { name: "Baton", exact: true }).focus();
  const focused = () =>
    page.evaluate(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
      }
      if (!active) {
        return "";
      }
      if (active.matches(".compare-trigger-btn")) {
        return "compare";
      }
      if (active.matches(".mode-seg")) {
        return active.textContent.trim();
      }
      if (active.matches(".pk-perm-chip")) {
        return active.getAttribute("data-chip-id");
      }
      if (active.matches(".trigger") && active.getRootNode().host?.matches("metre-tempo-chip")) {
        return "tempo";
      }
      if (active.matches(".control-bar-trailing .more")) {
        return "more";
      }
      return "";
    });
  const sequence = [await focused()];
  for (let count = 0; count < 12 && sequence.at(-1) !== "more"; count += 1) {
    await page.keyboard.press("Tab");
    const tag = await focused();
    if (tag) {
      sequence.push(tag);
    }
  }
  assert.deepEqual(
    sequence,
    ["Baton", "Virtuoso", "level", "allowlist", "tempo", "more"],
    "Tab order changed or a control disappeared",
  );
  await tempo.focus();
  await page.keyboard.press("Space");
  const slider = composer.locator("metre-tempo-chip").getByRole("slider");
  await slider.waitFor({ state: "visible" });
  // No choice is committed; Escape returns focus to the ordinary tempo button.
  await page.keyboard.press("Escape");
  await slider.waitFor({ state: "hidden" });
  assert.equal(await focused(), "tempo");
  console.log(
    `composer-wrap ${outerWidth}/${dockOpen ? "open" : "closed"}: labels one line, bounds and Tab order passed`,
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
  // Preserve representative stock geometry: 820 with board open in both
  // themes, and 1440 day with exactly the same controls closed then open.
  for (const [width, theme] of [
    [820, "day"],
    [820, "night"],
    [1440, "day"],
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
      if (width === 1440) {
        await verifyPage(page, width, false);
        await page.screenshot({ path: path.join(out, "composer-wrap-1440-day-closed.png") });
      }
      await page.locator("metre-topbar").getByRole("button", { name: "总谱", exact: true }).click();
      await page
        .locator("metre-ensemble-board")
        .getByText("同步接口快照", { exact: true })
        .waitFor();
      await verifyPage(page, width, true);
      assert.ok(
        !calls
          .slice(from)
          .some((method) => /^(?:chat\.send|exec\.approvals\.(?!get$)|config\.set)/.test(method)),
        "fixture attempted a send or permission mutation",
      );
      assert.ok(
        calls.slice(from).includes("exec.approvals.get"),
        "stock read-only chips were not loaded",
      );
      await page.screenshot({ path: path.join(out, `composer-wrap-${width}-${theme}-open.png`) });
    } catch (error) {
      await page.screenshot({ path: path.join(out, `composer-wrap-${width}-${theme}-debug.png`) });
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
