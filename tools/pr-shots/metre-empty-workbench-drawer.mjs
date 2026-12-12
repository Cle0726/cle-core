#!/usr/bin/env node
// Paired, exact keyboard/pointer focus and shadow-boundary witness for empty Workbench close.
// The stock 471 loopback mock furnishes the same read-only main chat in both arms.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-empty-workbench-drawer.mjs";
const pins = Object.freeze({
  parentHelper: "ae166828cba1a41c4bfd3f5db444c59310640f58",
  original: "54106f41ef55b1655878fecc1f1f6b41d43cc070",
  baseline: "a861d0f44f13b47fe91818ac6f2654000225e58d",
  candidate: "28e9f73a244566059354990015d89546b15b1570",
  product: Object.freeze({
    "apps/metre-web/src/components/metre-app.ts": "2179672d6cabd969c0b88763a8e30e960404c12a",
    "apps/metre-web/src/components/workbench/metre-workbench-pane.test.ts":
      "6cb584cfb92c26e04a919e741cc856b62d73a694",
  }),
});
assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted acceptance only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"), "fresh reviewed app source required");
const dispatchEventJson = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const helperSha = process.env.GITHUB_SHA;
assert.match(helperSha ?? "", /^[a-f0-9]{40}$/);
assert.equal(dispatchEventJson.inputs?.script, helperScript);
const appPin = dispatchEventJson.inputs?.sha;
assert.ok(appPin === pins.baseline || appPin === pins.candidate, "exact old/new app pins only");
const proofPhase = appPin === pins.baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin, "wrong app checkout");
assert.equal(
  git("rev-list", "--parents", "-n", "1", helperSha),
  helperSha + " " + pins.parentHelper,
);
assert.equal(
  git("diff", "--name-only", "--no-renames", pins.parentHelper, helperSha),
  helperScript,
);
assert.equal(
  git("rev-list", "--parents", "-n", "1", pins.baseline),
  pins.baseline + " " + pins.original,
);
const helperBlob = git("rev-parse", helperSha + ":" + helperScript);
assert.equal(git("hash-object", "--no-filters", helperScript), helperBlob, "wrong helper bytes");
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "dirty app source",
);
if (proofPhase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + pins.baseline);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", pins.baseline, appPin).split("\n").toSorted(),
    Object.keys(pins.product).toSorted(),
  );
  for (const [productPath, productBlob] of Object.entries(pins.product)) {
    assert.equal(
      git("ls-tree", appPin, "--", productPath),
      "100644 blob " + productBlob + "\t" + productPath,
    );
  }
}
console.log(JSON.stringify({ app: appPin, phase: proofPhase, helper: helperSha, helperBlob }));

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
  if (req.method !== "GET" && req.method !== "HEAD") {
    operations.push(req.method);
    res.writeHead(405).end("read-only fixture");
    return;
  }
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
const operations = [];
const mutating =
  /^(?:chat\.(?:send|abort)|sessions\.(?:patch|delete|archive|reset|create)|thread\.pending\.(?:resolve|cancel)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval)|pinkie\.guard\.(?:unlock|lock)|workbench\..+)$/;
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
      mutating.test(frame.method) ||
      (frame.method === "pinkie.metre.memory" && frame.params?.action !== "list")
    ) {
      operations.push(frame.method);
      send({ type: "res", id: frame.id, ok: false, error: { code: "fixture-read-only" } });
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
const DRAFT = "未发送：这段草稿留在主对话。";
const CAPTION = "尚未打开任何文件或终端";
function readInteraction(page, handles) {
  return page.evaluate(({ timelineHandle, inputHandle, captionHandle, openerHandle }) => {
    const app = document.querySelector("metre-app");
    const appRoot = app.shadowRoot;
    const shell = appRoot.querySelector("metre-live-layout");
    const topbar = appRoot.querySelector("metre-topbar");
    const drawer = shell.shadowRoot.querySelector(".stack-workbench");
    const workbench = appRoot.querySelector("metre-workbench-pane");
    const action = workbench?.shadowRoot.querySelector(".back-to-chat");
    const timeline = appRoot.querySelector("metre-timeline");
    const input = appRoot.querySelector("metre-composer-bar")?.shadowRoot.querySelector("textarea");
    function bounds(element) {
      if (!element) {
        return null;
      }
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    }
    function hitAtCenter(element) {
      if (!element) {
        return false;
      }
      const { x, y, width, height } = element.getBoundingClientRect();
      const px = x + width / 2;
      const py = y + height / 2;
      let hit = document.elementFromPoint(px, py);
      for (let depth = 0; hit && depth < 10; depth++) {
        const deeper = hit.shadowRoot?.elementFromPoint(px, py);
        if (!deeper || deeper === hit) {
          break;
        }
        hit = deeper;
      }
      return element === hit || element.contains(hit);
    }
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) {
      focused = focused.shadowRoot.activeElement;
    }
    return {
      viewport: [innerWidth, innerHeight],
      focusAtOpener: focused === openerHandle,
      focusVacant:
        focused === null || focused === document.body || focused === document.documentElement,
      scroll: [scrollX, scrollY],
      route: location.pathname + location.search,
      selected: app.model.selectedKey,
      timelineRetained: timeline === timelineHandle && timeline.isConnected,
      inputRetained: input === inputHandle && input.isConnected,
      draft: input?.value,
      mode: shell.splitMode,
      opened: shell.workbenchOpen,
      grip: Boolean(shell.shadowRoot.querySelector(".workbench-grip")),
      workbenchMounted: Boolean(workbench?.isConnected),
      topbar: bounds(topbar),
      drawer: drawer.hidden ? null : bounds(drawer),
      caption: bounds(captionHandle),
      action: bounds(action),
      actionHittable: hitAtCenter(action),
      emptyTabCount: workbench?.tabs.length ?? null,
    };
  }, handles);
}

