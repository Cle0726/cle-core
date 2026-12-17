#!/usr/bin/env node
// cle-core#411 follow-up ①: screenshots the live score pane (<metre-ensemble-board>)
// when the very first metre.board.snapshot read fails (no earlier snapshot to
// fall back on). BoardController keeps status=error; the projected
// EnsembleBoardModel must render the existing .inline-error style with the
// fixed "读取失败" copy instead of the misleading empty "当前没有活跃声部" board.
//
// Like 448-sessions-board.mjs / kx8-632-board-pending.mjs: builds
// apps/metre-web, serves dist/metre-web under /metre/, and swaps the page's
// global WebSocket for an in-page mock gateway. Here metre.board.snapshot is
// the only stub that answers ok:false; every other read is normal. Captures
// 1440x900 and 820x1180 in day + night themes.
//
// Fails unless the parts card shows role=alert "读取失败" and does NOT show
// the empty-voice placeholder. Run against main/#411 to get the before shot
// (it fails there; the PNGs are still written).
//
// Chromium only (repo screenshot red line). Mock data, not a real gateway.
//
// Usage: node tools/pr-shots/kx8-board-error-pane.mjs --out <dir> [--skip-build]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const NAME = "kx8-board-error-pane";
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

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

const SELECTED_KEY = "agent:main:metre:error-pane";

// Runs in the page before any app script. Must be self-contained (no
// closure over Node-side variables): Playwright serializes the function.
function installMockGatewaySocket(selectedKey) {
  const now = Date.now();
  const sessions = [
    { key: selectedKey, label: "整理发布说明", updatedAt: now - 2_000, hasActiveRun: false },
  ];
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
          payload: { nonce: "pr-shots-board-error-pane" },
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
      if (frame.method === "metre.board.snapshot") {
        this.push({
          type: "res",
          id: frame.id,
          ok: false,
          error: { code: "UNAVAILABLE", message: "pr-shots mock: first board read failed" },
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
  window.prShotsBoardErrorMock = { requests };
}

const CASES = [
  { name: "1440-day", theme: "day", viewport: { width: 1440, height: 900 } },
  { name: "1440-night", theme: "night", viewport: { width: 1440, height: 900 } },
  { name: "820-day", theme: "day", viewport: { width: 820, height: 1180 } },
  { name: "820-night", theme: "night", viewport: { width: 820, height: 1180 } },
];

const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

async function capture({ name, theme, viewport }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push({ name, kind: "page", message: String(error) }));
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
      () => window.prShotsBoardErrorMock?.requests.includes("metre.board.snapshot"),
      null,
      { timeout: 15_000 },
    );
    // DOM click rather than mouse click: at 820px the narrow-layout sidebar
    // drawer can overlap the topbar button and intercept pointer events.
    await scoreButton.evaluate((button) => button.click());
    const parts = page.locator('metre-ensemble-board [data-section="parts"]');
    await parts.waitFor({ state: "visible", timeout: 15_000 });
    const alert = parts.locator('.inline-error[role="alert"]');
    let settled = false;
    for (let i = 0; i < 40 && !settled; i += 1) {
      settled = (await alert.count()) > 0 && (await alert.textContent())?.includes("读取失败");
      if (!settled) {
        await page.waitForTimeout(250);
      }
    }
    const partsText = ((await parts.textContent()) ?? "").replace(/\s+/g, " ").trim();
    const alertText = (await alert.count()) ? ((await alert.textContent()) ?? "").trim() : "";
    notes.push({ name, theme, viewport, settled, alertText, partsText });
    if (!settled) {
      errors.push({
        name,
        kind: "assert",
        message: `parts card has no role=alert "读取失败": ${partsText}`,
      });
    }
    if (partsText.includes("当前没有活跃声部")) {
      errors.push({
        name,
        kind: "assert",
        message: "parts card still shows the empty-voice state",
      });
    }
    const file = `${NAME}-${name}.png`;
    await page.screenshot({ path: path.join(out, file), timeout: 30_000 });
    console.log("captured", file, JSON.stringify({ alertText, partsText }));
  } finally {
    await context.close();
  }
}

try {
  for (const testCase of CASES) {
    await capture(testCase);
  }
} finally {
  await browser.close();
  server.close();
}

const reportPath = path.join(out, "report.json");
fs.writeFileSync(reportPath, JSON.stringify({ cases: CASES, errors, notes }, null, 2));
if (errors.length > 0) {
  for (const error of errors) {
    console.error(`[${error.name}] ${error.kind}: ${error.message}`);
  }
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
