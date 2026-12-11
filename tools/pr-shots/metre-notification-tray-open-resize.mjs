#!/usr/bin/env node
// Paired native Metre evidence: keep one tray open and focused during 820 → 390 → 820.
// Never activate notification, configuration, permission, or model controls.
// Existing hosted bare workflow and the ordinary stock 471 loopback bootstrap.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = "tools/pr-shots/metre-notification-tray-open-resize.mjs";
// Exact merged #794 and #796 baseline, independent resize child, and reviewed source blobs.
const pins = Object.freeze({
  baseline: "1d4f2a2086ddb7ebe27383592110317224f41deb",
  candidate: "eb0110a419a80e1689596ced2b8c99f9c297b0f1",
  candidateBlobs: Object.freeze({
    "apps/metre-web/src/components/metre-app.ts": "ec88aca4c6ed04722cae4ae8b29100a75e91fb7a",
    "apps/metre-web/src/components/metre-app-notification-open-resize.test.ts":
      "8936c5bcd28b5e8277a1899a99844c924c0ce569",
  }),
});
const requiredParents = [
  "f88eac523e7c0b6486d81bb33b06dc667db62b36", // #794 placement
  "c40ae888c1731e6c1b09a88976a1eb11905165d0", // #796 focus
];
for (const [label, sha] of [
  ["public main baseline", pins.baseline],
  ["independent resize commit", pins.candidate],
  ...Object.entries(pins.candidateBlobs),
]) {
  assert.match(sha ?? "", /^[0-9a-f]{40}$/, `unreviewed open-resize pin: ${label}`);
}
assert.notEqual(pins.baseline, pins.candidate);
assert.equal(process.env.GITHUB_ACTIONS, "true", "notification resize is hosted-only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch", "dispatch an exact app SHA");
assert.equal(process.env.SHOTS_MODE, "bare", "use the real standalone mock");
assert.ok(!process.argv.includes("--skip-build"), "fresh reviewed source build required");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const helper = process.env.GITHUB_SHA;
assert.match(helper ?? "", /^[0-9a-f]{40}$/, "full trusted helper SHA required");
const target = event.inputs?.sha;
assert.ok(
  target === pins.baseline || target === pins.candidate,
  "accept only exact reviewed open-resize baseline and fix",
);
const proofPhase = target === pins.baseline ? "baseline" : "candidate";
assert.equal(event.inputs?.script, script, "wrong capture script");
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), target, "wrong application checkout");
for (const commit of requiredParents) {
  git("merge-base", "--is-ancestor", commit, pins.baseline);
}
if (proofPhase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", target), `${target} ${pins.baseline}`);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", pins.baseline, target).split("\n").toSorted(),
    Object.keys(pins.candidateBlobs).toSorted(),
    "do not include other notifications, topbar, permissions, or workflow changes",
  );
  for (const [file, blob] of Object.entries(pins.candidateBlobs)) {
    assert.equal(git("ls-tree", target, "--", file), `100644 blob ${blob}\t${file}`);
  }
}
const toolBlob = git("rev-parse", "--verify", `${helper}:${script}`);
assert.equal(git("hash-object", "--no-filters", script), toolBlob, "wrong trusted helper bytes");
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "app source changed after checkout",
);
const { MAX_NOTIFICATIONS } =
  await import("../../apps/metre-web/src/components/notifications/notification-store.ts");
