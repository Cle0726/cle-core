#!/usr/bin/env node
// cle-core#632: screenshots the live score pane (<metre-ensemble-board>) with
// two pending items, day + night, and checks its "等你" card.
//
// main.ts's projectBoardStateToEnsembleModel used to read
// `state.pendingCount`, which BoardControllerState does not have, so the live
// board showed "待处理 undefined" and never lit "待答". #632 reads
// `state.snapshot.pending.length` instead. The ?scenario= fixtures build the
// board model directly and never pass through that projection, so only the
// live path (connected gateway) can show the fix.
//
// Like 448-sessions-board.mjs: builds apps/metre-web, serves dist/metre-web
// under /metre/, and swaps the page's global WebSocket for an in-page mock
// gateway (connect.challenge -> connect -> hello-ok, sessions.list, empty
// per-thread reads) that also answers `metre.board.snapshot` with three
// voices and two pending items. Every other RPC gets `ok: false`.
//
// Fails unless the badge reads "待处理 2" with .has-pending and the stat
// card shows "待答". Run against main to get the before shot (it fails there,
// the PNGs are still written).
//
// Chromium only (repo screenshot red line). Mock data, not a real gateway.
//
// Usage: node tools/pr-shots/kx8-632-board-pending.mjs --out <dir> [--skip-build]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const NAME = "kx8-632-board-pending";
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
if (process.argv.includes("--skip-build") && fs.existsSync(path.join(distRoot, "index.html"))) {
  console.log(`${NAME}: --skip-build, reusing existing dist/metre-web`);
} else {
  console.log(`${NAME}: building apps/metre-web...`);
  execFileSync(
    process.execPath,
    [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
    { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
  );
}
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

// Same static server as 448-sessions-board.mjs.
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (url.pathname === "/metre/control-ui-config.json") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ basePath: "/metre", metreWebEnabled: true }));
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
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;

const SELECTED_KEY = "agent:main:metre:release-notes";

// Runs in the page before any app script. Must be self-contained (no
// closure over Node-side variables): Playwright serializes the function.
function installMockGatewaySocket(selectedKey) {
  const now = Date.now();
  const childA = `${selectedKey}:child-a`;
  const childB = `${selectedKey}:child-b`;
  const sessions = [
    { key: selectedKey, label: "整理发布说明", updatedAt: now - 2_000, hasActiveRun: true },
    {
      key: childA,
      label: "核对改动清单",
      parentSessionKey: selectedKey,
      updatedAt: now - 20_000,
      hasActiveRun: false,
    },
    {
      key: childB,
      label: "起草升级提示",
      parentSessionKey: selectedKey,
      updatedAt: now - 40_000,
      hasActiveRun: false,
    },
  ];
  const voice = (threadId, title, mark, extra) => ({
    threadId,
    parentThreadId: threadId === selectedKey ? null : selectedKey,
    title,
    model: null,
    external: false,
    provider: null,
    mark,
    status: null,
    doing: mark === "run",
    startedAt: now - 5 * 60_000,
    endedAt: null,
    requestAt: null,
    lastActiveAt: now - 10_000,
    doingText: null,
    failReason: null,
    ...extra,
  });
  // Shape follows transport/metre-board-client.ts's parseMetreBoardSnapshot.
  const snapshot = {
    generatedAt: now,
    rawCount: 3,
    lastSequence: 12,
    startedAt: now - 5 * 60_000,
    phase: "wait",
    counts: { total: 3, running: 1, done: 0, failed: 0, waiting: 2, returned: 0 },
    voices: [
      voice(selectedKey, "整理发布说明", "run"),
      voice(childA, "核对改动清单", "wait", { requestAt: now - 30_000 }),
      voice(childB, "起草升级提示", "wait", { requestAt: now - 50_000 }),
    ],
    pending: [
      {
        id: "pending-a",
        threadId: childA,
        source: "approval",
        summary: "要运行 git log",
        createdAt: now - 30_000,
      },
      {
        id: "pending-b",
        threadId: childB,
        source: "user_question",
        summary: "升级提示要不要写版本号",
        createdAt: now - 50_000,
      },
    ],
    plan: [],
    changes: [],
    measures: [],
    errors: [],
    infraErrors: [],
  };
  const responses = {
    "sessions.list": () => ({ sessions }),
    "chat.history": (params) => ({ sessionKey: params?.sessionKey ?? selectedKey, messages: [] }),
    "thread.events.replay": (params) => ({
      threadId: params?.threadId ?? selectedKey,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
      synchronized: true,
    }),
    "thread.pending.list": (params) => ({ threadId: params?.threadId ?? selectedKey, pending: [] }),
    "thread.background.list": (params) => ({ threadId: params?.threadId ?? selectedKey, jobs: [] }),
    "metre.board.snapshot": () => snapshot,
  };
  const requests = [];

  class MockGatewaySocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      setTimeout(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
        this.push({
          type: "event",
          event: "connect.challenge",
          payload: { nonce: "pr-shots-632" },
        });
      }, 0);
    }

    push(frame) {
      setTimeout(() => {
        if (this.readyState === 1) {
          this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
        }
      }, 0);
    }

    send(raw) {
      const frame = JSON.parse(String(raw));
      if (frame?.type !== "req") {
        return;
      }
      requests.push(frame.method);
      if (frame.method === "connect") {
        this.push({
          type: "res",
          id: frame.id,
          ok: true,
          payload: { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } },
        });
        return;
      }
      if (Object.hasOwn(responses, frame.method)) {
        this.push({
          type: "res",
          id: frame.id,
          ok: true,
          payload: responses[frame.method](frame.params),
        });
        return;
      }
      this.push({
        type: "res",
        id: frame.id,
        ok: false,
        error: { code: "unavailable", message: `pr-shots mock: ${frame.method} not stubbed` },
      });
    }

    close() {
      if (this.readyState === 3) {
        return;
      }
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
  }

  window.WebSocket = MockGatewaySocket;
  window.prShots632Mock = { requests };
}