function within(inner, outer) {
  assert.ok(inner && outer, "measure rendered boxes");
  assert.ok(inner.right > inner.left && inner.bottom > inner.top, "zero-sized rendering");
  assert.ok(
    inner.left >= outer.left - 0.5 &&
      inner.right <= outer.right + 0.5 &&
      inner.top >= outer.top - 0.5 &&
      inner.bottom <= outer.bottom + 0.5,
    "clipped bounds " + JSON.stringify({ inner, outer }),
  );
}

function checkMain(data, before) {
  assert.deepEqual(data.viewport, [390, 900]);
  assert.deepEqual(data.scroll, before.scroll, "did not move the main document");
  assert.equal(data.mode, "overlay");
  assert.equal(data.grip, false, "phone drawer is not a dock");
  assert.equal(data.selected, SESSION_KEY);
  assert.equal(data.route, before.route, "return does not navigate");
  assert.equal(data.draft, DRAFT);
  assert.ok(data.timelineRetained && data.inputRetained, "keep the same composer and timeline");
}

function checkClosed(data) {
  assert.equal(data.opened, false);
  assert.equal(data.workbenchMounted, false);
  assert.equal(data.drawer, null);
}

async function paint(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

async function tabTo(page, target) {
  for (let tries = 0; tries < 72; tries++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((node) => node.matches(":focus"))) {
      return;
    }
  }
  throw new Error("native tab order never reached " + (await target.textContent()));
}

async function activate(page, target, interaction) {
  if (interaction === "pointer") {
    await target.click();
  } else {
    await tabTo(page, target);
    await page.keyboard.press("Enter");
  }
}