assert.equal(
  MAX_NOTIFICATIONS,
  50,
  "recheck the real queue limit before running another stress fixture",
);
console.log(
  JSON.stringify({
    app: target,
    phase: proofPhase,
    baseline: pins.baseline,
    helper,
    toolBlob,
    noticeCap: MAX_NOTIFICATIONS,
  }),
);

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
const count = MAX_NOTIFICATIONS;
const noticeTitles = Array.from(
  { length: count },
  (_, index) => `样例任务 ${String(index + 1).padStart(2, "0")}：核对文件`,
);
const startedAt = NOW - 60000;
function completionSnapshot(mark) {
  return {
    generatedAt: mark === "run" ? startedAt : NOW,
    voices: noticeTitles.map((title, index) =>
      voice(`agent:main:subagent:notification-fixture-${index + 1}`, title, {
        mark,
        doing: mark === "run",
        startedAt,
        endedAt: mark === "done" ? NOW : null,
      }),
    ),
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
    usage,
    rawCount: count,
    lastSequence: mark === "run" ? 1 : 2,
  };
}
const boardStates = { run: completionSnapshot("run"), done: completionSnapshot("done") };
const sessions = [
  {
    key: SESSION_KEY,
    label: SESSION_LABEL,
    updatedAt: NOW,
    model: "gpt-5.5",
    hasActiveRun: true,
  },
];

function reply(method, params, phase) {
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
      return boardStates[phase];
    case "metre.board.pendingCount":
      return { count: 0 };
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

let activeFixture = null;
const wss = new WebSocketServer({ server });
const mutatingRpc =
  /^(?:chat\.(?:send|abort)|sessions\.(?:patch|delete|archive|reset|create)|thread\.pending\.(?:resolve|cancel)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|metre\.subagent\.stop|agents\.bridge\.(?:start|sendTurn|stop|respondApproval)|pinkie\.guard\.(?:unlock|lock))$/;
wss.on("connection", (socket) => {
  const fixture = activeFixture;
  if (!fixture) {
    socket.close(1008, "isolated capture only");
    return;
  }
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({
    type: "event",
    event: "connect.challenge",
    payload: { nonce: "notification-open-resize-fixture" },
  });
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
    const { method, params } = frame;
    if (
      mutatingRpc.test(method) ||
      (method === "pinkie.metre.memory" && params?.action !== "list")
    ) {
      fixture.denied.push(method);
      send({ type: "res", id: frame.id, ok: false, error: { code: "fixture-read-only" } });
      return;
    }
    if (method === "metre.board.snapshot") {
      fixture.boardPhases.push(fixture.phase);
    }
    const payload =
      method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }
        : reply(method, params, fixture.phase);
    send(
      payload === undefined
        ? { type: "res", id: frame.id, ok: false, error: { code: "unavailable" } }
        : { type: "res", id: frame.id, ok: true, payload },
    );
  });
});

await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
port = server.address().port;
const origin = `http://127.0.0.1:${port}`;

function observe(page, handles) {
  return page.evaluate(({ trayHandle, controlHandle }) => {
    const app = document.querySelector("metre-app");
    const root = app?.shadowRoot;
    const topbar = root?.querySelector("metre-topbar")?.shadowRoot;
    const bell = topbar?.querySelector(".notifications-button");
    const tray = root?.querySelector("metre-notification-center");
    const inner = tray?.shadowRoot;
    const firstControl = inner?.querySelector(".toolbar button");
    const box = (node) => {
      if (!node) {
        return null;
      }
      const { x, y, left, top, right, bottom, width, height } = node.getBoundingClientRect();
      return { x, y, left, top, right, bottom, width, height };
    };
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) {
      focused = focused.shadowRoot.activeElement;
    }
    let actionAtCenter = false;
    const controlRect = box(firstControl);
    if (controlRect) {
      const x = (controlRect.left + controlRect.right) / 2;
      const y = (controlRect.top + controlRect.bottom) / 2;
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot?.elementFromPoint) {
        const child = hit.shadowRoot.elementFromPoint(x, y);
        if (!child || child === hit) {
          break;
        }
        hit = child;
      }
      actionAtCenter = hit === firstControl || Boolean(hit && firstControl.contains(hit));
    }
    return {
      viewport: [innerWidth, innerHeight],
      visibleViewport: [
        document.documentElement.clientWidth,
        document.documentElement.clientHeight,
      ],
      windowScroll: [scrollX, scrollY],
      mode: root?.querySelector("metre-live-layout")?.getAttribute("split-mode"),
      bell: box(bell),
      tray: box(tray),
      inline: { right: tray?.style.right, top: tray?.style.top },
      trayConnected: Boolean(tray?.isConnected),
      sameOpenTray: Boolean(tray && tray === trayHandle),
      sameAction: Boolean(firstControl && firstControl === controlHandle),
      actionFocused: Boolean(firstControl && focused === firstControl),
      actionHittable: actionAtCenter,
      actionName: firstControl?.textContent.trim(),
      badge: topbar?.querySelector(".unread-badge")?.textContent.trim(),
      running: topbar?.querySelector(".running-pill")?.textContent.trim(),
      notices: app?.model.notifications?.length ?? 0,
      unread: inner?.querySelectorAll('li[data-read="false"]').length ?? 0,
      localActions: window.notificationResizeActions ?? [],
    };
  }, handles);
}