const THEMES = ["day", "night"];
const VIEWPORT = { width: 1440, height: 900 };
const EXPECTED_BADGE = "待处理 2";

const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

async function captureTheme(theme) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push({ theme, kind: "page", message: String(error) }));
    await page.addInitScript((mode) => {
      window.localStorage.setItem("pk.metre.theme.mode", mode);
    }, theme);
    await page.addInitScript(installMockGatewaySocket, SELECTED_KEY);
    await page.goto(`${origin}/metre/?session=${encodeURIComponent(SELECTED_KEY)}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    const scoreButton = page.locator("button.pane-button", { hasText: "总谱" });
    await scoreButton.waitFor({ state: "visible", timeout: 30_000 });
    await page.waitForFunction(
      () => window.prShots632Mock?.requests.includes("metre.board.snapshot"),
      null,
      {
        timeout: 15_000,
      },
    );
    await scoreButton.click();
    const badge = page.locator("metre-ensemble-board .pending-badge");
    await badge.waitFor({ state: "visible", timeout: 15_000 });
    // The board paints "待处理 0" while loading; give the snapshot time to land.
    let settled = false;
    for (let i = 0; i < 40 && !settled; i += 1) {
      settled = (await badge.textContent())?.replace(/\s+/g, " ").trim() === EXPECTED_BADGE;
      if (!settled) {
        await page.waitForTimeout(250);
      }
    }
    const badgeText = (await badge.textContent())?.replace(/\s+/g, " ").trim() ?? "";
    const badgeClass = (await badge.getAttribute("class")) ?? "";
    const cues = await page.locator('metre-ensemble-board [data-section="cues"]').count();
    const waitingLit =
      (await page.locator("metre-ensemble-board").getByText("待答", { exact: true }).count()) > 0;
    notes.push({ theme, settled, badgeText, badgeClass, cues, waitingLit });
    if (badgeText !== EXPECTED_BADGE) {
      errors.push({
        theme,
        kind: "assert",
        message: `badge "${badgeText}", expected "${EXPECTED_BADGE}"`,
      });
    }
    if (!badgeClass.split(/\s+/).includes("has-pending")) {
      errors.push({
        theme,
        kind: "assert",
        message: `badge class "${badgeClass}" lacks has-pending`,
      });
    }
    if (!waitingLit) {
      errors.push({ theme, kind: "assert", message: "stat card does not show 待答" });
    }
    const file = `${NAME}-${theme}.png`;
    await page.screenshot({ path: path.join(out, file), timeout: 30_000 });
    console.log("captured", file, JSON.stringify({ badgeText, badgeClass }));
    notes.push({
      theme,
      requests: await page.evaluate(() => window.prShots632Mock?.requests ?? []),
    });
  } finally {
    await context.close();
  }
}

try {
  for (const theme of THEMES) {
    await captureTheme(theme);
  }
} finally {
  await browser.close();
  server.close();
}

const reportPath = path.join(out, "report.json");
fs.writeFileSync(reportPath, JSON.stringify({ themes: THEMES, errors, notes }, null, 2));
if (errors.length > 0) {
  for (const error of errors) {
    console.error(`[${error.theme}] ${error.kind}: ${error.message}`);
  }
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
