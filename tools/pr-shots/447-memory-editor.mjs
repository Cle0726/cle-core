#!/usr/bin/env node
// PR #447 (K8-3-W12a-WIRE): screenshots the live-shell "项目记忆" overlay
// (<metre-memory-editor> inside section.memory-overlay-card), opened from the
// command palette, at 1440/820 widths x day/night.
//
// Like 448-sessions-board.mjs this builds apps/metre-web itself and serves
// dist/metre-web under /metre/, but instead of replacing the page's global
// WebSocket it runs a real loopback WebSocketServer on the same HTTP server.
// The server does not restrict the upgrade path: main.ts's
// resolveWebSocketUrl("/metre") ignores control-ui-config.json's wsUrl and
// connects to ws://127.0.0.1:<port>/ (root path), so upgrades on / as well as
// the advertised /ws are accepted. The mock speaks just enough of
// transport/gateway-client.ts's wire protocol: `connect.challenge` event ->
// `connect` req -> `hello-ok` res, then fixed replies for the RPCs the live
// shell issues on connect plus `pinkie.metre.memory` (list/pin/edit/delete).
// Every other RPC is answered with `ok: false`.
//
// Chromium only (repo screenshot red line). Mock data, not a real gateway:
// this is UI evidence, not a substitute for live integration testing.
//
// Usage (same --out contract as every other tools/pr-shots/*.mjs script):
//   node tools/pr-shots/447-memory-editor.mjs --out <dir> [--skip-build]

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";
import {
  assertDeniedFocusFixtureReceipts,
  assertDeniedMemoryKeyboardFocus,
  createDeniedFocusMemoryFixture,
  DENIED_FOCUS_ITEM_ID,
  isolateDeniedFocusContext,
} from "./447-memory-editor-denied-focus.ts";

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
  console.log("447-memory-editor: --skip-build, reusing existing dist/metre-web");
} else {
  console.log("447-memory-editor: building apps/metre-web...");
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
const SESSION_LABEL = "主对话";

// MemoryItem fields: memory-editor/memory-editor-state.ts.
function seedMemoryItems(now) {
  return [
    {
      id: "mem-1",
      category: "convention",
      categoryName: "项目约定",
      text: "项目更新先在独立分支验证，确认测试通过后再发起合并请求。",
      pinned: true,
      updatedAt: now - 2 * 86_400_000,
    },
    {
      id: "mem-2",
      category: "workflow",
      categoryName: "工作流程",
      text: "每次只搬一个补丁，单独一个提交，并配一个能验证该行为的自动化测试",
      pinned: false,
      updatedAt: now - 5 * 3_600_000,
    },
    {
      id: "mem-3",
      category: "preference",
      categoryName: "用户偏好",
      text: "界面截图差异不超过 0.1%，截图只用 Chromium，日夜两套主题都要留证",
      pinned: false,
      updatedAt: now - 20 * 60_000,
    },
  ];
}
const MEMORY_PROBE_TEXT = "每次只搬一个补丁";

function createResponder() {
  const now = Date.now();
  let memoryItems = seedMemoryItems(now);
  const sessions = [
    {
      key: SESSION_KEY,
      label: SESSION_LABEL,
      updatedAt: now - 60_000,
      hasActiveRun: false,
      model: "gpt-5.5",
      lastMessagePreview: "好的，项目记忆里已经记下了这条提交规矩。",
    },
  ];
  const messages = [
    {
      id: "msg-u1",
      role: "user",
      content: [{ type: "text", text: "帮我把“一个补丁一个提交并配测试”记进项目记忆里。" }],
      timestamp: now - 120_000,
    },
    {
      id: "msg-a1",
      role: "assistant",
      content: [
        {
          type: "text",
          text: "好的，项目记忆里已经记下了这条提交规矩。以后搬补丁时我会每次只搬一个，并附上对应的自动化测试。",
        },
      ],
      timestamp: now - 60_000,
    },
  ];

  function memory(params) {
    const action = params?.action;
    if (action === "list") {
      return { ok: true, items: memoryItems };
    }
    const id = params?.id;
    const index = memoryItems.findIndex((item) => item.id === id);
    if (action === "delete") {
      memoryItems = memoryItems.filter((item) => item.id !== id);
      return { ok: true };
    }
    if ((action === "pin" || action === "edit") && index >= 0) {
      const current = memoryItems[index];
      const item =
        action === "pin"
          ? { ...current, pinned: params?.pinned ?? !current.pinned, updatedAt: Date.now() }
          : { ...current, text: String(params?.text ?? current.text), updatedAt: Date.now() };
      memoryItems = memoryItems.map((entry, i) => (i === index ? item : entry));
      return { ok: true, item };
    }
    return { ok: false, error: `unknown memory action ${String(action)}` };
  }

  return (method, params) => {
    switch (method) {
      case "sessions.list":
        return { sessions };
      case "chat.history":
        return { sessionKey: params?.sessionKey ?? SESSION_KEY, messages };
      case "exec.approvals.get":
        return {
          path: "/mock/exec-approvals.json",
          exists: true,
          hash: "mock-hash-1",
          file: { version: 1, defaults: { security: "allowlist", ask: "on-miss" }, agents: {} },
        };
      case "thread.events.replay":
        return {
          threadId: params?.threadId ?? SESSION_KEY,
          mode: "snapshot",
          events: [],
          lastSequence: 0,
          synchronized: true,
        };
      case "thread.pending.list":
        return { threadId: params?.threadId ?? SESSION_KEY, pending: [] };
      case "thread.background.list":
        return { threadId: params?.threadId ?? SESSION_KEY, jobs: [] };
      case "pinkie.guard.metreStatus":
      case "pinkie.guard.status":
        return { locked: false };
      case "pinkie.metre.memory":
        return memory(params);
      default:
        if (method.startsWith("metre.board.")) {
          return { ok: true, items: [] };
        }
        if (method.startsWith("agents.bridge.")) {
          return { ok: true, agents: [] };
        }
        return undefined;
    }
  };
}

const rpcLog = [];
let memoryAvailable = true;
let deniedFocusMode = false;
const deniedFocusConnections = [];
const wss = new WebSocketServer({ server });
wss.on("connection", (socket) => {
  const respond = createResponder();
  const supportsMemory = memoryAvailable;
  const deniedFocusFixture = deniedFocusMode
    ? createDeniedFocusMemoryFixture(SESSION_KEY, seedMemoryItems(Date.now()))
    : null;
  if (deniedFocusFixture) {
    deniedFocusConnections.push(deniedFocusFixture);
  }
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({ type: "event", event: "connect.challenge", payload: { nonce: "pr-shots-447" } });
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
    rpcLog.push(frame.params?.action ? `${frame.method}:${frame.params.action}` : frame.method);
    if (frame.method === "connect") {
      send({
        type: "res",
        id: frame.id,
        ok: true,
        payload: { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } },
      });
      return;
    }
    if (deniedFocusFixture && frame.method === "pinkie.metre.memory") {
      send({ type: "res", id: frame.id, ...deniedFocusFixture.reply(frame.params) });
      return; // No call to the normal mock's mutation-capable responder.
    }
    if (!supportsMemory && frame.method === "pinkie.metre.memory") {
      send({
        type: "res",
        id: frame.id,
        ok: false,
        error: { code: "METHOD_NOT_FOUND", message: "unknown method: pinkie.metre.memory" },
      });
      return;
    }
    const payload = respond(frame.method, frame.params);
    if (payload === undefined) {
      send({
        type: "res",
        id: frame.id,
        ok: false,
        error: { code: "unavailable", message: `pr-shots mock: ${frame.method} not stubbed` },
      });
      return;
    }
    send({ type: "res", id: frame.id, ok: true, payload });
  });
});

