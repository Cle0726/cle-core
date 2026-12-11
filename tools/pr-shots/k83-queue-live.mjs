#!/usr/bin/env node
// K8-3 2.8 运行中排队（live 回环）：真跑 apps/metre-web 的 bootstrap()，浏览器全局 WebSocket 换成
// 页内 mock 网关（同 448-sessions-board.mjs 的做法：connect.challenge -> connect -> hello-ok，
// 只答本场景用到的读 RPC，其余 ok:false）。
//
// 场景：选中会话正在跑（sessions.list hasActiveRun: true），chat.history 两条消息，
// exec.approvals.get 给一份允许清单快照。
//   1. 在真实输入框里打两条、各按 Enter -> 断言队列条 2 行（原文、顺序对）、chat.send 0 次、
//      输入栏角标「排队 2 条」。截图 `k83-queue-live-<vp>-<theme>-queued.png`。
//   2. mock 推 sessions.changed，会话转空闲 -> 断言恰好 1 次 chat.send 且是第一条；mock 收到
//      chat.send 后把会话标回运行中（新一轮开始），队列条剩 1 行、不再继续发。截图 `...-next.png`。
//   3. 日 / 夜：<html data-theme> 对、队列卡片背景 = --metre-surface 的 RGB、夜间卡片比日间暗；
//      输入框与队列按钮未被禁用（首行「上移」除外），页面不出现「未连接」类禁用文案。
// 任一断言失败、页面错误或 console error -> 非零退出。Chromium only；mock 数据，不代替真网关联调。
//
// Usage: node tools/pr-shots/k83-queue-live.mjs --out <dir> [--skip-build]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { captureQueueClearGuard } from "./k83-queue-clear-fixture.ts";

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
  console.log("k83-queue-live: --skip-build, reusing existing dist/metre-web");
} else {
  console.log("k83-queue-live: building apps/metre-web...");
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

const SELECTED_KEY = "agent:metre:k83-queue";
const HISTORY = ["帮我把发布脚本里的版本号改成读 package.json", "好的，正在改 scripts/release.mjs"];
const QUEUED = ["改完顺手跑一下单测", "然后把改动总结成提交说明"];

// Runs in the page before any app script; self-contained (Playwright serializes it).
function installMockGatewaySocket({ selectedKey, history }) {
  const now = Date.now();
  const state = { running: true, sends: [], aborts: [], requests: [], socket: null };
  const sessionRows = () => [
    {
      key: selectedKey,
      label: "发布脚本读版本号",
      updatedAt: now - 2_000,
      hasActiveRun: state.running,
    },
    {
      key: "agent:metre:notes",
      label: "会议纪要草稿",
      updatedAt: now - 3_600_000,
      hasActiveRun: false,
    },
  ];
  const responses = {
    "sessions.list": () => ({ sessions: sessionRows() }),
    "chat.history": (params) => ({
      sessionKey: params?.sessionKey ?? selectedKey,
      messages: history.map((text, index) => ({
        id: `h${index + 1}`,
        role: index % 2 === 0 ? "user" : "assistant",
        content: [{ type: "text", text }],
        timestamp: now - (history.length - index) * 60_000,
      })),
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
    "exec.approvals.get": () => ({
      hash: "pr-shots-k83",
      file: {
        version: 1,
        agents: {
          metre: {
            security: "allowlist",
            ask: "on-miss",
            allowlist: [{ pattern: "/usr/bin/git" }],
          },
        },
      },
    }),
    // The shell checks external ownership before routing a built-in turn to chat.abort.
    "agents.bridge.getSession": () => ({ session: null }),
    "chat.abort": (params) => {
      state.aborts.push(params.sessionKey);
      // The acknowledgment and the later session update are separate events.
      return { ok: true, aborted: true };
    },
    "chat.send": (params) => {
      state.sends.push({ sessionKey: params?.sessionKey, message: params?.message });
      // The gateway admitted the turn: the session is running again.
      state.running = true;
      return { runId: params?.idempotencyKey, status: "started" };
    },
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
      state.socket = this;
      setTimeout(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
        this.push({
          type: "event",
          event: "connect.challenge",
          payload: { nonce: "pr-shots-k83" },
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
      state.requests.push(frame.method);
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
  window.prShotsK83 = {
    state,
    finishTurn() {
      state.running = false;
      state.socket?.push({ type: "event", event: "sessions.changed", payload: {} });
    },
  };
}

const VIEWPORTS = [
  { width: 1440, height: 900, file: "1440" },
  { width: 820, height: 1180, file: "820" },
];
const THEMES = ["day", "night"];

const failures = [];
const cardLuma = {};
const browser = await chromium.launch({ headless: true });

async function queueTexts(page) {
  return page.locator("metre-queue-strip li .text").allTextContents();
}

async function capture(viewport, theme) {
  const name = `k83-queue-live-${viewport.file}-${theme}`;
  const fail = (message) => failures.push(`${name}: ${message}`);
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => fail(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") {
        fail(`console: ${message.text()}`);
      }
    });
    await page.addInitScript((mode) => {
      window.localStorage.setItem("pk.metre.theme.mode", mode);
    }, theme);
    await page.addInitScript(installMockGatewaySocket, {
      selectedKey: SELECTED_KEY,
      history: HISTORY,
    });
    await page.goto(`${origin}/metre/?session=${encodeURIComponent(SELECTED_KEY)}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    // Live shell painted, with the two chat.history messages in the timeline.
    for (const text of HISTORY) {
      await page.getByText(text).first().waitFor({ state: "visible", timeout: 30_000 });
    }
    const input = page.locator("metre-composer-bar textarea").first();
    await input.waitFor({ state: "visible", timeout: 15_000 });
    await page.locator('metre-composer-bar button[aria-label="停止"]').waitFor({ timeout: 15_000 });

    // 1. Two sends while the turn is running: both wait above the composer.
    for (const text of QUEUED) {
      await input.fill(text);
      await input.press("Enter");
    }
    await page.locator("metre-queue-strip .toggle").click();
    await page
      .locator("metre-queue-strip li")
      .nth(1)
      .waitFor({ state: "visible", timeout: 10_000 });
    const queued = await queueTexts(page);
    if (JSON.stringify(queued) !== JSON.stringify(QUEUED)) {
      fail(`queue rows ${JSON.stringify(queued)}, expected ${JSON.stringify(QUEUED)}`);
    }
    const sendsWhileRunning = await page.evaluate(() => window.prShotsK83.state.sends.length);
    if (sendsWhileRunning !== 0) {
      fail(`${sendsWhileRunning} chat.send while the turn was running`);
    }
    const badge = await page.locator("metre-composer-bar .queued-badge").textContent();
    if (badge?.trim() !== "排队 2 条") {
      fail(`badge "${badge}"`);
    }

    // 3. Theme + colour + disabled-state checks on the queued state.
    const visual = await page.evaluate(() => {
      const host = document.querySelector("metre-app");
      const deep = (root, selector) => {
        const hit = root.querySelector(selector);
        if (hit) {
          return hit;
        }
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) {
            const found = deep(el.shadowRoot, selector);
            if (found) {
              return found;
            }
          }
        }
        return null;
      };
      const queue = deep(host?.shadowRoot ?? document, "metre-queue-strip");
      const card = queue?.shadowRoot?.querySelector(".strip");
      const buttons = [...(queue?.shadowRoot?.querySelectorAll("li button") ?? [])];
      const textarea = deep(document, "metre-composer-bar")?.shadowRoot?.querySelector("textarea");
      const probe = document.createElement("div");
      probe.style.color = getComputedStyle(document.documentElement)
        .getPropertyValue("--metre-surface")
        .trim();
      document.body.append(probe);
      const surfaceRgb = getComputedStyle(probe).color;
      probe.remove();
      return {
        dataTheme: document.documentElement.getAttribute("data-theme"),
        cardBg: card ? getComputedStyle(card).backgroundColor : null,
        surfaceRgb,
        textareaDisabled: textarea ? textarea.disabled : null,
        disabledButtons: buttons
          .filter((button) => button.disabled)
          .map((button) => `${button.closest("li")?.dataset.id ?? "?"}:${button.className}`),
        buttonCount: buttons.length,
        firstRowId: queue?.shadowRoot?.querySelector("li")?.dataset.id ?? null,
        // The shell renders inside shadow roots, which body.textContent does not reach: walk them.
        bodyText: (() => {
          const parts = [];
          const walk = (root) => {
            for (const node of root.childNodes) {
              if (node.nodeType === Node.TEXT_NODE) {
                parts.push(node.nodeValue ?? "");
              } else if (node.nodeType === Node.ELEMENT_NODE) {
                if (node.localName === "style" || node.localName === "script") {
                  continue;
                }
                if (node.shadowRoot) {
                  walk(node.shadowRoot);
                }
                walk(node);
              }
            }
          };
          walk(document.body);
          return parts.join(" ");
        })(),
      };
    });
    const expectedTheme = theme === "night" ? "dark" : "light";
    if (visual.dataTheme !== expectedTheme) {
      fail(`<html data-theme=${visual.dataTheme}>, expected ${expectedTheme}`);
    }
    if (!visual.cardBg || visual.cardBg !== visual.surfaceRgb) {
      fail(`queue card background ${visual.cardBg} != --metre-surface ${visual.surfaceRgb}`);
    } else {
      const [r, g, b] = visual.cardBg.match(/\d+/g).map(Number);
      cardLuma[`${viewport.file}-${theme}`] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    if (visual.textareaDisabled !== false) {
      fail(`composer textarea disabled=${visual.textareaDisabled}`);
    }
    // Only the first row's "move up" and the last row's "move down" may be disabled.
    const allowedDisabled = new Set([`${visual.firstRowId}:up`]);
    const lastId = await page.locator("metre-queue-strip li").last().getAttribute("data-id");
    allowedDisabled.add(`${lastId}:down`);
    const unexpected = visual.disabledButtons.filter((entry) => !allowedDisabled.has(entry));
    if (visual.buttonCount !== 10 || unexpected.length > 0) {
      fail(
        `queue buttons: ${visual.buttonCount} total, unexpected disabled ${JSON.stringify(unexpected)}`,
      );
    }
    if (!QUEUED.every((text) => visual.bodyText.includes(text))) {
      fail("page text walk did not reach the queue bar (shadow roots not traversed)");
    }
    for (const phrase of ["未连接", "不可用", "已禁用", "离线"]) {
      if (visual.bodyText.includes(phrase)) {
        fail(`page shows disabled-state copy "${phrase}"`);
      }
    }
    await page.screenshot({ path: path.join(out, `${name}-queued.png`), timeout: 30_000 });

    if (viewport.file === "820") {
      const mockWrites = () =>
        page.evaluate(() => [window.prShotsK83.state.sends.length, window.prShotsK83.state.aborts.length]);
      const before = await mockWrites();
      await captureQueueClearGuard(page, out, name);
      if (JSON.stringify(await mockWrites()) !== JSON.stringify(before)) {
        fail("isolated Clear fixture touched the app's mock writes");
      }
    }

    // Stopping pauses this existing strip. Finishing the mocked turn must not
    // send the head until the user resumes it through the same component.
    await page.locator('metre-composer-bar button[aria-label="停止"]').click();
    const resume = page.locator("metre-queue-strip .resume");
    await resume.waitFor({ state: "visible" });
    await page.evaluate(() => window.prShotsK83.finishTurn());
    await page.locator('metre-composer-bar button[aria-label="停止"]').waitFor({ state: "hidden" });
    if (await page.evaluate(() => window.prShotsK83.state.sends.length !== 0)) {
      fail("queue sent before resume");
    }
    const aborts = await page.evaluate(() => window.prShotsK83.state.aborts);
    if (aborts.length !== 1 || aborts[0] !== SELECTED_KEY) {
      fail(`stop did not abort the selected session once: ${JSON.stringify(aborts)}`);
    }
    if (await page.locator(".live-error-banner").isVisible()) {
      fail("successful stop unexpectedly showed a gateway error");
    }
    await page.screenshot({ path: path.join(out, `${name}-paused.png`), timeout: 30_000 });
    await resume.click();
    await page.waitForFunction(() => window.prShotsK83.state.sends.length >= 1, null, {
      timeout: 10_000,
    });
    await page.locator("metre-queue-strip").waitFor({ state: "visible" });
    await page
      .locator("metre-queue-strip li")
      .nth(1)
      .waitFor({ state: "detached", timeout: 10_000 });
    await page.waitForTimeout(300);
    const sends = await page.evaluate(() => window.prShotsK83.state.sends);
    if (
      sends.length !== 1 ||
      sends[0].message !== QUEUED[0] ||
      sends[0].sessionKey !== SELECTED_KEY
    ) {
      fail(`after the turn: chat.send ${JSON.stringify(sends)}`);
    }
    const remaining = await queueTexts(page);
    if (JSON.stringify(remaining) !== JSON.stringify([QUEUED[1]])) {
      fail(`after the turn: queue rows ${JSON.stringify(remaining)}`);
    }
    await page.getByText(QUEUED[0]).first().waitFor({ state: "visible", timeout: 10_000 });
    if (await page.locator(".live-error-banner").isVisible()) {
      fail("successful resume unexpectedly showed a gateway error");
    }
    await page.screenshot({ path: path.join(out, `${name}-next.png`), timeout: 30_000 });
    console.log(
      `${name}: queued ${JSON.stringify(queued)} -> sent ${JSON.stringify(sends.map((s) => s.message))}, waiting ${JSON.stringify(remaining)}`,
    );
  } finally {
    await context.close();
  }
}

try {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      try {
        await capture(viewport, theme);
      } catch (error) {
        failures.push(
          `k83-queue-live-${viewport.file}-${theme}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

for (const viewport of VIEWPORTS) {
  const day = cardLuma[`${viewport.file}-day`];
  const night = cardLuma[`${viewport.file}-night`];
  if (day !== undefined && night !== undefined && !(night < day - 40)) {
    failures.push(
      `${viewport.file}: night queue card (luma ${night.toFixed(0)}) is not darker than day (${day.toFixed(0)})`,
    );
  }
}

if (failures.length > 0) {
  console.error(`k83-queue-live: ${failures.length} failure(s):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`k83-queue-live: done. shots in ${out}`);
