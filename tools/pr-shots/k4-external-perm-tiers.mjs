#!/usr/bin/env node
// K4 PR screenshots: metre-web external-engine 4-tier permission chip + popover.
// Builds apps/metre-web, serves it behind a loopback mock gateway, and captures
// day/night shots at 1440px and 820px with the runtime-mode popover open.
//
// Usage: node tools/pr-shots/k4-external-perm-tiers.mjs --out <dir>

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const appRoot = path.join(repoRoot, "apps/metre-web");
const distDir = path.join(repoRoot, "dist/metre-web");
const BASE_PATH = "/metre";
const NOW = Date.parse("2026-12-08T09:30:00Z");
const SESSION_KEY = "agent:main:demo-1";
const SESSION_LABEL = "主对话";
const ASSISTANT_REPLY =
  "好的，我先读一下 apps/metre-web 的权限组件，再按外部引擎的四档权限把芯片接上，完成后给你截图确认。";
// main.ts `projectProvidersToEngineMenu` labels external engines brand-free, in
// catalog order ("外部引擎 1", "外部引擎 2", ...). Claude is listed first in the
// catalog fixture below, so it is "外部引擎 1".
const CLAUDE_ENGINE_LABEL = "外部引擎 1";
// Below this width metre-app switches <metre-live-layout> to overlay mode.
const NARROW_BREAKPOINT_PX = 920;

const SHOTS = [1440, 820].flatMap((width) =>
  ["day", "night"].map((theme) => ({
    width,
    theme,
    file: `k4-perm-${width}-${theme}.png`,
  })),
);

function parseArgs(argv) {
  let out = path.join(repoRoot, "tmp/pr-shots/k4-external-perm-tiers");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--out requires a directory");
      }
      out = path.resolve(value);
      i += 1;
    } else if (argv[i].startsWith("--out=")) {
      out = path.resolve(argv[i].slice("--out=".length));
    }
  }
  return { out };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`[k4-perm] ${message}`);
  }
}

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const bridgeCapabilities = {
  supportsEffort: false,
  supportsInterject: false,
  supportsModelSelection: true,
  supportsApproval: true,
};

const session = {
  key: SESSION_KEY,
  sessionId: "demo-1",
  kind: "direct",
  label: SESSION_LABEL,
  displayName: SESSION_LABEL,
  updatedAt: NOW - 60_000,
  lastMessagePreview: "好的，我先读一下 apps/metre-web 的权限组件……",
  model: "claude-sonnet-5",
  modelProvider: "anthropic",
  inputTokens: 1820,
  outputTokens: 640,
  totalTokens: 2460,
  contextTokens: 200_000,
};

const fixtures = {
  "sessions.list": () => ({
    ts: NOW,
    path: "/mock/sessions.json",
    count: 1,
    defaults: { model: "claude-sonnet-5", modelProvider: "anthropic", contextTokens: 200_000 },
    sessions: [session],
  }),
  "chat.history": () => ({
    sessionKey: SESSION_KEY,
    sessionId: "demo-1",
    thinkingLevel: "off",
    messages: [
      {
        id: "msg-u1",
        role: "user",
        content: [
          {
            type: "text",
            text: "帮我把外部引擎的权限改成四档：只读、询问、自动编辑、完全放开。",
          },
        ],
        timestamp: NOW - 120_000,
      },
      {
        id: "msg-a1",
        role: "assistant",
        content: [{ type: "text", text: ASSISTANT_REPLY }],
        timestamp: NOW - 60_000,
      },
    ],
  }),
  "exec.approvals.get": () => ({
    path: "/mock/exec-approvals.json",
    exists: true,
    hash: "mock-hash-1",
    file: {
      version: 1,
      defaults: { security: "allowlist", ask: "on-miss" },
      agents: {},
    },
  }),
  "exec.approvals.set": () => ({ ok: true, hash: "mock-hash-2" }),
  "config.get": () => ({
    path: "/mock/openclaw.json",
    exists: true,
    valid: true,
    hash: "mock-config-hash-1",
    raw: "{}\n",
    parsed: {},
    config: {},
    issues: [],
    warnings: [],
  }),
  "agents.list": () => ({
    defaultId: "main",
    mainKey: "main",
    scope: "per-sender",
    agents: [{ id: "main", name: "Main" }],
  }),
  "models.list": () => ({
    models: [{ id: "claude-sonnet-5", name: "Claude Sonnet 5", provider: "anthropic" }],
  }),
  "thread.events.replay": () => ({ events: [], nextCursor: null, complete: true }),
  "pinkie.guard.metreStatus": () => ({ locked: false }),
  "pinkie.guard.status": () => ({ locked: false }),
  "thread.pending.list": () => ({ items: [] }),
  "thread.background.list": () => ({ jobs: [] }),
  "agents.bridge.listSessions": () => ({ sessions: [] }),
  // Order matters: the engine menu labels entries by catalog index (see CLAUDE_ENGINE_LABEL).
  "agents.bridge.catalog": () => ({
    items: [
      {
        provider: "claude",
        status: "ready",
        available: true,
        models: ["claude-sonnet-5"],
        capabilities: { ...bridgeCapabilities },
      },
      {
        provider: "antigravity",
        status: "ready",
        available: true,
        models: ["gemini-3.5"],
        capabilities: { ...bridgeCapabilities },
      },
    ],
  }),
};

