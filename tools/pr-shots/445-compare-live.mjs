// PR #445 screenshots: live metre-web side-by-side compare dock (W10 compare-live wiring),
// driven end-to-end through an isolated loopback gateway stub. Usage:
//   node --import tsx tools/pr-shots/445-compare-live.mjs --out shots
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function parseOut(argv) {
  const idx = argv.indexOf("--out");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return "pr-shots";
}

const out = path.resolve(parseOut(process.argv.slice(2)));
mkdirSync(out, { recursive: true });

const metreWebDir = path.join(repoRoot, "apps", "metre-web");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: metreWebDir,
    stdio: "inherit",
  },
);

const distDir = path.join(repoRoot, "dist", "metre-web");
if (!existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`metre-web build did not produce ${path.join(distDir, "index.html")}`);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

const FIXTURES = {
  connect: { protocol: 3, server: { version: "pr445-shots" } },
  "sessions.list": {
    sessions: [{ key: "agent:main:demo-1", label: "主对话", updatedAt: 1765000000000 }],
  },
  "chat.history": { messages: [] },
  "thread.events.replay": { events: [], lastSequence: 0 },
  "pinkie.guard.metreStatus": { locked: false },
  "pinkie.guard.status": { locked: false },
  "metre.board.snapshot": {
    voices: [],
    pending: [],
    counts: { voices: 0, pending: 0 },
    phase: "idle",
    lastSequence: 0,
  },
  "metre.board.pendingCount": { count: 0 },
  "metre.board.externalVoices": { voices: [] },
  "thread.pending.list": { items: [] },
  "thread.background.list": { jobs: [] },
  "agents.bridge.catalog": {
    items: [
      {
        provider: "claude",
        status: "ready",
        available: true,
        models: ["model-alpha", "model-beta"],
        capabilities: {
          supportsEffort: false,
          supportsInterject: false,
          supportsModelSelection: true,
          supportsApproval: false,
        },
      },
    ],
  },
  "agents.bridge.listSessions": { sessions: [] },
};

// The compare controller dispatches side A's `chat.send` before side B's, so the n-th send on a
// socket maps to REPLIES[n % 2].
const REPLIES = [
  "方案一：建议将配置拆分到独立模块，并在启动阶段集中校验字段。",
  "方案二：保持单文件配置，仅在读取入口增加运行时 schema 校验与默认回退。",
];

let port = 0;

function serveStatic(urlPath, res) {
  let rel = urlPath;
  if (rel.startsWith("/metre/")) {
    rel = rel.slice("/metre/".length);
  } else if (rel.startsWith("/")) {
    rel = rel.slice(1);
  }
  if (rel === "" || rel === "metre") {
    rel = "index.html";
  }
  const filePath = path.resolve(distDir, rel);
  if (
    !filePath.startsWith(distDir + path.sep) ||
    !existsSync(filePath) ||
    !statSync(filePath).isFile()
  ) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  const type = MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(readFileSync(filePath));
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
  if (urlPath === "/metre/control-ui-config.json") {
    res.writeHead(200, { "content-type": MIME[".json"], "cache-control": "no-store" });
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
        wsUrl: `ws://127.0.0.1:${port}/ws`,
      }),
    );
    return;
  }
  serveStatic(urlPath, res);
});

// No `path` filter: main.ts resolveWebSocketUrl strips basePath and connects to `/`.
const wss = new WebSocketServer({ server });
wss.on("connection", (socket) => {
  let sendIdx = 0;
  socket.send(
    JSON.stringify({
      type: "event",
      event: "connect.challenge",
      payload: { nonce: "pr445-shot", ts: 1765000000000 },
    }),
  );
  socket.on("message", (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!frame || frame.type !== "req" || typeof frame.method !== "string") {
      return;
    }
    if (frame.method === "chat.send") {
      const params = frame.params ?? {};
      const runId = params.idempotencyKey;
      const replyText = REPLIES[sendIdx % REPLIES.length];
      sendIdx += 1;
      socket.send(JSON.stringify({ type: "res", id: frame.id, ok: true, payload: { runId } }));
      socket.send(
        JSON.stringify({
          type: "event",
          event: "chat",
          payload: {
            runId,
            idempotencyKey: runId,
            sessionKey: params.sessionKey,
            state: "delta",
            text: replyText.slice(0, 12),
          },
        }),
      );
      socket.send(
        JSON.stringify({
          type: "event",
          event: "chat",
          payload: {
            runId,
            idempotencyKey: runId,
            sessionKey: params.sessionKey,
            state: "final",
            text: replyText,
          },
        }),
      );
      return;
    }
    const payload = FIXTURES[frame.method] ?? {};
    socket.send(JSON.stringify({ type: "res", id: frame.id, ok: true, payload }));
  });
});

