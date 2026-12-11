#!/usr/bin/env node
// Paired Linux Chromium Help focus proof. Model mouse-without-focus, not macOS WebKit.
// Existing bare PR-shots workflow, standalone synthetic thread, no real gateway.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = "tools/pr-shots/metre-help-pointer-focus.mjs";
const base = "023e405bb4d6922042784785f4a80ff59fda19aa";
const fix = "9a45c26ca3beac2a216952ead2eb284db67cb499";
const baseTree = "11dce33f87fcd0bd55a24c79dafad152e363acde";
const fixTree = "110282abeb9a9117a4a5ee2306304895c3e1b4e9";
const appBlobs = [
  [
    "apps/metre-web/src/a11y/dialog-focus-return.ts",
    "6cfedd470de1857a73c4eb366af571fd56c325e9",
    "cf497cb1a8cb5c356e94d78afc1e2a2800edd186",
  ],
  [
    "apps/metre-web/src/components/metre-app-dialog-focus.test.ts",
    "0c40bab0c4331c93c27442b173133247acbbe892",
    "790f22656a89a8b112900cd1d8c3720cfa426dc3",
  ],
  [
    "apps/metre-web/src/components/metre-app.ts",
    "97c2ba78095cbb40abcde94ccf7b5abccfa3c41e",
    "d37ffaa8f9f92cb4ab4c1d59a7a40e229c30afda",
  ],
  [
    "apps/metre-web/src/components/shortcuts-help/metre-shortcuts-help.ts",
    "f35223677f42c38c1f6fc5a2f98e1941872312bf",
    "0ccb5f789c091c7ebd7d4998f3c6725828d7da4a",
  ],
  [
    "apps/metre-web/src/components/topbar/metre-topbar.ts",
    "7a05dc33b107fc51871b1e0257bcf976db265d37",
    "154d14038c00bc9aaf2557055e558d1fb2da2751",
  ],
];
assert.equal(process.env.GITHUB_ACTIONS, "true", "dialog focus acceptance is CI-only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(process.env.RUNNER_OS, "Linux", "this fixture certifies Linux Chromium only");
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
assert.equal(git("rev-parse", "HEAD^{tree}"), target === base ? baseTree : fixTree);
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
    appBlobs.map(([file]) => file).toSorted(),
  );
}
for (const [file, oldBlob, newBlob] of appBlobs) {
  const expected = target === base ? oldBlob : newBlob;
  assert.equal(git("ls-tree", target, "--", file), `100644 blob ${expected}\t${file}`);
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
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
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

async function visibleHitPoint(page, button) {
  await button.waitFor({ state: "visible", timeout: 5000 });
  const box = await button.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(box && viewport && box.width > 0 && box.height > 0, "invisible actual button");
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  assert.ok(point.x >= 0 && point.x < viewport.width && point.y >= 0 &&
    point.y < viewport.height, "actual button center is outside the viewport");
  assert.ok(await button.evaluate((node, at) => {
    const hit = node.getRootNode().elementFromPoint(at.x, at.y);
    return hit === node || (hit !== null && node.contains(hit));
  }, point), "some other element owns the actual hit point");
  return point;
}

async function clickWithoutMouseFocus(page, opener) {
  const point = await visibleHitPoint(page, opener);
  // Exercise actual trusted Chromium mouse events. One fixture-only mousedown
  // cancellation recreates the no-click-focus precondition; it is not Safari.
  await opener.evaluate((node) => {
    const doc = node.ownerDocument;
    const view = doc.defaultView;
    const key = Symbol.for("metre-qa/help-pointer-witness");
    if (!view || view[key] || doc.activeElement !== doc.body) {
      throw new Error("a fresh unfocused document is required");
    }
    const witness = { down: null, click: null };
    view[key] = witness;
    node.addEventListener("mousedown", (event) => {
      event.preventDefault();
      witness.down = {
        trusted: event.isTrusted,
        primaryMouse: event.button === 0,
        atBody: doc.activeElement === doc.body,
        prevented: event.defaultPrevented,
      };
    }, { capture: true, once: true });
    node.addEventListener("click", (event) => {
      witness.click = {
        trusted: event.isTrusted,
        primaryMouse: event.button === 0,
        atBody: doc.activeElement === doc.body,
        detail: event.detail,
      };
    }, { capture: true, once: true });
  });
  await page.mouse.click(point.x, point.y);
  const witness = await page.evaluate(() => {
    const key = Symbol.for("metre-qa/help-pointer-witness");
    const record = window[key];
    delete window[key];
    return record;
  });
  assert.deepEqual(witness, {
    down: { trusted: true, primaryMouse: true, atBody: true, prevented: true },
    click: { trusted: true, primaryMouse: true, atBody: true, detail: 1 },
  }, "the real mouse sequence never established no-focus activation");
  return witness;
}

async function openHelp(page, source) {
  const opener = topButton(page, "快捷键一览");
  const originNode = await opener.elementHandle({ timeout: 5000 });
  assert.ok(originNode);
  let witness = null;
  let tabPresses = null;
  if (source === "pointer") {
    witness = await clickWithoutMouseFocus(page, opener);
  } else {
    tabPresses = await tabTo(page, opener, "Help");
    assert.ok(await active(opener), "ordinary Tab did not enter the Help trigger");
    await page.keyboard.press("Enter");
  }
  const component = page.locator("metre-app metre-shortcuts-help");
  const dialog = component.getByRole("dialog", { name: "快捷键一览", exact: true });
  await dialog.waitFor({ state: "visible", timeout: 5000 });
  const initial = dialog.getByRole("button", { name: "关闭", exact: true });
  assert.ok(await active(initial), "existing Help Close autofocus regressed");
  return { component, initial, opener, originNode, source, witness, tabPresses };
}

async function checkReturn(page, source, nextWidth, shot) {
  const firstWidth = page.viewportSize().width;
  const fromMode = firstWidth >= 920 ? "dock" : "overlay";
  const toMode = nextWidth >= 920 ? "dock" : "overlay";
  assert.notEqual(fromMode, toMode);
  await requireMode(page, fromMode);
  const { component, initial, opener, originNode, witness, tabPresses } =
    await openHelp(page, source);
  const before = await component.elementHandle();
  assert.ok(before);
  await shot("dialog-open");
  await page.setViewportSize({ width: nextWidth, height: 900 });
  await requireMode(page, toMode);
  assert.ok(await component.evaluate((node, original) => node === original, before),
    "layout switch replaced the open Help instance");
  assert.ok(await active(initial), "layout switch lost Close focus");
  await page.keyboard.press("Escape");
  await component.waitFor({ state: "detached", timeout: 5000 });
  assert.ok(await opener.evaluate((node, original) => node === original && node.isConnected, originNode),
    "layout changed the identity of the actual trigger");
  const returned = await active(opener);
  const shouldReturn = source === "keyboard" || phase === "candidate";
  assert.equal(returned, shouldReturn, "paired native-input focus return expectation did not match");
  if (shouldReturn) {
    await page.keyboard.press("Shift+Tab");
    assert.ok(await active(topButton(page, "打开设置")), "keyboard order did not resume at Help");
    await page.keyboard.press("Tab");
    assert.ok(await active(opener), "ordinary Tab did not land back on Help");
  }
  await shot("after-escape");
  return { firstWidth, nextWidth, fromMode, toMode, source, witness, tabPresses, returned };
}

async function checkIntentionalPointerClose(page, shot) {
  await requireMode(page, "overlay");
  const { component, initial, opener, witness } = await openHelp(page, "pointer");
  const intended = topButton(page, "切换日/夜主题");
  const intendedNode = await intended.elementHandle({ timeout: 5000 });
  assert.ok(intendedNode);
  // This is the explicit host decision under test, not a repair after dismissal.
  await component.evaluate((node, chosen) => {
    node.addEventListener("close-requested", () => chosen.focus({ preventScroll: true }),
      { once: true });
  }, intendedNode);
  const point = await visibleHitPoint(page, initial);
  await page.mouse.click(point.x, point.y);
  await component.waitFor({ state: "detached", timeout: 5000 });
  assert.ok(await active(intended), "Help stole the host's deliberately chosen destination");
  assert.equal(await active(opener), false);
  await shot("intentional-return-preserved");
  return { source: "pointer", witness, destinationHeld: true };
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
  const results = [];
  for (const [width, theme, flow, nextWidth] of [
    [1440, "day", "pointer", 820],
    [820, "day", "keyboard", 1440],
    [820, "day", "intentional-pointer-close", 820],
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
    page.setDefaultTimeout(6000);
    page.setDefaultNavigationTimeout(12_000);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const shot = (suffix) =>
      page.screenshot({
        path: path.join(out, `metre-help-pointer-${phase}-${flow}-${width}-${theme}-${suffix}.png`),
        animations: "disabled",
      });
    try {
      await page.addInitScript((mode) => localStorage.setItem("pk.metre.theme.mode", mode), theme);
      await page.goto(`${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`);
      await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
      const color = theme === "night" ? "dark" : "light";
      await page.locator(`html[data-theme="${color}"]`).waitFor({ state: "attached" });
      let receipt;
      if (flow === "intentional-pointer-close") {
        receipt = await checkIntentionalPointerClose(page, shot);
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
      const scenario = { width, theme, flow, ...receipt };
      results.push(scenario);
      console.log(JSON.stringify({ target, phase, ...scenario }));
    } catch (error) {
      await shot("debug");
      throw error;
    } finally {
      await context.close();
    }
  }
  const receipt = { target, phase, helper, toolBlob, engine: "linux-chromium",
    browserVersion: browser.version(), simulatedMacNoClickFocus: true, cases: results };
  fs.writeFileSync(path.join(out, `metre-help-pointer-${phase}.json`), JSON.stringify(receipt, null, 2));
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