function boardFixture(method) {
  return {
    method,
    updatedAt: NOW,
    items: [],
    cards: [],
    columns: [],
  };
}

function helloPayload() {
  return {
    type: "hello-ok",
    // Matches PROTOCOL_VERSION / MIN_CLIENT_PROTOCOL_VERSION in transport/gateway-client.ts.
    protocol: 4,
    server: { version: "cle-core-k4-shots", connId: "k4-shots-conn" },
    features: {
      methods: [...Object.keys(fixtures), "metre.board.get", "metre.board.list"],
      events: ["chat", "agent", "presence", "tick"],
    },
    snapshot: {
      presence: [],
      health: {},
      stateVersion: { presence: 0, health: 0 },
      uptimeMs: 60_000,
      sessionDefaults: {
        defaultAgentId: "main",
        mainKey: "main",
        mainSessionKey: "agent:main:main",
      },
    },
    policy: {
      maxPayload: 25 * 1024 * 1024,
      maxBufferedBytes: 50 * 1024 * 1024,
      tickIntervalMs: 30_000,
    },
  };
}

// ---------------------------------------------------------------------------
// Build + loopback server
// ---------------------------------------------------------------------------

async function buildMetreWeb() {
  const { build } = await import("vite");
  await build({
    root: appRoot,
    base: `${BASE_PATH}/`,
    logLevel: "warn",
    build: { outDir: distDir, emptyOutDir: true },
  });
  assert(
    fs.existsSync(path.join(distDir, "index.html")),
    `missing ${distDir}/index.html after build`,
  );
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function sendFile(res, filePath) {
  res.writeHead(200, {
    "content-type": CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  fs.createReadStream(filePath).pipe(res);
}

function startServer(state) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === `${BASE_PATH}/control-ui-config.json`) {
      res.writeHead(200, { "content-type": CONTENT_TYPES[".json"], "cache-control": "no-store" });
      // main.ts ignores any wsUrl here: `resolveWebSocketUrl` strips the trailing
      // `/metre` from basePath and connects to the gateway root (`/`).
      res.end(JSON.stringify({ metreWebEnabled: true, basePath: BASE_PATH }));
      return;
    }
    if (pathname === "/" || pathname === BASE_PATH) {
      res.writeHead(302, { location: `${BASE_PATH}/${url.search}` });
      res.end();
      return;
    }
    if (!pathname.startsWith(`${BASE_PATH}/`)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }

    const relative = pathname.slice(BASE_PATH.length + 1);
    const candidate = path.resolve(distDir, relative);
    if (candidate !== distDir && !candidate.startsWith(`${distDir}${path.sep}`)) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }
    if (relative && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      sendFile(res, candidate);
      return;
    }
    // SPA fallback.
    sendFile(res, path.join(distDir, "index.html"));
  });

  // No `path` filter: the client upgrades on `/` (see control-ui-config.json above).
  const wss = new WebSocketServer({ server });
  wss.on("connection", (socket) => {
    const send = (frame) => socket.send(JSON.stringify(frame));
    send({
      type: "event",
      event: "connect.challenge",
      payload: { nonce: "k4-shots-nonce", ts: Date.now() },
    });

    socket.on("message", (data) => {
      let frame;
      try {
        frame = JSON.parse(String(data));
      } catch {
        return;
      }
      if (frame?.type !== "req" || typeof frame.method !== "string") {
        return;
      }
      if (frame.method === "exec.approvals.set") {
        state.execApprovalsSetCalls += 1;
      }

      let payload;
      if (frame.method === "connect") {
        payload = helloPayload();
      } else if (fixtures[frame.method]) {
        payload = fixtures[frame.method](frame.params ?? {});
      } else if (frame.method.startsWith("metre.board.")) {
        payload = boardFixture(frame.method);
      } else {
        state.unknownMethods.add(frame.method);
        payload = {};
      }
      send({ type: "res", id: frame.id, ok: true, payload });
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      state.port = server.address().port;
      resolve({ server, wss });
    });
  });
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------

