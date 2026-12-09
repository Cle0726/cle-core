#!/usr/bin/env node
// Open the real standalone Metre bootstrap against a mock WebSocket gateway.
// Let LiveShellFacade fetch the board, then prove the original app projects
// that response into a single score pane at both widths and in both themes.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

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
  console.log("471-board-wire: --skip-build, reusing existing dist/metre-web");
} else {
  console.log("471-board-wire: building apps/metre-web...");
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
  for (const width of [1440, 820]) {
    for (const theme of ["day", "night"]) {
      const from = calls.length;
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme === "night" ? "dark" : "light",
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      try {
        await page.addInitScript(
          (mode) => localStorage.setItem("pk.metre.theme.mode", mode),
          theme,
        );
        await page.goto(
          `${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`,
        );
        await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
        await page
          .locator("metre-topbar")
          .getByRole("button", { name: "总谱", exact: true })
          .click();
        const score = page.locator("metre-ensemble-board");
        await score.getByText("同步接口快照", { exact: true }).waitFor();
        await score.getByText("是否沿用旧字段名？", { exact: true }).waitFor();
        await score.getByText("src/contracts.ts", { exact: true }).waitFor();
        await score.getByText(MEMORY_TEXT, { exact: true }).waitFor();
        if (
          (await page.locator("metre-app").count()) !== 1 ||
          (await score.count()) !== 1 ||
          (await score.getByText("节目单", { exact: true }).count()) !== 1 ||
          (await score.getByRole("button", { name: "暂停分谱", exact: true }).count()) !== 1 ||
          !calls.slice(from).includes("metre.board.snapshot")
        ) {
          throw new Error("expected one live score pane, one control set, and real snapshot RPC");
        }
        const patch = score.locator(".patch-group-header").first();
        const bg = await patch.evaluate((el) => getComputedStyle(el).backgroundColor);
        if (theme === "night" && bg !== "rgb(35, 35, 33)") {
          throw new Error(`night patch row uses wrong surface: ${bg}`);
        }
        await page.screenshot({ path: path.join(out, `471-board-wire-${width}-${theme}.png`) });
        await score.locator("metre-tuning-rehearsal-card").scrollIntoViewIfNeeded();
        await page.screenshot({
          path: path.join(out, `471-board-wire-${width}-${theme}-detail.png`),
        });
      } catch (error) {
        await page.screenshot({
          path: path.join(out, `471-board-wire-${width}-${theme}-debug.png`),
        });
        throw error;
      } finally {
        await context.close();
      }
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