async function watchSiblingFocusMove(page, inputHandle, back) {
  const backHandle = await back.elementHandle();
  try {
    await page.evaluate(
      ({ inputNode, backNode }) => {
        const app = document.querySelector("metre-app");
        const root = app.shadowRoot;
        const pane = root.querySelector("metre-workbench-pane");
        const slot = root.querySelector(".workbench-slot");
        const stop = new AbortController();
        const capture = { capture: true, signal: stop.signal };
        const witness = { focusPulses: [], closure: null };
        window.workbenchSiblingFocus = witness;
        function deepFocus() {
          let focused = document.activeElement;
          while (focused?.shadowRoot?.activeElement) {
            focused = focused.shadowRoot.activeElement;
          }
          return focused;
        }
        for (const [boundary, label] of [
          [root, "app-root"],
          [document, "document"],
        ]) {
          boundary.addEventListener(
            "focusin",
            (event) => {
              if (event.composedPath()[0] === inputNode) {
                witness.focusPulses.push(label);
              }
            },
            capture,
          );
        }
        app.addEventListener(
          "workbench-close",
          (event) => {
            // The real slot closes first while bubbling. Inject only the synchronous
            // focus move in that interval, without changing any Lit state or clicking.
            const eventPath = event.composedPath();
            const nativeClose = eventPath[0] === pane && eventPath.includes(slot);
            const returnFocused = deepFocus() === backNode;
            const sameAppInput = inputNode.getRootNode().host?.getRootNode() === root;
            if (!nativeClose || !returnFocused || !sameAppInput) {
              witness.closure = { nativeClose, returnFocused, sameAppInput };
              stop.abort();
              return;
            }
            try {
              inputNode.focus({ preventScroll: true });
              const inputFocused = deepFocus() === inputNode;
              inputNode.blur();
              witness.closure = {
                nativeClose,
                returnFocused,
                sameAppInput,
                inputFocused,
                blurredToBody: deepFocus() === document.body,
              };
            } finally {
              stop.abort();
            }
          },
          { once: true, signal: stop.signal },
        );
      },
      { inputNode: inputHandle, backNode: backHandle },
    );
  } finally {
    await backHandle?.dispose();
  }
}