// Independent oracle: measure the real rendered tray and the browser's bell.
// Honor #794's 12px gutter and existing six-pixel vertical gap.
function expectedAnchor(observed) {
  const [viewWidth] = observed.viewport;
  const capRight = Math.max(0, viewWidth - observed.tray.width - 12);
  return {
    right: Math.min(Math.max(0, Math.round(viewWidth - observed.bell.right)), capRight),
    top: Math.max(0, Math.round(observed.bell.bottom + 6)),
  };
}

function checkSameInteraction(data, w) {
  assert.deepEqual(data.viewport, [w, 900]);
  assert.deepEqual(data.visibleViewport, [w, 900]);
  assert.deepEqual(data.windowScroll, [0, 0], "resizing cannot compensate by moving the document");
  assert.equal(data.mode, "overlay");
  assert.ok(data.trayConnected && data.sameOpenTray, "the original tray must never remount");
  assert.ok(
    data.sameAction && data.actionFocused,
    "the original focused action must remain focused",
  );
  assert.equal(data.actionName, "全部标为已读");
  assert.equal(data.badge, "50");
  assert.equal(data.running, "在跑 1");
  assert.equal(data.notices, 50);
  assert.equal(data.unread, 50);
  assert.deepEqual(data.localActions, [], "do not activate read/clear or any other action");
  assert.equal(data.tray.width, 362, "measure both borders of the real tray");
  assert.equal(data.tray.height, 482, "50 actual notices must still scroll inside the tray");
}

function checkReanchored(data) {
  const want = expectedAnchor(data);
  assert.deepEqual(data.inline, { right: `${want.right}px`, top: `${want.top}px` });
  assert.equal(data.tray.x, data.viewport[0] - want.right - data.tray.width);
  assert.equal(data.tray.y, want.top);
  assert.ok(data.tray.left >= 12 && data.tray.right <= data.viewport[0], "left/right paint clips");
  assert.ok(data.tray.top >= 0 && data.tray.bottom <= data.viewport[1], "top/bottom paint clips");
  assert.equal(data.actionHittable, true, "focused real action is visually hittable");
}

function decide(start, narrow, restored) {
  checkSameInteraction(start, 820);
  checkSameInteraction(narrow, 390);
  checkSameInteraction(restored, 820);
  checkReanchored(start);
  checkReanchored(restored);
  assert.deepEqual(restored.inline, start.inline);
  assert.deepEqual(restored.tray, start.tray);
  if (proofPhase === "candidate") {
    checkReanchored(narrow);
    assert.notEqual(
      narrow.inline.right,
      start.inline.right,
      "must remeasure, not retain wide offset",
    );
  } else {
    assert.deepEqual(narrow.inline, start.inline, "baseline no longer reproduces stale offset");
    assert.notEqual(Number(narrow.inline.right.slice(0, -2)), expectedAnchor(narrow).right);
    assert.ok(narrow.tray.left < 0, "baseline must reproduce the real clipped edge after resize");
  }
}

