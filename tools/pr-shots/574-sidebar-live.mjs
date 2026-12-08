#!/usr/bin/env node
// #574 (N17) return fix: sidebar management captured in the LIVE metre-web shell
// (same drawing as 448-sessions-board.mjs: built dist/metre-web + an in-page mock
// gateway WebSocket), not the bare gallery. Per theme x viewport (1440 / 820):
//   574-live-hover-*          row hovered: pin / archive / rename
//   574-live-hover-archived-* archived row hovered: adds delete
//   574-live-rename-after-*   after the rename prompt was accepted
//   574-live-delete-*         after the delete confirm was shown (dismissed)
//   574-live-pinned-*         pinned group with its title above the rest
// Rename / delete use native window.prompt / window.confirm (no in-page editor
// exists); native dialogs are not in a page screenshot, so their type and text
// are asserted and written to report-574-live.json.
// Also asserts: no duplicate "筛选" nav entry, 5 status pills on one row, and a
// "置顶" title above the pinned list.
//
// KNOWN BLOCKER (pre-existing on main 35afbbb9, reproduces with 448-sessions-board.mjs):
// main.ts bootstrap() throws "Cannot access 'paint' before initialization" (setActiveThread
// emits before `paint` exists) and then recurses paint -> setLocked -> onChange. The live shell
// never connects, so this script cannot run until that is fixed outside #574. The DOM facts it
// asserts are covered meanwhile by the gallery path (574-sidebar-mgmt.mjs) + sidebar unit tests.
//
// Usage: node tools/pr-shots/574-sidebar-live.mjs --out <dir> [--skip-build]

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
const distRoot = path.join(repoRoot, "dist", "metre-web");
const skipBuild = process.argv.includes("--skip-build");
if (!(skipBuild && fs.existsSync(path.join(distRoot, "index.html")))) {
  console.log("574-sidebar-live: building apps/metre-web...");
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
// Same shape as 448: only /metre/* resolves against dist/metre-web.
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

const SELECTED_KEY = "agent:main:live:weekly";

// Runs in the page before any app script; self-contained (Playwright serializes
// it). Mutations flip the in-page row flags so a refresh reflects them; native
// prompt/confirm are recorded into window.prShots574.dialogs and auto-answered.
function installMockGatewaySocket(selectedKey) {
  const now = Date.now();
  const active = [
    { key: selectedKey, label: "整理周报", updatedAt: now - 2_000, pinned: true },
    { key: "agent:main:live:build", label: "修构建脚本", updatedAt: now - 5 * 60_000 },
    { key: "agent:main:live:notes", label: "会议纪要草稿", updatedAt: now - 3 * 3_600_000 },
    {
      key: "agent:main:live:old",
      label: "一个标题特别特别长的历史会话用来检查窄屏下标题宽度",
      updatedAt: now - 4 * 86_400_000,
    },
  ];
  const archivedRows = [
    { key: "agent:main:live:budget", label: "上个月的预算表", updatedAt: now - 9 * 86_400_000 },
  ];
  const calls = [];
  const dialogs = [];
  window.prompt = (message, def) => {
    dialogs.push({ type: "prompt", message, default: def });
    return "已重命名的会话";
  };
  window.confirm = (message) => {
    dialogs.push({ type: "confirm", message });
    return false;
  };
  const responses = {
    "sessions.list": (params) => ({ sessions: params?.archived === true ? archivedRows : active }),
    "sessions.patch": (params) => {
      const row = [...active, ...archivedRows].find((r) => r.key === params?.key);
      if (row && typeof params.label === "string") {
        row.label = params.label;
      }
      return { ok: true, key: params?.key };
    },
    "sessions.delete": (params) => ({ ok: true, key: params?.key }),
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
          payload: { nonce: "pr-shots-574" },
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
      calls.push({ method: frame.method, params: frame.params });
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
      if (this.readyState !== 3) {
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
      }
    }
  }
  window.WebSocket = MockGatewaySocket;
  window.prShots574 = { calls, dialogs };
}

const THEMES = ["day", "night"];
const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "820", width: 820, height: 900 },
];
const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

function assert(cond, theme, vp, message) {
  if (!cond) {
    errors.push({ theme, viewport: vp, kind: "assert", message });
  }
}

