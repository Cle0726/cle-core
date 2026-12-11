#!/usr/bin/env node
// Paired keyboard evidence for the native Metre notification tray at 820px.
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
const script = "tools/pr-shots/metre-notification-tray-explicit-focus.mjs";
const baseline = "023e405bb4d6922042784785f4a80ff59fda19aa";
const fixed = "c40ae888c1731e6c1b09a88976a1eb11905165d0";
const productBlobs = new Map([
  ["apps/metre-web/src/components/metre-app.ts", "31b00027a1616cb3927a7cd4aaf7e13533569b38"],
  [
    "apps/metre-web/src/components/notifications/metre-notification-center.ts",
    "c7734418675617beeb168612f25e8c7907d94d94",
  ],
  [
    "apps/metre-web/src/components/metre-app-notification-focus.test.ts",
    "980253158c160fc00d9d0aa9b4c64c0b4f811a0a",
  ],
]);
assert.equal(process.env.GITHUB_ACTIONS, "true", "notification focus is hosted-only");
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
  "accept only exact reviewed base and focus-only fix",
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
    "do not include geometry or topbar changes",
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
    payload: { nonce: "notification-focus-fixture" },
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

function snapshotFocus(page) {
  return page.evaluate(() => {
    const app = document.querySelector("metre-app");
    const root = app?.shadowRoot;
    const toolbar = root?.querySelector("metre-topbar")?.shadowRoot;
    const tray = root?.querySelector("metre-notification-center");
    const inner = tray?.shadowRoot;
    const bell = toolbar?.querySelector(".notifications-button");
    const sidebar = [...(toolbar?.querySelectorAll("button") ?? [])].find(
      (button) => button.getAttribute("aria-label") === "切换侧边栏",
    );
    const region = inner?.querySelector(".notification-region");
    const actions = [...(inner?.querySelectorAll(".toolbar button") ?? [])];
    let focused = document.activeElement;
    for (let depth = 0; depth < 12; depth++) {
      const nested = focused?.shadowRoot?.activeElement;
      if (!nested || nested === focused) {
        break;
      }
      focused = nested;
    }
    const hit = (node) => {
      if (!node?.isConnected || node.disabled) {
        return false;
      }
      const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
      if (
        width <= 0 ||
        height <= 0 ||
        left < 0 ||
        right > innerWidth ||
        top < 0 ||
        bottom > innerHeight
      ) {
        return false;
      }
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      let found = document.elementFromPoint(x, y);
      for (let depth = 0; depth < 12; depth++) {
        const nested = found?.shadowRoot?.elementFromPoint(x, y);
        if (!nested || nested === found) {
          break;
        }
        found = nested;
      }
      return node === found || node.contains(found);
    };
    const name = (button) =>
      button.getAttribute("aria-label") ?? button.textContent.trim().replace(/\s+/g, " ");
    return {
      viewport: [innerWidth, innerHeight],
      scroll: [scrollX, scrollY],
      open: Boolean(tray),
      region: region
        ? { label: region.getAttribute("aria-label"), tabIndex: region.tabIndex }
        : null,
      focus:
        focused === bell
          ? "bell"
          : focused === sidebar
            ? "sidebar"
            : focused === region
              ? "region"
              : actions.includes(focused)
                ? `action-${actions.indexOf(focused)}`
                : focused === document.body || focused === document.documentElement || !focused
                  ? "document"
                  : String(focused.tagName).toLowerCase(),
      bellHit: hit(bell),
      sidebarHit: hit(sidebar),
      controls: [...(toolbar?.querySelectorAll("button") ?? [])].map((button) => [
        name(button),
        hit(button),
      ]),
      actions: actions.map((button) => [name(button), hit(button)]),
      badge: toolbar?.querySelector(".unread-badge")?.textContent.trim(),
      running: toolbar?.querySelector(".running-pill")?.textContent.trim(),
      notices: app?.model.notifications?.length ?? 0,
      nUnread: inner?.querySelectorAll('li[data-read="false"]').length ?? 0,
      trayActions: window.notificationFocusEvidence?.actions ?? [],
      deliberateFocus: window.notificationFocusEvidence?.deliberateFocus ?? null,
      pointer: window.notificationFocusEvidence?.pointer ?? null,
    };
  });
}

