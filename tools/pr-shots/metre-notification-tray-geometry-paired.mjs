#!/usr/bin/env node
// Paired baseline/fix evidence for the native Metre notification tray at capacity.
// No mocked layout, viewport repair, focus tricks, or notification actions.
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
const script = "tools/pr-shots/metre-notification-tray-geometry-paired.mjs";
const baseline = "167c24a930ff301a14a9f35df3eb8fd4a1998b21";
const fixed = "f88eac523e7c0b6486d81bb33b06dc667db62b36";
const productBlobs = new Map([
  [
    "apps/metre-web/src/components/metre-app/live-overlays.ts",
    "71a382ffa264e20352128adc41e57b73006ec147",
  ],
  [
    "apps/metre-web/src/components/metre-app/live-overlays.test.ts",
    "bf2922e81f3faee76cfc06a04ff90693c18c7d3e",
  ],
]);
assert.equal(process.env.GITHUB_ACTIONS, "true", "notification geometry is hosted-only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch", "dispatch an exact app SHA");
assert.equal(process.env.SHOTS_MODE, "bare", "use the real standalone mock");
assert.ok(!process.argv.includes("--skip-build"), "fresh reviewed source build required");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const helper = process.env.GITHUB_SHA;
assert.match(helper ?? "", /^[0-9a-f]{40}$/, "full trusted helper SHA required");
const target = event.inputs?.sha;
assert.ok(
  target === baseline || target === fixed,
  "accept only exact reviewed base and anchor-only fix",
);
const proofPhase = target === baseline ? "baseline" : "candidate";
assert.equal(event.inputs?.script, script, "wrong capture script");
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), target, "wrong application checkout");
if (proofPhase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", target), `${target} ${baseline}`);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", baseline, target).split("\n").toSorted(),
    [...productBlobs.keys()].toSorted(),
    "do not include focus or topbar changes",
  );
  for (const [file, blob] of productBlobs) {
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
    baseline,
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

function measure(page) {
  return page.evaluate(() => {
    const rect = (node) => {
      if (!node) {
        return null;
      }
      const { x, y, width, height, left, top, right, bottom } = node.getBoundingClientRect();
      return { x, y, width, height, left, top, right, bottom };
    };
    const viewport = {
      left: 0,
      top: 0,
      right: document.documentElement.clientWidth,
      bottom: document.documentElement.clientHeight,
    };
    const contains = (outer, inner) =>
      Boolean(inner) &&
      inner.width > 0 &&
      inner.height > 0 &&
      inner.left >= outer.left &&
      inner.top >= outer.top &&
      inner.right <= outer.right &&
      inner.bottom <= outer.bottom;
    const overlap = (a, b) => ({
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    });
    const deepHit = (x, y) => {
      let node = document.elementFromPoint(x, y);
      for (let depth = 0; depth < 12; depth++) {
        const nested = node?.shadowRoot?.elementFromPoint?.(x, y);
        if (!nested || nested === node) {
          break;
        }
        node = nested;
      }
      return node;
    };
    const within = (parent, node) => {
      for (
        let current = node;
        current;
        current = current.parentElement || current.getRootNode().host
      ) {
        if (current === parent) {
          return true;
        }
      }
      return false;
    };
    function hitPoint(node, outer) {
      const box = rect(node);
      if (!box || !node.isConnected) {
        return null;
      }
      const visible = overlap(outer, box);
      if (visible.right - visible.left < 1 || visible.bottom - visible.top < 1) {
        return null;
      }
      for (const fx of [0.5, 0.25, 0.75]) {
        for (const fy of [0.5, 0.25, 0.75]) {
          const x = visible.left + fx * (visible.right - visible.left);
          const y = visible.top + fy * (visible.bottom - visible.top);
          if (within(node, deepHit(x, y))) {
            return { x, y };
          }
        }
      }
      return null;
    }
    const controls = (root, outer) =>
      [...(root?.querySelectorAll("button") ?? [])].map((btn) => {
        const bounds = rect(btn);
        return {
          name:
            btn.getAttribute("aria-label") ?? (btn.textContent || "").trim().replace(/\s+/g, " "),
          disabled: btn.disabled,
          bounds,
          inVisibleBox: contains(outer, bounds),
          pointer: hitPoint(btn, outer),
        };
      });

    const app = document.querySelector("metre-app");
    const appRoot = app?.shadowRoot;
    const topbar = appRoot?.querySelector("metre-topbar");
    const topRoot = topbar?.shadowRoot;
    const bell = topRoot?.querySelector(".notifications-button");
    const lay = appRoot?.querySelector("metre-live-layout");
    const center = appRoot?.querySelector("metre-notification-center");
    const bellRect = rect(bell);
    const trayRect = rect(center);
    const topbarBox = rect(topbar);
    const topbarVisible = topbarBox ? overlap(viewport, topbarBox) : viewport;
    const answer = {
      viewport,
      window: {
        width: window.innerWidth,
        height: window.innerHeight,
        scroll: [window.scrollX, window.scrollY],
      },
      mode: lay?.getAttribute("split-mode"),
      fixtures: {
        boardDone: app?.model.boardSnapshot?.voices?.filter(({ mark }) => mark === "done").length,
        store: app?.model.notifications?.length,
        ordinaryUnread: app?.model.notifications?.filter(
          ({ kind, read, count: merges }) =>
            kind === "task_complete" && read === false && merges === 1,
        ).length,
        runningSessions: app?.model.sessions?.filter(({ hasActiveRun }) => hasActiveRun === true)
          .length,
      },
      topbar: topbarBox,
      bell: bellRect,
      bellHit: hitPoint(bell, viewport),
      badge: topRoot?.querySelector(".unread-badge")?.textContent.trim(),
      running: topRoot?.querySelector(".running-pill")?.textContent.trim().replace(/\s+/g, " "),
      topbarControls: controls(topRoot, topbarVisible),
      tray: null,
    };
    if (!center || !trayRect || !center.shadowRoot) {
      return answer;
    }

    const trayCSS = getComputedStyle(center);
    const scrollLeftEdge = trayRect.left + center.clientLeft;
    const scrollTopEdge = trayRect.top + center.clientTop;
    const scrollPort = {
      left: scrollLeftEdge,
      top: scrollTopEdge,
      right: scrollLeftEdge + center.clientWidth,
      bottom: scrollTopEdge + center.clientHeight,
    };
    const visiblePort = overlap(viewport, scrollPort);
    const rows = [...center.shadowRoot.querySelectorAll("ul li")];
    const first = rows[0];
    const last = rows.at(-1);
    const toolbar = center.shadowRoot.querySelector(".toolbar");
    const rowEvidence = (row) => {
      if (!row) {
        return null;
      }
      const bounds = rect(row);
      return {
        title: row.getAttribute("aria-label"),
        bounds,
        whole: contains(visiblePort, bounds),
        vertical: bounds.top >= visiblePort.top && bounds.bottom <= visiblePort.bottom,
        controls: controls(row, visiblePort),
      };
    };
    answer.tray = {
      bounds: trayRect,
      css: {
        position: trayCSS.position,
        width: trayCSS.width,
        maxHeight: trayCSS.maxHeight,
        overflowY: trayCSS.overflowY,
        boxSizing: trayCSS.boxSizing,
      },
      anchor: {
        inlineTop: center.style.top,
        inlineRight: center.style.right,
        gapFromBell: bellRect ? trayRect.top - bellRect.bottom : null,
        rightDeltaFromBell: bellRect ? trayRect.right - bellRect.right : null,
      },
      clipped: {
        left: Math.max(0, viewport.left - trayRect.left),
        right: Math.max(0, trayRect.right - viewport.right),
        top: Math.max(0, viewport.top - trayRect.top),
        bottom: Math.max(0, trayRect.bottom - viewport.bottom),
      },
      scroll: {
        x: center.scrollLeft,
        y: center.scrollTop,
        height: center.scrollHeight,
        clientHeight: center.clientHeight,
        visiblePort,
        wheelPoint: hitPoint(center, visiblePort),
      },
      rows: rows.length,
      unread: rows.filter((row) => row.getAttribute("data-read") === "false").length,
      toolbar: controls(toolbar, visiblePort),
      first: rowEvidence(first),
      last: rowEvidence(last),
    };
    return answer;
  });
}

function requireFixture(data, width) {
  assert.equal(data.window.width, width, "exact browser viewport required");
  assert.equal(data.window.height, 900);
  assert.equal(data.mode, "overlay", "390/820 standalone should remain in overlay mode");
  assert.equal(data.badge, String(count));
  assert.equal(data.running, "在跑 1");
  assert.deepEqual(data.fixtures, {
    boardDone: count,
    store: count,
    ordinaryUnread: count,
    runningSessions: 1,
  });
  if (data.tray) {
    assert.equal(data.tray.rows, count);
    assert.equal(data.tray.unread, count, "do not read or mutate alerts");
    assert.equal(data.tray.first?.title, noticeTitles.at(-1));
    assert.equal(data.tray.last?.title, noticeTitles[0]);
  }
}

function requirePairedEvidence(before, opened, final, width) {
  assert.ok(
    before.bellHit && before.bell,
    "ordinary hit-test did not reach the native notification bell",
  );
  for (const data of [before, opened, final]) {
    assert.deepEqual(data.viewport, { left: 0, top: 0, right: width, bottom: 900 });
    assert.deepEqual(data.window.scroll, [0, 0], "tray action scrolled the main document");
  }
  for (const tray of [opened.tray, final.tray]) {
    assert.ok(tray, "native tray was not mounted");
    assert.equal(tray.css.boxSizing, "content-box", "this patch must not change tray sizing CSS");
    assert.equal(tray.css.overflowY, "auto");
    assert.equal(tray.css.width, "360px");
    assert.equal(tray.css.maxHeight, "480px");
    assert.equal(tray.bounds.width, 362);
    assert.equal(tray.bounds.height, 482);
    assert.equal(tray.bounds.top, 44, "preserve the bell's vertical alignment");
    assert.equal(tray.clipped.right + tray.clipped.top + tray.clipped.bottom, 0);
  }
  assert.equal(opened.tray.scroll.y, 0, "tray did not start at the first row");
  assert.ok(
    opened.tray.first?.vertical && final.tray.last?.vertical,
    "first or last row not vertically reached",
  );
  assert.ok(
    final.tray.scroll.y > 0 &&
      Math.abs(final.tray.scroll.height - final.tray.scroll.clientHeight - final.tray.scroll.y) <=
        1,
    "ordinary wheel did not reach the bottom of the actual tray",
  );
  for (const actions of [
    opened.tray.toolbar,
    opened.tray.first.controls,
    final.tray.last.controls,
  ]) {
    assert.equal(actions.length, 2);
    assert.ok(
      actions.every((button) => !button.disabled && button.inVisibleBox && button.pointer),
      "accessible actions must still hit",
    );
  }
  if (width === 820) {
    assert.equal(
      opened.tray.anchor.inlineRight,
      "127px",
      "wide control must keep the measured bell alignment",
    );
    assert.equal(opened.tray.bounds.left, 331);
    assert.ok(Math.abs(opened.tray.anchor.rightDeltaFromBell) <= 0.5);
  }
  if (width === 390 && proofPhase === "baseline") {
    for (const tray of [opened.tray, final.tray]) {
      assert.equal(tray.bounds.left, -9, "the measured baseline defect did not reproduce");
      assert.equal(tray.clipped.left, 9);
    }
    assert.equal(opened.tray.first.whole, false);
    assert.equal(final.tray.last.whole, false);
  } else {
    if (width === 390) {
      assert.equal(opened.tray.anchor.inlineRight, "16px");
      assert.ok(
        opened.tray.bounds.left >= 12 && final.tray.bounds.left >= 12,
        "narrow tray must retain the left gutter",
      );
    }
    assert.equal(opened.tray.clipped.left, 0);
    assert.equal(final.tray.clipped.left, 0);
    assert.ok(opened.tray.first.whole && final.tray.last.whole, "tray still cuts off a notice");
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
    payload: { nonce: "notification-geometry-fixture" },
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

async function captureLastRow(page, initial) {
  const gestures = [];
  let current = initial;
  for (let index = 0; index < 14 && !current.tray.last?.vertical; index++) {
    const { y, height, clientHeight, wheelPoint } = current.tray.scroll;
    const distance = Math.min(640, height - clientHeight - y);
    if (!wheelPoint || distance < 1) {
      break; // A measured result, not permission to reposition the document.
    }
    await page.mouse.move(wheelPoint.x, wheelPoint.y);
    await page.mouse.wheel(0, distance);
    await page
      .waitForFunction(
        (oldY) =>
          document
            .querySelector("metre-app")
            ?.shadowRoot?.querySelector("metre-notification-center")?.scrollTop > oldY,
        y,
        { timeout: 1800 },
      )
      .catch(() => {});
    const next = await measure(page);
    gestures.push({ wheel: distance, yBefore: y, yAfter: next.tray.scroll.y, point: wheelPoint });
    current = next;
    if (current.tray.scroll.y <= y) {
      break;
    }
  }
  return { final: current, gestures };
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const width of [390, 820]) {
    const fixture = { phase: "run", boardPhases: [], denied: [] };
    activeFixture = fixture;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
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
        path: path.join(out, `notification-geometry-${proofPhase}-${width}-day-${name}.png`),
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
      // The real gateway polling sequence supplies the only state change.
      // No app-model assignment, clock shortcut, or DOM manipulation is used.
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
      assert.ok(fixture.boardPhases.includes("run") && fixture.boardPhases.includes("done"));
      await page.waitForFunction((expected) => {
        const root = document
          .querySelector("metre-app")
          ?.shadowRoot?.querySelector("metre-topbar")?.shadowRoot;
        return root?.querySelector(".unread-badge")?.textContent.trim() === String(expected);
      }, count);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const before = await measure(page);
      requireFixture(before, width);
      assert.equal(before.tray, null, "tray already open before native bell");
      await shot("closed");
      console.log(
        JSON.stringify({
          app: target,
          phase: proofPhase,
          width,
          state: "closed",
          boardPhases: fixture.boardPhases,
          ...before,
        }),
      );

      assert.ok(
        before.bellHit,
        "cannot claim visible geometry without actually hitting the native bell",
      );
      await page.mouse.click(before.bellHit.x, before.bellHit.y);
      const center = page.locator("metre-app metre-notification-center");
      await center.waitFor({ state: "attached", timeout: 5000 });
      const opened = await measure(page);
      requireFixture(opened, width);
      assert.ok(opened.tray, "native bell did not yield a mounted notification tray");
      await shot("open");
      console.log(
        JSON.stringify({ app: target, phase: proofPhase, width, state: "open", ...opened }),
      );

      const { final, gestures } = await captureLastRow(page, opened);
      requireFixture(final, width);
      await shot("last-row-scroll");
      console.log(
        JSON.stringify({
          app: target,
          phase: proofPhase,
          width,
          state: "last-row-scroll",
          gestures,
          ...final,
        }),
      );
      requirePairedEvidence(before, opened, final, width);
      assert.deepEqual(fixture.denied, [], "read-only fixture attempted a write");
      assert.deepEqual(pageErrors, []);
    } catch (error) {
      await shot("debug");
      throw error;
    } finally {
      await context.close();
      activeFixture = null;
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
