#!/usr/bin/env node
// PR #420 (T2 shortcut gaps): screenshots the live shell after real key
// presses -- Ctrl+F opens the in-thread find bar (query typed, match count
// shown), "?" opens the cheat sheet with the new Ctrl/Cmd+F row, and Ctrl+N
// clears the selected session -- day/night x 1440/820.
//
// Same harness as 448-sessions-board.mjs / w5-composer-live.mjs: builds
// apps/metre-web, serves dist/metre-web under /metre/, and replaces the
// page's WebSocket with a minimal in-page gateway mock. chat.history returns
// a short fixed transcript so the find bar has something to match.
// metre-web is a standalone bundle: no ui/injections scripts are loaded.
//
// Chromium only. Mock data, not a real gateway: UI evidence only.
//
// Usage: node tools/pr-shots/420-find-shortcuts.mjs --out <dir> [--skip-build]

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
  console.log("420-find-shortcuts: --skip-build, reusing existing dist/metre-web");
} else {
  console.log("420-find-shortcuts: building apps/metre-web...");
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
    "chat.history": (params) => ({
      sessionKey: params?.sessionKey ?? selectedKey,
      messages: [
        { role: "user", content: "帮我把这周的总谱整理成周报", timestamp: now - 600_000 },
        {
          role: "assistant",
          content: "好的。总谱里第二声部本周有三处改动，我先列出来再写摘要。",
          timestamp: now - 590_000,
        },
        { role: "user", content: "第三节的数字也核一下", timestamp: now - 300_000 },
        { role: "assistant", content: "已核对第三节，数字与总谱一致。", timestamp: now - 290_000 },
      ],
    }),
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
          payload: { nonce: "pr-shots-420" },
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
  window.prShots420Mock = { requests };
}

const THEMES = ["day", "night"];
const WIDTHS = [1440, 820];
const VIEWPORT_HEIGHT = 900;
// Below metre-live-layout's 920px breakpoint the sidebar is an overlay drawer
// that starts open over the stage; close it so the thread is visible.
const NARROW_BREAKPOINT = 920;
const QUERY = "总谱";
const TRANSCRIPT_PROBE = "总谱里第二声部";

const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

// Shortcuts are ignored inside typing controls (that is part of what #420
// fixes), so drop focus -- through shadow roots -- before each key press.
async function blurActive(page) {
  await page.evaluate(() => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    el?.blur?.();
  });
}

async function pollText(locator, test, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let text = "";
  while (Date.now() < deadline) {
    text = ((await locator.textContent()) ?? "").trim();
    if (test(text)) {
      break;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
  }
  return text;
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
  const shot = async (page, kind) => {
    const name = `420-${kind}-${tag}.png`;
    await page.screenshot({ path: path.join(out, name), timeout: 30_000 });
    console.log("captured", name);
  };
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push({ tag, kind: "page", message: String(error) }));
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push({ tag, kind: "console", message: message.text() });
      }
    });
    await page.addInitScript((mode) => {
      window.localStorage.setItem("pk.metre.theme.mode", mode);
    }, theme);
    await page.addInitScript(installMockGatewaySocket, SELECTED_KEY);
    await page.goto(`${origin}/metre/?session=${encodeURIComponent(SELECTED_KEY)}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.getByText("修构建脚本").first().waitFor({ state: "visible", timeout: 30_000 });
    if (width < NARROW_BREAKPOINT) {
      const close = page.locator("metre-sidebar-panel button[aria-label='收起侧栏']").first();
      if (await close.isVisible()) {
        await close.click();
      }
    }
    const transcript = page.getByText(TRANSCRIPT_PROBE).first();
    await transcript.waitFor({ state: "visible", timeout: 15_000 });

    // 1. Ctrl+F -> find bar; type the query and wait for a numeric match count.
    await blurActive(page);
    await page.keyboard.press("Control+f");
    const findInput = page.locator("metre-find-bar input.find-input");
    await findInput.waitFor({ state: "visible", timeout: 15_000 });
    await findInput.fill(QUERY);
    const countText = await pollText(
      page.locator("metre-find-bar .find-count"),
      (text) => /\d/.test(text),
      10_000,
    );
    const hits = await page.locator("metre-find-bar .find-bar").evaluate((bar) => {
      const bottom = bar.getBoundingClientRect().bottom;
      return ["metre-find-current", "metre-find"].map((key) => {
        const ranges = [...(CSS.highlights.get(key) ?? [])];
        return ranges.map((range) => {
          const {
            top,
            bottom: end,
            left,
            right,
            width: matchWidth,
            height,
          } = range.getBoundingClientRect();
          return (
            matchWidth > 0 &&
            height > 0 &&
            top >= bottom &&
            end <= window.innerHeight &&
            left >= 0 &&
            right <= window.innerWidth
          );
        });
      });
    });
    console.log("find visibility", tag, countText, JSON.stringify(hits));
    if (
      countText !== "1/3" ||
      hits[0].length !== 1 ||
      hits[1].length !== 2 ||
      !hits.flat().every(Boolean)
    ) {
      errors.push({
        tag,
        kind: "assert",
        message: `find highlights obscured or missing: ${countText} ${JSON.stringify(hits)}`,
      });
    }
    await shot(page, "find-bar");

    // 2. Esc closes it; "?" outside any typing control opens the cheat sheet.
    await findInput.press("Escape");
    await page.locator("metre-find-bar").waitFor({ state: "detached", timeout: 10_000 });
    await blurActive(page);
    await page.keyboard.press("?");
    const row = page.getByText("在会话中查找", { exact: true }).first();
    await row.waitFor({ state: "visible", timeout: 10_000 });
    await shot(page, "shortcuts-help");
    await page.keyboard.press("Escape");
    await row.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {
      errors.push({ tag, kind: "assert", message: "cheat sheet did not close on Esc" });
    });

    // 3. Ctrl+N -> new session: selection cleared, transcript gone.
    await blurActive(page);
    await page.keyboard.press("Control+n");
    await transcript.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {
      errors.push({ tag, kind: "assert", message: "transcript still visible after Ctrl+N" });
    });
    await shot(page, "new-session");
    notes.push({
      tag,
      countText,
      visibleFindHighlights: hits,
      search: await page.evaluate(() => location.search),
    });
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