async function exercise(browser, interaction) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    locale: "zh-CN",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort("blockedbyclient"),
    );
    await context.routeWebSocket("**", async (socket) => {
      const url = new URL(socket.url());
      if (url.origin === origin.replace(/^http:/, "ws:") && ["/", "/ws"].includes(url.pathname)) {
        socket.connectToServer();
      } else {
        await socket.close({ code: 1008, reason: "loopback fixture only" });
      }
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("pk.metre.theme.mode", "day"));
    await page.goto(origin + "/metre/?theme=day&session=" + encodeURIComponent(SESSION_KEY));
    const history = page.getByText("正在核对旧项目的兼容行为。", { exact: true });
    await history.waitFor();
    assert.ok(calls.includes("sessions.list") && calls.includes("chat.history"));
    const topbar = page.locator("metre-topbar");
    const opener = topbar.getByRole("button", { name: "工作台", exact: true });
    const sidebar = topbar.getByRole("button", { name: "切换侧边栏", exact: true });
    if ((await sidebar.getAttribute("aria-expanded")) === "true") {
      await sidebar.click();
    }
    const input = page.locator("metre-composer-bar textarea");
    await input.fill(DRAFT);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await paint(page);

    await page.evaluate(() => {
      window.workbenchFocusTrail = [];
      for (const type of ["keydown", "click"]) {
        document.addEventListener(
          type,
          (event) => {
            const node = event.composedPath()[0];
            if (!(node instanceof HTMLButtonElement)) {
              return;
            }
            const label = node.getAttribute("aria-label") ?? node.textContent.trim();
            if (
              (label === "工作台" || label === "返回对话") &&
              (type === "click" || event.key === "Enter")
            ) {
              window.workbenchFocusTrail.push({
                type,
                label,
                key: event.key ?? null,
                detail: event.detail ?? null,
                trusted: event.isTrusted,
                focused: node.matches(":focus"),
              });
            }
          },
          true,
        );
      }
    });
    const handles = {
      timelineHandle: await page.locator("metre-timeline").elementHandle(),
      inputHandle: await input.elementHandle(),
      openerHandle: await opener.elementHandle(),
      captionHandle: null,
    };
    const shot = (milestone) =>
      page.screenshot({
        path: path.join(
          out,
          ["workbench-focus", proofPhase, interaction, milestone, "390-day.png"].join("-"),
        ),
      });
    try {
      const before = await readInteraction(page, handles);
      checkMain(before, before);
      checkClosed(before);
      assert.equal(await opener.getAttribute("aria-pressed"), "false");
      await shot("before");
      await activate(page, opener, interaction);
      const pane = page.locator("metre-workbench-pane");
      await pane.waitFor();
      handles.captionHandle = await pane.getByText(CAPTION, { exact: true }).elementHandle();
      const back = pane.getByRole("button", { name: "返回对话", exact: true });
      await paint(page);
      const opened = await readInteraction(page, handles);
      checkMain(opened, before);
      assert.ok(opened.opened && opened.workbenchMounted);
      assert.equal(opened.emptyTabCount, 0);
      assert.equal(await opener.getAttribute("aria-pressed"), "true");
      assert.equal(
        opened.focusAtOpener,
        true,
        "opening must keep its actual topbar focus in Chromium",
      );
      const slot = { left: 0, right: 390, top: opened.topbar.bottom, bottom: 900 };
      within(opened.drawer, slot);
      within(opened.caption, opened.drawer);
      within(opened.action, opened.drawer);
      assert.ok(opened.drawer.left > 0 && opened.actionHittable);
      assert.equal(await back.count(), 1);
      await shot("open");

      if (interaction === "sibling-keyboard") {
        await watchSiblingFocusMove(page, handles.inputHandle, back);
      }
      await activate(page, back, interaction);
      await pane.waitFor({ state: "detached" });
      await paint(page);
      const after = await readInteraction(page, { ...handles, captionHandle: null });
      const { trail, sibling } = await page.evaluate(() => ({
        trail: window.workbenchFocusTrail,
        sibling: window.workbenchSiblingFocus ?? null,
      }));
      console.log(
        JSON.stringify({
          app: appPin,
          helper: helperSha,
          phase: proofPhase,
          interaction,
          before,
          opened,
          after,
          trail,
          sibling,
          operations,
        }),
      );
      checkMain(after, before);
      checkClosed(after);
      assert.equal(await opener.getAttribute("aria-pressed"), "false");
      assert.equal(await history.count(), 1, "main history survives");
      await shot("after");
      const labels = ["工作台", "返回对话"];
      const clicks = trail.filter((event) => event.type === "click");
      assert.deepEqual(
        clicks.map((event) => event.label),
        labels,
      );
      assert.ok(clicks.every((event) => event.trusted && event.focused));
      if (interaction !== "pointer") {
        const enters = trail.filter((event) => event.type === "keydown");
        assert.deepEqual(
          enters.map((event) => event.label),
          labels,
        );
        assert.ok(enters.every((event) => event.trusted && event.focused && event.key === "Enter"));
        assert.ok(
          clicks.every((event) => event.detail === 0),
          "direct keyboard activation",
        );
      } else {
        assert.equal(trail.length, 2);
        assert.ok(
          clicks.every((event) => event.detail > 0),
          "direct pointer activation",
        );
      }
      if (interaction === "sibling-keyboard") {
        assert.deepEqual(
          sibling,
          {
            focusPulses: ["app-root"],
            closure: {
              nativeClose: true,
              returnFocused: true,
              sameAppInput: true,
              inputFocused: true,
              blurredToBody: true,
            },
          },
          "browser focus only crosses the actual App boundary before Lit removes Return",
        );
        assert.equal(
          after.focusAtOpener,
          proofPhase === "baseline",
          "document-only baseline steals focus back, candidate honors the intervening move",
        );
        assert.equal(after.focusVacant, proofPhase === "candidate");
      } else {
        assert.equal(sibling, null);
        assert.equal(
          after.focusAtOpener,
          true,
          "focus the same surviving owner after an ordinary local return",
        );
        assert.equal(after.focusVacant, false);
      }
      assert.deepEqual(operations, [], "UI check must not send or mutate backend state");
      assert.deepEqual(errors, [], "no page error");
    } finally {
      await handles.captionHandle?.dispose();
      await handles.timelineHandle?.dispose();
      await handles.inputHandle?.dispose();
      await handles.openerHandle?.dispose();
    }
  } finally {
    await context.close();
  }
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const interaction of ["pointer", "keyboard", "sibling-keyboard"]) {
    await exercise(browser, interaction);
  }
} finally {
  await browser?.close();
  for (const socket of wss.clients) {
    socket.terminate();
  }
  wss.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
}