async function selectSession(page, narrow) {
  const app = page.locator("metre-app");
  await app.waitFor({ state: "attached", timeout: 20_000 });

  // <metre-sidebar-panel> renders each session as `button.row-main[data-key]` (role="option").
  const row = app.locator(`metre-sidebar-panel button.row-main[data-key="${SESSION_KEY}"]`).first();
  await row.waitFor({ state: "attached", timeout: 20_000 });
  const toggle = app.locator('metre-topbar button[data-testid="topbar-nav-toggle"]').first();

  if (!(await row.isVisible())) {
    // Sidebar collapsed: open it from the topbar hamburger first.
    await toggle.click();
    await row.waitFor({ state: "visible", timeout: 10_000 });
  }
  await row.click();

  if (narrow && (await toggle.getAttribute("aria-expanded")) === "true") {
    // Overlay mode: the sidebar drawer stays open after a pick and covers the
    // stage and composer, so close it before touching the composer chips.
    await toggle.click();
    await row.waitFor({ state: "hidden", timeout: 10_000 });
  }

  await app
    .getByText(ASSISTANT_REPLY.slice(0, 12))
    .first()
    .waitFor({ state: "visible", timeout: 15_000 });
}

async function switchToExternalEngine(page) {
  const engineMenu = page.locator("metre-app metre-composer-bar metre-engine-menu");
  const trigger = engineMenu.locator('button[data-testid="engine-chip"]').first();
  await trigger.waitFor({ state: "visible", timeout: 15_000 });
  const triggerText = ((await trigger.textContent()) ?? "").trim();
  assert(
    triggerText.includes("内置引擎"),
    `engine chip text is "${triggerText}", expected "内置引擎"`,
  );
  await trigger.click();

  // Claude supports all 4 permission tiers; Antigravity is capped to 1.
  const option = engineMenu
    .getByRole("menuitemradio", { name: new RegExp(`^${CLAUDE_ENGINE_LABEL}`) })
    .first();
  await option.waitFor({ state: "visible", timeout: 10_000 });
  await option.click();

  // Picking an engine keeps the menu open (it expands that engine's model list);
  // close it so it cannot cover the permission chips.
  const popup = engineMenu.locator('[role="menu"]');
  if ((await popup.count()) > 0) {
    await trigger.click();
  }
  try {
    await popup.waitFor({ state: "detached", timeout: 3_000 });
  } catch {
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "detached", timeout: 5_000 });
  }

  await engineMenu
    .locator('button[data-testid="engine-chip"]', { hasText: CLAUDE_ENGINE_LABEL })
    .first()
    .waitFor({ state: "visible", timeout: 5_000 });
}

function parseRgb(value) {
  const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(value);
  assert(match, `unexpected body backgroundColor: ${value}`);
  return match.slice(1, 4).map(Number);
}

async function deepAppText(page) {
  return page.evaluate(() => {
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.textContent ?? "");
        return;
      }
      if (node.shadowRoot) {
        walk(node.shadowRoot);
      }
      for (const child of node.childNodes) {
        walk(child);
      }
    };
    const app = document.querySelector("metre-app");
    if (app) {
      walk(app);
    }
    return parts.join(" ");
  });
}

