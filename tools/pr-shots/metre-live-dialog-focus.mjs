#!/usr/bin/env node
// Paired hosted-Chromium evidence for native Metre Help/Palette keyboard focus.
// Existing bare PR-shots workflow, standalone stock 471 data, no real gateway.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = "tools/pr-shots/metre-live-dialog-focus.mjs";
const base = "93563e0ebfb7553d97d94313aa8075ef02ff9100";
const fix = "73a0648e93318ae720df0a4d6a168f77f93c30e4";
const appBlobs = new Map([
  ["apps/metre-web/src/a11y/dialog-focus-return.ts", "6cfedd470de1857a73c4eb366af571fd56c325e9"],
  [
    "apps/metre-web/src/components/metre-app-dialog-focus.test.ts",
    "0c40bab0c4331c93c27442b173133247acbbe892",
  ],
  [
    "apps/metre-web/src/components/search/metre-command-palette.ts",
    "86bc298d1d554e484041aaa10eb286cafeaa9221",
  ],
  [
    "apps/metre-web/src/components/shortcuts-help/metre-shortcuts-help.ts",
    "f35223677f42c38c1f6fc5a2f98e1941872312bf",
  ],
]);
assert.equal(process.env.GITHUB_ACTIONS, "true", "dialog focus acceptance is CI-only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(
  process.env.GITHUB_EVENT_NAME,
  "workflow_dispatch",
  "input must carry an exact app SHA",
);
assert.equal(process.env.SHOTS_MODE, "bare", "standalone Metre only");
assert.ok(!process.argv.includes("--skip-build"), "Build reviewed product source");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const target = event.inputs?.sha;
const helper = process.env.GITHUB_SHA;
assert.match(helper ?? "", /^[0-9a-f]{40}$/, "use an exact trusted helper SHA");
assert.equal(event.inputs?.script, script, "unexpected input capture script");
assert.ok(target === base || target === fix, "not the reviewed app baseline or fix");
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), target, "checkout differs from exact app input");
const toolBlob = git("rev-parse", "--verify", `${helper}:${script}`);
assert.equal(
  git("hash-object", "--no-filters", script),
  toolBlob,
  "capture script differs from trusted tool",
);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "app source changed after checkout",
);
if (target === fix) {
  assert.equal(git("rev-list", "--parents", "-n", "1", target), `${target} ${base}`);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", base, fix).split("\n").toSorted(),
    [...appBlobs.keys()].toSorted(),
  );
  for (const [file, blob] of appBlobs) {
    assert.equal(git("ls-tree", target, "--", file), `100644 blob ${blob}\t${file}`);
  }
}
const phase = target === base ? "baseline" : "candidate";
console.log(JSON.stringify({ target, phase, helper, toolBlob }));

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

async function isolateContext(context, origin) {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  const socketOrigin = origin.replace(/^http:/, "ws:");
  await context.routeWebSocket("**", async (socket) => {
    const url = new URL(socket.url());
    if (url.origin === socketOrigin && (url.pathname === "/" || url.pathname === "/ws")) {
      socket.connectToServer();
    } else {
      await socket.close({ code: 1008, reason: "standalone loopback fixture only" });
    }
  });
}

const mutatingRpc =
  /^(?:chat\.(?:send|abort)|thread\.pending\.(?:resolve|cancel)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval)|pinkie\.guard\.(?:unlock|lock))$/;
const topbar = (page) => page.locator("metre-app metre-topbar");
const topButton = (page, name) => topbar(page).getByRole("button", { name, exact: true });
const active = (locator) =>
  locator.evaluate((node) => node.isConnected && node.getRootNode().activeElement === node);

async function tabTo(page, locator, label) {
  await locator.waitFor({ state: "visible", timeout: 5000 });
  for (let presses = 0; presses <= 70; presses++) {
    if (await active(locator)) {
      return presses;
    }
    if (presses < 70) {
      await page.keyboard.press("Tab");
    }
  }
  throw new Error("ordinary Tab never reached " + label);
}

async function requireMode(page, mode) {
  await page.locator(`metre-app metre-live-layout.live-shell[split-mode="${mode}"]`).waitFor({
    state: "attached",
    timeout: 5000,
  });
}

async function openDialog(page, kind) {
  const help = kind !== "palette";
  const direct = kind === "help-button" || kind === "intentional-help-close";
  const originName = direct ? "快捷键一览" : "切换日/夜主题";
  const opener = topButton(page, originName);
  const originNode = await opener.elementHandle();
  const presses = await tabTo(page, opener, originName);
  assert.ok(await active(opener), "actual keyboard focus did not start on the requested control");
  await page.keyboard.press(direct ? "Enter" : help ? "Control+/" : "Control+k");
  const component = page.locator(
    help ? "metre-app metre-shortcuts-help" : "metre-app metre-command-palette",
  );
  const dialog = component.getByRole("dialog", {
    name: help ? "快捷键一览" : "命令面板",
    exact: true,
  });
  await dialog.waitFor({ state: "visible", timeout: 5000 });
  const initial = help
    ? dialog.getByRole("button", { name: "关闭", exact: true })
    : dialog.getByRole("combobox");
  const getsInitialFocus = await active(initial);
  if (help && phase === "baseline") {
    assert.equal(getsInitialFocus, false, "legacy no-autofocus defect did not reproduce");
    assert.ok(await active(opener), "legacy Help should leave focus on its previous control");
    await tabTo(page, initial, "Help Close");
  } else {
    assert.ok(getsInitialFocus, "opening did not focus the native dialog's initial control");
  }
  return {
    component,
    dialog,
    initial,
    opener,
    originNode,
    originName,
    presses,
    getsInitialFocus,
    previous: direct ? "打开设置" : "通知",
  };
}