async function resizeAndObserve(page, width, handles) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForFunction((wanted) => innerWidth === wanted, width);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  return observe(page, handles);
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const fixture = { phase: "run", boardPhases: [], denied: [] };
  activeFixture = fixture;
  const context = await browser.newContext({
    viewport: { width: 820, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  await context.routeWebSocket("**", async (socket) => {
    const address = new URL(socket.url());
    if (
      address.origin === origin.replace(/^http:/, "ws:") &&
      ["/", "/ws"].includes(address.pathname)
    ) {
      socket.connectToServer();
    } else {
      await socket.close({ code: 1008, reason: "loopback fixture only" });
    }
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const shot = (name) =>
    page.screenshot({
      path: path.join(out, `notification-open-resize-${proofPhase}-${name}.png`),
    });
  try {
    await page.addInitScript(() => localStorage.setItem("pk.metre.theme.mode", "day"));
    await page.goto(`${origin}/metre/?theme=day&session=${encodeURIComponent(SESSION_KEY)}`);
    await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
    await page.waitForFunction(
      (expected) => {
        const model = document.querySelector("metre-app")?.model;
        const voices = model?.boardSnapshot?.voices;
        return (
          voices?.length === expected &&
          voices.every(({ mark }) => mark === "run") &&
          model.notifications?.length === 0 &&
          model.sessions?.some(({ hasActiveRun }) => hasActiveRun === true)
        );
      },
      count,
      { timeout: 30000 },
    );
    fixture.phase = "done";
    await page.waitForFunction(
      (expected) => {
        const model = document.querySelector("metre-app")?.model;
        return (
          model?.notifications?.length === expected &&
          model.boardSnapshot?.voices?.length === expected &&
          model.boardSnapshot.voices.every(({ mark }) => mark === "done")
        );
      },
      count,
      { timeout: 38000 },
    );
    await page.waitForFunction(() => {
      const root = document
        .querySelector("metre-app")
        ?.shadowRoot?.querySelector("metre-topbar")?.shadowRoot;
      return root?.querySelector(".unread-badge")?.textContent.trim() === "50";
    });
    assert.ok(fixture.boardPhases.includes("run") && fixture.boardPhases.includes("done"));
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.evaluate(() => {
      window.notificationResizeActions = [];
      const app = document.querySelector("metre-app");
      for (const action of [
        "metre-notification-mark-read",
        "metre-notification-mark-all-read",
        "metre-notification-clear",
        "metre-notification-clear-all",
      ]) {
        app.addEventListener(action, () => window.notificationResizeActions.push(action));
      }
    });

    const bell = page.locator("metre-topbar .notifications-button");
    const tray = page.locator("metre-notification-center");
    await bell.click();
    await tray.locator(".notification-region:focus").waitFor();
    // Reach the action naturally from the notification region. Do not click or activate it.
    const first = tray.locator(".toolbar button").first();
    await page.keyboard.press("Tab");
    assert.equal(await first.evaluate((node) => node.matches(":focus")), true);
    const handles = {
      trayHandle: await tray.elementHandle(),
      controlHandle: await first.elementHandle(),
    };
    try {
      const start = await observe(page, handles);
      await shot("start-820-day");
      const narrow = await resizeAndObserve(page, 390, handles);
      await shot("resized-390-day");
      const restored = await resizeAndObserve(page, 820, handles);
      await shot("restored-820-day");
      console.log(
        JSON.stringify({ app: target, phase: proofPhase, helper, start, narrow, restored }),
      );
      decide(start, narrow, restored);
      assert.deepEqual(fixture.denied, [], "read-only fixture attempted a write");
      assert.deepEqual(pageErrors, []);
    } finally {
      await handles.trayHandle.dispose();
      await handles.controlHandle.dispose();
    }
  } finally {
    await context.close();
    activeFixture = null;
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