const SHOTS = [
  { theme: "day", colorScheme: "light" },
  { theme: "night", colorScheme: "dark" },
];
const VIEWPORT = { width: 1440, height: 900 };
const SESSION_LABEL = "主对话";
const SESSION_KEY = "agent:main:demo-1";
const PROMPT = "比较两种配置方案的优缺点";
const REPLY_A_PREFIX = "方案一：建议将配置拆分";
const REPLY_B_PREFIX = "方案二：保持单文件配置";
const COMPARE_TIMEOUT_MS = 15000;

// Playwright CSS selectors pierce open shadow roots, so these reach into <metre-app> and its
// nested Lit components without manual traversal.
const START_BTN = 'metre-app [data-testid="compare-start-btn"]';
const RESET_BTN = 'metre-app [data-testid="compare-reset-btn"]';

async function clickSession(page) {
  const target = page
    .locator("metre-sidebar-panel")
    .locator(`button, [role="button"], [data-session-key="${SESSION_KEY}"]`)
    .filter({ hasText: SESSION_LABEL })
    .first();
  await target.click({ timeout: 15000 });
}

async function typePrompt(page) {
  // Set `.value` and dispatch a composed `input` so Lit updates `composerDraft`, which enables
  // the compare start button.
  await page
    .locator("metre-composer-bar textarea")
    .first()
    .evaluate((textarea, value) => {
      textarea.value = value;
      textarea.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }, PROMPT);
}

function assertNoPageErrors(pageErrors, step) {
  if (pageErrors.length > 0) {
    throw new Error(`page errors while ${step}:\n${pageErrors.map(String).join("\n")}`);
  }
}

async function capture(page, pageErrors, file) {
  assertNoPageErrors(pageErrors, `rendering ${file}`);
  await page.screenshot({ path: path.join(out, file), animations: "disabled" });
  assertNoPageErrors(pageErrors, `capturing ${file}`);
  console.log(`wrote ${path.join(out, file)}`);
}

let browser;
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("loopback server has no address");
  }
  port = address.port;

  browser = await chromium.launch({ headless: true });
  for (const shot of SHOTS) {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      colorScheme: shot.colorScheme,
      locale: "zh-CN",
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error));
      await page.goto(`http://127.0.0.1:${port}/metre/?theme=${shot.theme}`, { waitUntil: "load" });
      const expectedTheme = shot.theme === "night" ? "dark" : "light";
      const actualTheme = await page.evaluate(() =>
        document.documentElement.getAttribute("data-theme"),
      );
      if (actualTheme !== expectedTheme) {
        throw new Error(
          `expected data-theme="${expectedTheme}" for ${shot.theme}, got "${actualTheme}"`,
        );
      }

      await clickSession(page);
      const startBtn = page.locator(START_BTN);
      await startBtn.waitFor({ state: "visible", timeout: 15000 });

      await typePrompt(page);
      await page.waitForFunction(
        () => {
          const app = document.querySelector("metre-app");
          const btn = app?.shadowRoot?.querySelector('[data-testid="compare-start-btn"]');
          return Boolean(btn && !btn.disabled);
        },
        undefined,
        { timeout: 5000 },
      );
      await startBtn.click();

      const compare = page.locator("metre-compare");
      const keepA = compare.getByRole("button", { name: "留下model-alpha这一边" });
      await Promise.all([
        compare
          .getByText(REPLY_A_PREFIX)
          .first()
          .waitFor({ state: "visible", timeout: COMPARE_TIMEOUT_MS }),
        compare
          .getByText(REPLY_B_PREFIX)
          .first()
          .waitFor({ state: "visible", timeout: COMPARE_TIMEOUT_MS }),
        keepA.waitFor({ state: "visible", timeout: COMPARE_TIMEOUT_MS }),
      ]);
      // Both branches complete with resolution buttons; compareActive still locks normal send.
      await capture(page, pageErrors, `445-compare-${shot.theme}.png`);

      // Resolve, then close the dock to prove start -> complete -> resolve -> reset end-to-end.
      await keepA.click();
      const resetBtn = page.locator(RESET_BTN);
      await resetBtn.waitFor({ state: "visible", timeout: 5000 });
      await resetBtn.click();
      await compare.waitFor({ state: "detached", timeout: 5000 });
      assertNoPageErrors(pageErrors, `resetting compare (${shot.theme})`);
      console.log(`compare reset ok (${shot.theme})`);
    } finally {
      await context.close();
    }
  }
} finally {
  if (browser) {
    await browser.close().catch(() => {});
  }
  for (const client of wss.clients) {
    client.terminate();
  }
  await new Promise((resolve) => {
    wss.close(() => resolve());
  });
  server.closeAllConnections?.();
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
}
