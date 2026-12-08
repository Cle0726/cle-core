#!/usr/bin/env node
// PR #448 (K6-W9b-WIRE): screenshots the metre-web sidebar-footer "全部会话"
// entry and the <metre-all-sessions-board> pane it opens, day + night.
//
// Why this does not use captureShots/lib.mjs or metre-web-suite.mjs:
// - lib.mjs's mock gateway serves the Control UI bundle, not apps/metre-web.
// - metre-web-suite.mjs only drives the static `?scenario=` / `?gallery=1`
//   render paths (components/metre-app-scenario.ts), which never render the
//   sidebar footer button -- that button only exists in metre-app.ts's live
//   render path, which needs a connected gateway.
// So, like 449-vparity.mjs, this script builds apps/metre-web itself, serves
// dist/metre-web under /metre/, and replaces the page's global `WebSocket`
// (main.ts's socketFactory calls `new WebSocket(url)`) with a minimal
// in-page mock that speaks just enough of transport/gateway-client.ts's
// wire protocol: `connect.challenge` event -> `connect` req -> `hello-ok`
// res, then `sessions.list` with fixed rows plus empty-but-valid replies for
// the per-thread reads (chat.history / thread.events.replay /
// thread.pending.list / thread.background.list). Every other RPC is answered
// with `ok: false`; main.ts treats those as optional (each call site catches
// and keeps its fallback state), so the shell still paints.
//
// Chromium only (repo screenshot red line). Mock data, not a real gateway:
// this is UI evidence, not a substitute for live integration testing.
//
// Usage (same --out contract as every other tools/pr-shots/*.mjs script):
//   node tools/pr-shots/448-sessions-board.mjs --out <dir>

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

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
  console.log("448-sessions-board: --skip-build, reusing existing dist/metre-web");
} else {
  console.log("448-sessions-board: building apps/metre-web...");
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

// Same shape as metre-web-suite.mjs's server: only /metre/* resolves against
// dist/metre-web. /metre/control-ui-config.json is not in the build (the
// gateway serves it), so it is stubbed here to keep main.ts's readBootstrap()
// off its 404 fallback; the mock socket ignores the resulting URL anyway.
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

const SELECTED_KEY = "agent:main:board:weekly";

// Runs in the page before any app script. Must be self-contained (no
// closure over Node-side variables): Playwright serializes the function.
function installMockGatewaySocket(selectedKey) {
  const now = Date.now();
  const sessions = [
    {
      key: selectedKey,
      label: "整理周报",
      updatedAt: now - 2_000,
      hasActiveRun: true,
      model: "gpt-5.5",
    },
    {
      key: "agent:main:board:weekly:child-1",
      label: "汇总上周的提交记录",
      parentSessionKey: selectedKey,
      updatedAt: now - 30_000,
      hasActiveRun: true,
    },
    {
      key: "agent:project:board:build",
      label: "修构建脚本",
      updatedAt: now - 5 * 60_000,
      hasActiveRun: false,
    },
    {
      key: "agent:main:board:notes",
      label: "会议纪要草稿",
      updatedAt: now - 3 * 3_600_000,
      hasActiveRun: false,
    },
    {
      key: "agent:main:board:archive",
      label: "上个月的预算表",
      updatedAt: now - 4 * 86_400_000,
      hasActiveRun: false,
    },
  ];
  // Read-only RPCs the live shell issues on connect. Shapes follow
  // transport/thread-rpc-client.ts / chat-history-client.ts's parsers; an
  // unparseable or failed reply there surfaces as the stage's generic error
  // banner, which would not be evidence of anything this PR changed.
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
          payload: { nonce: "pr-shots-448" },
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
  window.prShots448Mock = { requests };
}

const THEMES = ["day", "night"];
// Optional overrides for wrappers (e.g. vp-empty.mjs): PR_SHOTS_WIDTHS="1440,820"
// adds a -<width> suffix per shot; PR_SHOTS_PREFIX renames the "448" prefix.
// With neither set, output is exactly the original two shots per theme.
const WIDTHS = (process.env.PR_SHOTS_WIDTHS ?? "")
  .split(",")
  .map((w) => Number.parseInt(w.trim(), 10))
  .filter((w) => Number.isFinite(w) && w > 0);
const VIEWPORTS = WIDTHS.length > 0 ? WIDTHS : [1440];
const SHOT_PREFIX = process.env.PR_SHOTS_PREFIX || "448";
const VIEWPORT_HEIGHT = 900;
// Below metre-live-layout's 920px breakpoint the sidebar is an overlay
// drawer that starts open and hides the conversation; close it so the
// shots show the stage underneath (reopened via the topbar to reach the entry).
const NARROW_MAX = 919;

async function closeNarrowSidebar(page, width) {
  if (width > NARROW_MAX) {
    return;
  }
  await page.locator("metre-sidebar-panel button[aria-label='收起侧栏']").first().click();
  await page.waitForTimeout(300);
}

const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

async function captureTheme(theme, width) {
  const suffix = WIDTHS.length > 0 ? `-${width}` : "";
  const context = await browser.newContext({
    viewport: { width, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push({ theme, kind: "page", message: String(error) }));
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push({ theme, kind: "console", message: message.text() });
      }
    });
    // main.ts's bindTheme() reads the persisted day/night choice at
    // `pk.metre.theme.mode` (what the topbar toggle writes) before the OS
    // preference, so seed it explicitly rather than relying on colorScheme.
    await page.addInitScript((mode) => {
      window.localStorage.setItem("pk.metre.theme.mode", mode);
    }, theme);
    await page.addInitScript(installMockGatewaySocket, SELECTED_KEY);
    await page.goto(`${origin}/metre/?session=${encodeURIComponent(SELECTED_KEY)}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    // Live shell painted with the mock rows (sidebar tree is fed by the same
    // sessions.list payload the board reads).
    const entry = page.locator("button.sidebar-footer-all-sessions");
    await entry.waitFor({ state: "visible", timeout: 30_000 });
    await page.getByText("会议纪要草稿").first().waitFor({ state: "visible", timeout: 15_000 });
    const htmlAttrs = await page.evaluate(() =>
      Object.fromEntries([...document.documentElement.attributes].map((a) => [a.name, a.value])),
    );
    notes.push({ theme, htmlAttrs });
    const expectedTheme = theme === "night" ? "dark" : "light";
    if (htmlAttrs["data-theme"] !== expectedTheme) {
      errors.push({
        theme,
        kind: "assert",
        message: `<html data-theme=${htmlAttrs["data-theme"]}>, expected ${expectedTheme}`,
      });
    }
    await closeNarrowSidebar(page, width);
    await page.screenshot({
      path: path.join(out, `${SHOT_PREFIX}-sidebar-entry-${theme}${suffix}.png`),
      timeout: 30_000,
    });
    console.log("captured", `${SHOT_PREFIX}-sidebar-entry-${theme}${suffix}.png`);

    if (width <= NARROW_MAX) {
      await page.locator("metre-topbar button[aria-label='切换侧边栏']").click();
      await entry.waitFor({ state: "visible", timeout: 15_000 });
    }
    await entry.click();
    const board = page.locator("metre-all-sessions-board");
    await board.waitFor({ state: "visible", timeout: 15_000 });
    await board.locator(".row").first().waitFor({ state: "visible", timeout: 15_000 });
    const pressed = await entry.getAttribute("aria-pressed");
    if (pressed !== "true") {
      errors.push({ theme, kind: "assert", message: `entry aria-pressed=${pressed} after open` });
    }
    // Narrow: the board sheet now covers the drawer (and its close), so this is
    // the state a user actually sees; no forced clicks.
    await page.screenshot({
      path: path.join(out, `${SHOT_PREFIX}-sessions-board-${theme}${suffix}.png`),
      timeout: 30_000,
    });
    console.log("captured", `${SHOT_PREFIX}-sessions-board-${theme}${suffix}.png`);

    const requests = await page.evaluate(() => window.prShots448Mock?.requests ?? []);
    notes.push({ theme, requests });
  } finally {
    await context.close();
  }
}

try {
  for (const theme of THEMES) {
    for (const width of VIEWPORTS) {
      await captureTheme(theme, width);
    }
  }
} finally {
  await browser.close();
  server.close();
}

const reportPath = path.join(out, "report.json");
fs.writeFileSync(
  reportPath,
  JSON.stringify({ themes: THEMES, widths: VIEWPORTS, errors, notes }, null, 2),
);
if (errors.length > 0) {
  console.error(`${errors.length} error(s) -- see ${reportPath}`);
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
