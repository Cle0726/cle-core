#!/usr/bin/env node
// PR #391 (W11 切回经典版): screenshots the two ways back to the classic UI on
// the live shell -- the settings panel's 回退旧版界面 row (opened from the
// sidebar footer gear; the dead 启用新版界面 toggle must be gone) and the topbar
// 切回经典版 button -- and clicks each, asserting a whole-page navigation to
// /?mode=metre&session=<selected key>. Day/night × 1440/1024/920/820.
//
// Same harness as w5-composer-live.mjs: builds apps/metre-web, serves
// dist/metre-web under /metre/, and replaces the page's WebSocket with a
// minimal in-page gateway mock; "/" (the classic UI, not in this build) is
// answered with a stub page so the navigation can be recorded.
// metre-web is a standalone bundle: no ui/injections scripts are loaded.
//
// Chromium only. Mock data, not a real gateway: UI evidence only.
//
// Usage: node tools/pr-shots/391-classic-switch.mjs --out <dir> [--skip-build]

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
  console.log("391-classic-switch: --skip-build, reusing existing dist/metre-web");
} else {
  console.log("391-classic-switch: building apps/metre-web...");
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
      hasActiveRun: true,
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
    "pinkie.guard.metreStatus": () => ({ locked: false, unlocked: true }),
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
          payload: { nonce: "pr-shots-391" },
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
  window.prShots391Mock = { requests };
}

const THEMES = ["day", "night"];
const WIDTHS = [1440, 1024, 920, 820];
const VIEWPORT_HEIGHT = 900;
// Below metre-live-layout's 920px breakpoint the sidebar is an overlay drawer
// that starts open over the stage.
const NARROW_BREAKPOINT = 920;
const EXPECTED_CLASSIC_URL = `/?mode=metre&session=${encodeURIComponent(SELECTED_KEY)}`;

const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

async function openLiveShell(context, tag) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push({ tag, kind: "page", message: String(error) }));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push({ tag, kind: "console", message: message.text() });
    }
  });
  // The classic Control UI is not part of this build; answer "/" with a stub so
  // the switch's whole-page navigation lands somewhere and can be recorded.
  const classicHits = [];
  await page.route(
    (url) => url.pathname === "/",
    (route) => {
      const url = new URL(route.request().url());
      classicHits.push(url.pathname + url.search);
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>classic</title>",
      });
    },
  );
  await page.goto(`${origin}/metre/?session=${encodeURIComponent(SELECTED_KEY)}`, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.getByText("修构建脚本").first().waitFor({ state: "visible", timeout: 30_000 });
  return { page, classicHits };
}

async function expectClassicNavigation(page, classicHits, tag, via) {
  await page.waitForURL((url) => url.pathname === "/", { timeout: 15_000 }).catch(() => {});
  const hit = classicHits.at(-1) ?? null;
  if (hit !== EXPECTED_CLASSIC_URL) {
    errors.push({
      tag,
      kind: "assert",
      message: `${via}: navigated to ${hit}, expected ${EXPECTED_CLASSIC_URL}`,
    });
  }
  notes.push({ tag, via, navigatedTo: hit });
}

async function capture(theme, width) {
  const tag = `${theme}-${width}`;
  const context = await browser.newContext({
    viewport: { width, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  await context.addInitScript((mode) => {
    window.localStorage.setItem("pk.metre.theme.mode", mode);
  }, theme);
  await context.addInitScript(installMockGatewaySocket, SELECTED_KEY);
  const shot = async (page, kind) => {
    const name = `391-${kind}-${tag}.png`;
    await page.screenshot({ path: path.join(out, name), timeout: 30_000 });
    console.log("captured", name);
  };
  try {
    // 1. Settings panel (opened from the sidebar footer gear): the revert row.
    {
      const { page, classicHits } = await openLiveShell(context, tag);
      await page.locator("metre-sidebar-panel button[aria-label='设置']").first().click();
      const revert = page.locator("metre-settings-panel button.revert-link");
      await revert.waitFor({ state: "visible", timeout: 15_000 });
      if ((await page.getByText("启用新版界面（灰度）").count()) > 0) {
        errors.push({ tag, kind: "assert", message: "dead 启用新版界面 toggle still rendered" });
      }
      await shot(page, "settings-revert");
      await revert.click();
      await expectClassicNavigation(page, classicHits, tag, "settings 回退旧版界面");
      await page.close();
    }
    // 2. Topbar 切回经典版.
    {
      const { page, classicHits } = await openLiveShell(context, tag);
      if (width < NARROW_BREAKPOINT) {
        const close = page.locator("metre-sidebar-panel button[aria-label='收起侧栏']").first();
        if (await close.isVisible()) {
          await close.click();
        }
      }
      const classic = page.locator("metre-topbar button.classic-switch");
      await classic.waitFor({ state: "visible", timeout: 15_000 });
      // The old merge preserved all buttons but pushed the last actions
      // off-screen when both side panels were docked with three active runs.
      if (width === 920 || width === 1024) {
        const workbench = page.locator("metre-topbar").getByRole("button", { name: "工作台" });
        if ((await workbench.getAttribute("aria-pressed")) !== "true") {
          await workbench.click();
        }
        await page.locator('metre-live-layout[split-mode="dock"][sidebar-open][workbench-open]').waitFor();
        await page.locator("metre-topbar").getByRole("button", { name: "在跑 3" }).waitFor();
        const clipped = await page.locator("metre-topbar").evaluate((bar) => {
          const box = bar.getBoundingClientRect();
          return Array.from(bar.shadowRoot.querySelectorAll("button"))
            .filter((button) => {
              const rect = button.getBoundingClientRect();
              const hit = bar.shadowRoot.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              return rect.left < box.left || rect.right > box.right || !button.contains(hit);
            })
            .map((button) => button.ariaLabel || button.textContent.trim());
        });
        if (clipped.length > 0) {
          errors.push({ tag, kind: "assert", message: "offscreen topbar buttons: " + clipped.join(", ") });
        }
      }
      await shot(page, "topbar-classic");
      await classic.click();
      await expectClassicNavigation(page, classicHits, tag, "topbar 切回经典版");
      await page.close();
    }
  } finally {
    await context.close();
  }
}

try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      await capture(theme, width);
    }
  }
} finally {
  await browser.close();
  server.close();
}

const reportPath = path.join(out, "report.json");
fs.writeFileSync(
  reportPath,
  JSON.stringify({ themes: THEMES, widths: WIDTHS, errors, notes }, null, 2),
);
if (errors.length > 0) {
  console.error(`${errors.length} error(s) -- see ${reportPath}`);
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