async function capture(theme, vp) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  const tag = `${theme}-${vp.name}`;
  try {
    const page = await context.newPage();
    page.on("pageerror", (e) =>
      errors.push({ theme, viewport: vp.name, kind: "page", message: String(e) }),
    );
    page.on("console", (m) => {
      if (m.type() === "error") {
        errors.push({ theme, viewport: vp.name, kind: "console", message: m.text() });
      }
    });
    await page.addInitScript((mode) => {
      window.localStorage.setItem("pk.metre.theme.mode", mode);
    }, theme);
    await page.addInitScript(installMockGatewaySocket, SELECTED_KEY);
    // No ?session=: main.ts calls setActiveThread(selectedKey) before `paint` is
    // initialised (pre-existing TDZ on main, reproduces with 448 too), which throws
    // when the URL carries a session. The rows still render without it.
    await page.goto(`${origin}/metre/`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    const panel = page.locator("metre-sidebar-panel").first();
    await panel.locator(".row").first().waitFor({ state: "visible", timeout: 30_000 });
    await page.getByText("修构建脚本").first().waitFor({ state: "visible", timeout: 15_000 });

    // 1. no duplicate "筛选" nav entry (the search box already filters)
    const navTexts = await panel.locator(".nav-item").allInnerTexts();
    assert(
      !navTexts.some((t) => t.includes("筛选")),
      theme,
      vp.name,
      `nav still has 筛选: ${JSON.stringify(navTexts)}`,
    );

    // 2. five status pills on a single row
    const pillTops = await panel
      .locator(".status-pill")
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    assert(
      pillTops.length === 5,
      theme,
      vp.name,
      `expected 5 status pills, got ${pillTops.length}`,
    );
    assert(
      new Set(pillTops).size === 1,
      theme,
      vp.name,
      `status pills wrap: tops=${JSON.stringify(pillTops)}`,
    );

    // 3. a "置顶" title directly above the pinned list
    const pinnedOk = await panel.evaluate((root) => {
      const sr = root.shadowRoot ?? root;
      const list = sr.querySelector('[data-group="pinned"]');
      const label = list?.previousElementSibling;
      return Boolean(
        label?.classList.contains("day-label") && label.textContent?.trim() === "置顶",
      );
    });
    assert(pinnedOk, theme, vp.name, "missing 置顶 label above pinned list");
    await page.screenshot({ path: path.join(out, `574-live-pinned-${tag}.png`), timeout: 30_000 });

    // hover an active row: pin / archive / rename, and NO delete
    const buildRow = panel.locator(".row", { hasText: "修构建脚本" }).first();
    await buildRow.hover();
    const activeActions = await buildRow
      .locator(".action-btn")
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    assert(
      !activeActions.includes("删除"),
      theme,
      vp.name,
      `active row shows delete: ${JSON.stringify(activeActions)}`,
    );
    await page.screenshot({ path: path.join(out, `574-live-hover-${tag}.png`), timeout: 30_000 });

    // rename: native prompt is asserted, then the patch carries the new label
    await buildRow.getByRole("button", { name: "重命名" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(out, `574-live-rename-after-${tag}.png`),
      timeout: 30_000,
    });

    // expand archived group; delete exists only there
    await panel.getByRole("button", { name: /已归档/ }).click();
    const archivedRow = panel.locator(".row", { hasText: "上个月的预算表" }).first();
    await archivedRow.waitFor({ state: "visible", timeout: 10_000 });
    await archivedRow.hover();
    const archivedActions = await archivedRow
      .locator(".action-btn")
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    assert(
      archivedActions.includes("删除"),
      theme,
      vp.name,
      `archived row lacks delete: ${JSON.stringify(archivedActions)}`,
    );
    await page.screenshot({
      path: path.join(out, `574-live-hover-archived-${tag}.png`),
      timeout: 30_000,
    });

    await archivedRow.getByRole("button", { name: "删除" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `574-live-delete-${tag}.png`), timeout: 30_000 });

    const mock = await page.evaluate(() => window.prShots574);
    const dialogTypes = mock.dialogs.map((d) => d.type);
    assert(dialogTypes.includes("prompt"), theme, vp.name, "rename did not open a prompt");
    assert(dialogTypes.includes("confirm"), theme, vp.name, "delete did not open a confirm");
    const patch = mock.calls.find(
      (c) => c.method === "sessions.patch" && typeof c.params?.label === "string",
    );
    assert(
      patch?.params?.label === "已重命名的会话",
      theme,
      vp.name,
      `rename patch missing: ${JSON.stringify(patch)}`,
    );
    assert(
      !mock.calls.some((c) => c.method === "sessions.delete"),
      theme,
      vp.name,
      "delete fired although confirm was dismissed",
    );
    notes.push({ tag, navTexts, pillTops, activeActions, archivedActions, dialogs: mock.dialogs });
    console.log("captured", tag);
  } finally {
    await context.close();
  }
}

try {
  for (const theme of THEMES) {
    for (const vp of VIEWPORTS) {
      await capture(theme, vp);
    }
  }
} finally {
  await browser.close();
  server.close();
}

const reportPath = path.join(out, "report-574-live.json");
fs.writeFileSync(reportPath, JSON.stringify({ errors, notes }, null, 2));
if (errors.length > 0) {
  console.error(`${errors.length} error(s) -- see ${reportPath}`);
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