await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
port = server.address().port;
const origin = `http://127.0.0.1:${port}`;

const SHOTS = [1440, 820].flatMap((width) =>
  ["day", "night"].map((theme) => ({ width, theme, name: `447-memory-${width}-${theme}.png` })),
);
SHOTS.push({ width: 820, theme: "day", name: "447-memory-820-unavailable.png", unavailable: true });
SHOTS.push({ width: 820, theme: "day", name: "447-memory-820-denied-edit.png", deniedEdit: true });
const FORBIDDEN_TEXT = ["无法解析的配置快照", "暂无内容", "openclaw"];

const browser = await chromium.launch({ headless: true });
const errors = [];
const notes = [];

async function openPalette(page) {
  const paletteItem = page.locator("metre-command-palette").getByText("项目记忆").first();
  for (const combo of ["Control+k", "Meta+k"]) {
    await page.keyboard.press(combo);
    try {
      await paletteItem.waitFor({ state: "visible", timeout: 3_000 });
      return paletteItem;
    } catch {
      // Try the next modifier (ShortcutRouter may map mod+k to Meta on macOS).
    }
  }
  throw new Error("command palette did not open with Control+k / Meta+k");
}

async function capture(shot) {
  memoryAvailable = !shot.unavailable;
  deniedFocusMode = shot.deniedEdit === true;
  const deniedFocusStart = deniedFocusConnections.length;
  const context = await browser.newContext({
    ...(deniedFocusMode ? { serviceWorkers: "block" } : {}),
    viewport: { width: shot.width, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: shot.theme === "night" ? "dark" : "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  const pageErrors = [];
  let page;
  try {
    if (deniedFocusMode) {
      await isolateDeniedFocusContext(context, origin);
    }
    page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") {
        notes.push({ shot: shot.name, console: message.text() });
      }
    });
    // main.ts's bindTheme() prefers the persisted topbar choice over the OS
    // preference, so seed it alongside ?theme= and colorScheme.
    await page.addInitScript((mode) => {
      window.localStorage.setItem("pk.metre.theme.mode", mode);
    }, shot.theme);
    await page.goto(`${origin}/metre/?theme=${shot.theme}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    const sessionRow = page.getByText(SESSION_LABEL).first();
    try {
      await sessionRow.waitFor({ state: "visible", timeout: 15_000 });
      await sessionRow.click();
    } catch {
      // Collapsed sidebar at narrow widths: select the session via the URL.
      notes.push({ shot: shot.name, note: "sidebar row not visible, selecting via ?session=" });
      await page.goto(
        `${origin}/metre/?theme=${shot.theme}&session=${encodeURIComponent(SESSION_KEY)}`,
        { waitUntil: "domcontentloaded", timeout: 30_000 },
      );
    }
    await page
      .getByText("项目记忆里已经记下了")
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });

    const paletteItem = await openPalette(page);
    await paletteItem.click();
    const overlay = page.locator("section.memory-overlay-card");
    await overlay.waitFor({ state: "visible", timeout: 15_000 });
    const [sizing, overflow, headerLayout] = await overlay.evaluate((card) => {
      const style = getComputedStyle(card);
      const header = card.querySelector(".memory-overlay-head");
      return [style.boxSizing, style.overflowY, header ? getComputedStyle(header).display : ""];
    });
    if (sizing !== "border-box" || overflow !== "auto" || headerLayout !== "flex") {
      throw new Error("the app-local memory overlay stylesheet is not applied");
    }
    if (shot.unavailable) {
      const alert = overlay.getByRole("alert");
      await alert.waitFor();
      if (
        (await alert.textContent())?.trim() !== "记忆服务未启用" ||
        (await overlay.locator('[role="status"], [role="alert"]').count()) !== 1 ||
        (await overlay.locator("metre-memory-editor").count()) !== 0
      ) {
        throw new Error("unsupported memory must render one alert and no editor");
      }
    } else {
      await overlay
        .locator("metre-memory-editor")
        .getByText(MEMORY_PROBE_TEXT)
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
    }

    if (deniedFocusMode) {
      const original = seedMemoryItems(0).find((item) => item.id === DENIED_FOCUS_ITEM_ID);
      if (!original) {
        throw new Error("missing synthetic memory focus input");
      }
      await assertDeniedMemoryKeyboardFocus(page, overlay, original.text);
      assertDeniedFocusFixtureReceipts(
        deniedFocusConnections.slice(deniedFocusStart).map((fixture) => fixture.summary()),
      );
      console.log("447-memory denied edit: original retained, focus returned, no fixture writes");
    }

    const probe = await page.evaluate(() => {
      const collect = (root) => {
        let text = "";
        for (const node of root.childNodes) {
          if (node.nodeType === Node.TEXT_NODE) {
            text += node.textContent;
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.shadowRoot) {
              text += collect(node.shadowRoot);
            }
            text += collect(node);
          }
        }
        return text;
      };
      const app = document.querySelector("metre-app");
      return {
        background: getComputedStyle(document.body).backgroundColor,
        appText: app?.shadowRoot ? collect(app.shadowRoot) : null,
      };
    });
    const rgb = (probe.background.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
    const themeOk =
      rgb.length === 3 &&
      (shot.theme === "night" ? rgb.every((c) => c < 40) : rgb.every((c) => c > 220));
    if (!themeOk) {
      errors.push({
        shot: shot.name,
        kind: "assert",
        message: `body background ${probe.background}`,
      });
    }
    if (probe.appText === null) {
      errors.push({ shot: shot.name, kind: "assert", message: "<metre-app> shadow root missing" });
    } else {
      for (const forbidden of FORBIDDEN_TEXT) {
        if (probe.appText.toLowerCase().includes(forbidden.toLowerCase())) {
          errors.push({
            shot: shot.name,
            kind: "assert",
            message: `rendered text includes ${forbidden}`,
          });
        }
      }
    }

    await page.screenshot({
      path: path.join(out, shot.name),
      animations: "disabled",
      timeout: 30_000,
    });
    console.log("captured", shot.name);
  } finally {
    for (const message of pageErrors) {
      errors.push({ shot: shot.name, kind: "pageerror", message });
    }
    await context.close();
  }
}

try {
  for (const shot of SHOTS) {
    await capture(shot);
  }
} finally {
  await browser.close();
  wss.close();
  server.close();
}

const reportPath = path.join(out, "report.json");
fs.writeFileSync(
  reportPath,
  JSON.stringify({ shots: SHOTS.map((shot) => shot.name), errors, notes, rpcLog }, null, 2),
);
if (errors.length > 0) {
  console.error(`${errors.length} error(s) -- see ${reportPath}`);
  process.exitCode = 1;
} else {
  console.log(`done. report: ${reportPath}`);
}