async function captureShot(browser, state, shot, outDir) {
  const name = `${shot.width}-${shot.theme}`;
  const context = await browser.newContext({
    viewport: { width: shot.width, height: shot.width < 1000 ? 1180 : 900 },
    colorScheme: shot.theme === "night" ? "dark" : "light",
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error?.stack ?? error)));

  try {
    await page.goto(`http://127.0.0.1:${state.port}${BASE_PATH}/?theme=${shot.theme}`, {
      waitUntil: "domcontentloaded",
    });

    await selectSession(page, shot.width < NARROW_BREAKPOINT_PX);
    await switchToExternalEngine(page);

    const chips = page.locator("metre-app metre-perm-chips");
    const runtimeChip = chips.locator('button[data-chip-id="runtime-mode"]').first();
    await runtimeChip.waitFor({ state: "visible", timeout: 15_000 });
    const chipText = ((await runtimeChip.textContent()) ?? "").trim();
    assert(chipText.includes("引擎："), `${name}: runtime-mode chip text is "${chipText}"`);

    const levelChips = await chips.locator('button[data-chip-id="level"]').count();
    assert(
      levelChips === 0,
      `${name}: built-in level chip rendered on external engine (${levelChips})`,
    );
    const notes = await chips.locator(".pk-perm-note").count();
    assert(notes === 0, `${name}: .pk-perm-note rendered (${notes})`);

    await runtimeChip.click();
    const menu = page.locator("metre-app .pk-perm-menu").first();
    const permOptions = menu.locator(".pk-perm-option");
    await permOptions.first().waitFor({ state: "visible", timeout: 10_000 });
    const options = await permOptions.count();
    assert(options === 4, `${name}: expected 4 Claude perm options, got ${options}`);
    const optionTexts = (await permOptions.allTextContents()).map((t) => t.trim());
    for (const tier of ["全放手", "自己判断", "改文件不问", "每步都问"]) {
      assert(
        optionTexts.some((t) => t.includes(tier)),
        `${name}: Claude perm option "${tier}" missing (got ${optionTexts.join(" / ")})`,
      );
    }

    // Pick a non-default tier and prove the chip reflects the live shell state.
    await permOptions.filter({ hasText: "改文件不问" }).first().click();
    let shownChipText = chipText;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      shownChipText = ((await runtimeChip.textContent()) ?? "").trim();
      if (shownChipText.includes("改文件不问")) {
        break;
      }
      await sleep(100);
    }
    assert(
      shownChipText.includes("改文件不问"),
      `${name}: runtime-mode chip did not update to "改文件不问" (got "${shownChipText}")`,
    );

    // Re-open the popover so the shot shows the updated chip and the 4-tier menu.
    await runtimeChip.click();
    await permOptions.first().waitFor({ state: "visible", timeout: 10_000 });

    assert(
      state.execApprovalsSetCalls === 0,
      `${name}: exec.approvals.set was called ${state.execApprovalsSetCalls} time(s)`,
    );

    const rgb = parseRgb(
      await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    );
    if (shot.theme === "night") {
      assert(Math.max(...rgb) < 40, `${name}: body background not dark: rgb(${rgb.join(", ")})`);
    } else {
      assert(Math.min(...rgb) > 220, `${name}: body background not light: rgb(${rgb.join(", ")})`);
    }

    const text = await deepAppText(page);
    assert(!text.includes("无法解析的配置快照"), `${name}: page shows "无法解析的配置快照"`);
    assert(!text.includes("暂无内容"), `${name}: page shows "暂无内容"`);
    assert(pageErrors.length === 0, `${name}: page errors:\n${pageErrors.join("\n")}`);

    const file = path.join(outDir, shot.file);
    await page.screenshot({ path: file, animations: "disabled" });
    console.log(`[k4-perm] ${shot.file} (${CLAUDE_ENGINE_LABEL}, ${shownChipText})`);
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(out, { recursive: true });

  await buildMetreWeb();

  const state = { port: 0, execApprovalsSetCalls: 0, unknownMethods: new Set() };
  const { server, wss } = await startServer(state);
  const { chromium } = await import("playwright").catch(() => import("playwright-core"));
  const browser = await chromium.launch();

  try {
    for (const shot of SHOTS) {
      await captureShot(browser, state, shot, out);
    }
    if (state.unknownMethods.size > 0) {
      console.log(
        `[k4-perm] unmocked methods (answered {}): ${[...state.unknownMethods].join(", ")}`,
      );
    }
    console.log(`[k4-perm] wrote ${SHOTS.length} screenshots to ${out}`);
  } finally {
    await browser.close();
    for (const client of wss.clients) {
      client.terminate();
    }
    wss.close();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