async function checkReturn(page, flow, nextWidth, shot) {
  const initialWidth = page.viewportSize().width;
  const fromMode = initialWidth >= 920 ? "dock" : "overlay";
  const toMode = nextWidth >= 920 ? "dock" : "overlay";
  assert.notEqual(fromMode, toMode);
  await requireMode(page, fromMode);
  const opened = await openDialog(page, flow);
  const {
    component,
    initial,
    opener,
    originNode,
    originName,
    previous,
    presses,
    getsInitialFocus,
  } = opened;
  const componentNode = await component.elementHandle();
  assert.ok(componentNode && originNode);
  await shot("before-resize");
  await page.setViewportSize({ width: nextWidth, height: 900 });
  await requireMode(page, toMode);
  assert.ok(
    await component.evaluate((el, first) => el === first, componentNode),
    "layout switch replaced the active dialog",
  );
  assert.ok(await active(initial), "layout switch lost the inner keyboard focus before dismissal");
  await shot("after-resize-dialog-open");

  await page.keyboard.press("Escape");
  await component.waitFor({ state: "detached", timeout: 5000 });
  assert.ok(
    await opener.evaluate((el, first) => el.isConnected && el === first, originNode),
    "the original focused element should survive the layout switch",
  );
  const returned = await active(opener);
  if (phase === "baseline") {
    assert.equal(returned, false, "legacy loss of opener focus did not reproduce");
  } else {
    assert.ok(returned, "Escape did not return focus to the original opener");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await active(topButton(page, previous)), "keyboard order did not resume at opener");
    await page.keyboard.press("Tab");
    assert.ok(await active(opener), "opener failed the real Tab return check");
  }
  await shot("after-escape");
  return {
    initialWidth,
    nextWidth,
    fromMode,
    toMode,
    originName,
    presses,
    getsInitialFocus,
    returned,
  };
}

async function checkIntentionalMove(page, shot) {
  const { component, initial, opener } = await openDialog(page, "intentional-help-close");
  const intended = topButton(page, "切换日/夜主题");
  const intendedNode = await intended.elementHandle();
  assert.ok(intendedNode && (await active(initial)));
  // One synthetic host close listener deliberately chooses a different real
  // focus target. The evidence never manually repairs focus after dismissal.
  await component.evaluate((el, chosen) => {
    el.addEventListener("close-requested", () => chosen.focus({ preventScroll: true }), {
      once: true,
    });
  }, intendedNode);
  await page.keyboard.press("Enter");
  await component.waitFor({ state: "detached" });
  assert.ok(
    await active(intended),
    "dialog stole a focus destination intentionally picked by the host",
  );
  assert.equal(await active(opener), false, "the original opener overrode the host choice");
  await shot("intentional-focus-preserved");
}

const calls = [];
const deniedCalls = [];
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
    if (
      mutatingRpc.test(frame.method) ||
      (frame.method === "pinkie.metre.memory" && frame.params?.action !== "list")
    ) {
      deniedCalls.push(frame.method);
      send({
        type: "res",
        id: frame.id,
        ok: false,
        error: { code: "fixture-read-only" },
      });
      return;
    }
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
  for (const [width, theme, flow, nextWidth] of [
    [1440, "day", "help-button", 820],
    [1440, "night", "help-shortcut", 820],
    [820, "day", "palette", 1440],
    [1440, "day", "intentional-help-close", 1440],
  ]) {
    const from = calls.length;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: theme === "night" ? "dark" : "light",
      locale: "zh-CN",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await isolateContext(context, origin);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const shot = (suffix) =>
      page.screenshot({
        path: path.join(out, `live-dialog-focus-${phase}-${flow}-${width}-${theme}-${suffix}.png`),
        animations: "disabled",
      });
    try {
      await page.addInitScript((mode) => localStorage.setItem("pk.metre.theme.mode", mode), theme);
      await page.goto(`${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`);
      await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
      const color = theme === "night" ? "dark" : "light";
      await page.locator(`html[data-theme="${color}"]`).waitFor({ state: "attached" });
      let receipt;
      if (flow === "intentional-help-close") {
        await checkIntentionalMove(page, shot);
        receipt = { destinationHeld: true };
      } else {
        receipt = await checkReturn(page, flow, nextWidth, shot);
      }
      assert.ok(calls.slice(from).includes("chat.history"), "real standalone thread did not load");
      assert.deepEqual(
        deniedCalls,
        [],
        "read-only focus scenario tried writing to the mock gateway",
      );
      assert.deepEqual(pageErrors, [], "uncaught browser error during keyboard scenario");
      console.log(JSON.stringify({ target, phase, width, theme, flow, ...receipt }));
    } catch (error) {
      await shot("debug");
      throw error;
    } finally {
      await context.close();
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