function expectIntact(data, shouldOpen) {
  assert.deepEqual(data.viewport, [820, 900]);
  assert.deepEqual(data.scroll, [0, 0]);
  assert.equal(data.open, shouldOpen);
  assert.equal(data.badge, "50");
  assert.equal(data.notices, 50);
  assert.equal(data.running, "在跑 1");
  assert.deepEqual(data.trayActions, [], "proof must not click or send notification actions");
  if (shouldOpen) {
    assert.equal(data.nUnread, 50);
    assert.deepEqual(data.actions, [
      ["全部标为已读", true],
      ["清空", true],
    ]);
  } else {
    assert.equal(data.nUnread, 0);
    assert.equal(data.bellHit, true);
    assert.equal(data.sidebarHit, true);
    assert.equal(data.controls.length, 10);
    assert.ok(
      data.controls.every(([, hittable]) => hittable),
      "real 820 topbar controls must be reachable",
    );
  }
}

function compareFocus(which, data) {
  const candidate = proofPhase === "candidate";
  if (which === "opened") {
    assert.equal(data.focus, candidate ? "region" : "bell");
    assert.deepEqual(data.region, candidate ? { label: "通知中心", tabIndex: -1 } : null);
  } else if (which === "escape") {
    assert.equal(data.focus, candidate ? "bell" : "document");
  } else if (which === "deliberate") {
    assert.deepEqual(data.deliberateFocus, { defaultPrevented: true, trusted: true, moved: true });
    assert.equal(data.focus, "sidebar", "closing must not steal explicitly moved focus");
  } else {
    assert.fail(`unrecognized focus proof step ${which}`);
  }
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const width = 820;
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
      path: path.join(out, `notification-explicit-focus-${proofPhase}-820-day-${name}.png`),
    });
  try {
    // Browser profile and fixture are isolated; no application settings or approvals are changed.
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
    assert.ok(fixture.boardPhases.includes("run") && fixture.boardPhases.includes("done"));
    const bell = page.locator("metre-topbar .notifications-button");
    const tray = page.locator("metre-notification-center");
    const first = tray.locator(".toolbar button").first();
    await page.waitForFunction(() => {
      const root = document
        .querySelector("metre-app")
        ?.shadowRoot?.querySelector("metre-topbar")?.shadowRoot;
      return root?.querySelector(".unread-badge")?.textContent.trim() === "50";
    });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.evaluate(() => {
      window.notificationFocusEvidence = { actions: [], deliberateFocus: null, pointer: null };
      const app = document.querySelector("metre-app");
      for (const action of [
        "metre-notification-mark-read",
        "metre-notification-mark-all-read",
        "metre-notification-clear",
        "metre-notification-clear-all",
      ]) {
        app.addEventListener(action, () => window.notificationFocusEvidence.actions.push(action));
      }
    });
    const initial = await snapshotFocus(page);
    expectIntact(initial, false);
    await bell.focus(); // Setup only. Activation and normal dismiss use real keys.
    assert.equal((await snapshotFocus(page)).focus, "bell");
    await page.keyboard.press("Enter");
    await tray.waitFor();
    const opened = await snapshotFocus(page);
    expectIntact(opened, true);
    compareFocus("opened", opened);
    console.log(JSON.stringify({ test: "trusted-enter-from-bell", ...opened }));
    await shot("opened");

    if (proofPhase === "candidate") {
      await page.keyboard.press("Tab");
    } else {
      // Baseline never moves into the tray. Put focus on the same real control to test closing.
      await first.focus();
    }
    assert.equal((await snapshotFocus(page)).focus, "action-0");
    const ime = await page.evaluate(() => {
      const app = document.querySelector("metre-app");
      const action = app?.shadowRoot?.querySelector("metre-notification-center")?.shadowRoot
        ?.activeElement;
      if (!action) {
        throw new Error("test must start inside the real focused tray control");
      }
      const input = new KeyboardEvent("keydown", {
        key: "Escape",
        isComposing: true,
        cancelable: true,
        composed: true,
        bubbles: true,
      });
      action.dispatchEvent(input);
      return {
        composing: input.isComposing,
        trusted: input.isTrusted,
        consumed: input.defaultPrevented,
      };
    });
    assert.deepEqual(ime, { composing: true, trusted: false, consumed: false });
    const stillOpen = await snapshotFocus(page);
    expectIntact(stillOpen, true);
    assert.equal(stillOpen.focus, "action-0");
    console.log(JSON.stringify({ test: "synthetic-ime-escape-not-consumed", ...ime }));

    await page.keyboard.press("Escape");
    await tray.waitFor({ state: "detached" });
    const dismissed = await snapshotFocus(page);
    expectIntact(dismissed, false);
    compareFocus("escape", dismissed);
    console.log(JSON.stringify({ test: "trusted-escape-from-real-control", ...dismissed }));
    await shot("escaped");

    await bell.click();
    await tray.waitFor();
    await first.focus();
    assert.equal((await snapshotFocus(page)).focus, "action-0");
    await page.evaluate(() => {
      const app = document.querySelector("metre-app");
      const toolbar = app?.shadowRoot?.querySelector("metre-topbar")?.shadowRoot;
      const alternate = [...(toolbar?.querySelectorAll("button") ?? [])].find(
        (button) => button.getAttribute("aria-label") === "切换侧边栏",
      );
      if (!alternate) {
        throw new Error("choose a real visible and surviving focus target");
      }
      document.addEventListener(
        "keydown",
        (keyEvent) => {
          if (keyEvent.key !== "Escape") {
            return;
          }
          alternate.focus({ preventScroll: true });
          window.notificationFocusEvidence.deliberateFocus = {
            defaultPrevented: keyEvent.defaultPrevented,
            trusted: keyEvent.isTrusted,
            moved: toolbar.activeElement === alternate,
          };
        },
        { once: true, capture: true },
      );
    });
    await page.keyboard.press("Escape");
    await tray.waitFor({ state: "detached" });
    const deliberate = await snapshotFocus(page);
    expectIntact(deliberate, false);
    compareFocus("deliberate", deliberate);
    console.log(
      JSON.stringify({ test: "trusted-escape-preserves-explicit-other-focus", ...deliberate }),
    );
    await shot("alternate-focus");

    // Recreate the specific WebKit input distinction without substituting a fake click:
    // cancel Chromium's default focus on trusted mousedown; still use its trusted click.
    await bell.evaluate((button) => {
      const toolbar = button.getRootNode();
      const prior = [...toolbar.querySelectorAll("button")].find(
        (item) => item.getAttribute("aria-label") === "切换侧边栏",
      );
      if (!prior) {
        throw new Error("pick a real visible control to retain focus during the press");
      }
      prior.focus({ preventScroll: true });
      if (toolbar.activeElement !== prior) {
        throw new Error("the independent prior control did not acquire focus");
      }
      let press;
      button.addEventListener(
        "mousedown",
        (down) => {
          down.preventDefault();
          press = { pressTrusted: down.isTrusted, prevented: down.defaultPrevented };
        },
        { once: true },
      );
      button.addEventListener(
        "click",
        (click) => {
          window.notificationFocusEvidence.pointer = {
            ...press,
            clickTrusted: click.isTrusted,
            retainedPrior: toolbar.activeElement === prior,
            bellWasFocused: toolbar.activeElement === button,
          };
        },
        { once: true, capture: true },
      );
    });
    await bell.click();
    await tray.waitFor();
    const pointed = await snapshotFocus(page);
    expectIntact(pointed, true);
    assert.deepEqual(pointed.pointer, {
      pressTrusted: true,
      prevented: true,
      clickTrusted: true,
      retainedPrior: true,
      bellWasFocused: false,
    });
    assert.equal(pointed.focus, proofPhase === "candidate" ? "region" : "sidebar");
    assert.deepEqual(
      pointed.region,
      proofPhase === "candidate" ? { label: "通知中心", tabIndex: -1 } : null,
    );
    await first.focus();
    assert.equal((await snapshotFocus(page)).focus, "action-0");
    await page.keyboard.press("Escape");
    await tray.waitFor({ state: "detached" });
    const pointerDismissed = await snapshotFocus(page);
    expectIntact(pointerDismissed, false);
    compareFocus("escape", pointerDismissed);
    console.log(
      JSON.stringify({
        test: "trusted-click-without-bell-focus",
        ...pointed,
        finalFocus: pointerDismissed.focus,
      }),
    );
    await shot("pointer-escaped");

    assert.deepEqual(fixture.denied, [], "read-only fixture attempted a write");
    assert.deepEqual(pageErrors, []);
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
