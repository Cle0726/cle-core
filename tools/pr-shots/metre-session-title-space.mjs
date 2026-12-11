#!/usr/bin/env node
// Hosted-only proof of the title-only Metre fix. Runs on the existing bare workflow;
// the target application and this trusted file come from separate verified commits.
// Historical 1024 #783 crops: 48882693528/16571284963 and 48887022831/16573978434.
// x=[245,378), y=[0,48): 6384/6384 equal. RGBA crop SHA-256 5ba9591e7eba2c35e0fa80f555012211707df70c9c80878d9fbf1a706baa3255.
// The historical images are not proof of this candidate and are not reread by CI.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = "tools/pr-shots/metre-session-title-space.mjs";
const topbarSource = "apps/metre-web/src/components/topbar/metre-topbar.ts";
const reviewed = {
  base: "167c24a930ff301a14a9f35df3eb8fd4a1998b21",
  mergedDock: "5adcf79c3dc4fbbd67a7e0bdd468b96b9596dcf6",
  baselineTopbar: "f4111275a77b3cadfd905dc97fbd396002b06446",
  fixSha: "f73c06106ee7de9d51843e50ba311b11f38fa9bb",
  fix: new Map([
    [topbarSource, "7a05dc33b107fc51871b1e0257bcf976db265d37"],
    [
      "apps/metre-web/src/components/topbar/metre-topbar-title-space.test.ts",
      "56f36d6cb391cb973c6b2605362ee19b935e6be3",
    ],
  ]),
};

assert.equal(process.env.GITHUB_ACTIONS, "true", "Metre title proof is CI-only");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch", "dispatch a reviewed target");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use GitHub-hosted Chromium");
assert.equal(process.env.SHOTS_MODE, "bare", "standalone Metre / stock mock only");
assert.ok(!process.argv.includes("--skip-build"), "the app must be freshly built");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const candidate = event.inputs?.sha;
const helper = process.env.GITHUB_SHA;
for (const sha of [candidate, helper]) {
  assert.match(sha ?? "", /^[0-9a-f]{40}$/, "use a full Git object ID");
}
assert.equal(event.inputs?.script, script, "unexpected dispatch input script");
assert.ok(
  candidate === reviewed.base || candidate === reviewed.fixSha,
  "target is not the reviewed base or exact fix",
);
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
const expectedEntry = (sourcePath, blob) => `100644 blob ${blob}\t${sourcePath}`;
assert.equal(git("rev-parse", "HEAD"), candidate, "app checkout differs from dispatch target");
const helperBlob = git("rev-parse", "--verify", `${helper}:${script}`);
assert.equal(git("hash-object", "--no-filters", script), helperBlob, "unreviewed helper bytes");
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "app build inputs changed after checkout",
);
assert.equal(
  git("ls-tree", reviewed.base, "--", topbarSource),
  expectedEntry(topbarSource, reviewed.baselineTopbar),
  "unreviewed baseline source",
);
git("merge-base", "--is-ancestor", reviewed.mergedDock, reviewed.base);
const baseline = candidate === reviewed.base;
if (!baseline) {
  assert.equal(
    git("rev-list", "--parents", "-n", "1", candidate),
    `${candidate} ${reviewed.base}`,
    "exactly one reviewed base required",
  );
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", reviewed.base, candidate).split("\n").toSorted(),
    [...reviewed.fix.keys()].toSorted(),
    "candidate has unrelated changes",
  );
  for (const [sourcePath, blob] of reviewed.fix) {
    assert.equal(git("ls-tree", candidate, "--", sourcePath), expectedEntry(sourcePath, blob));
  }
}
const phase = baseline ? "baseline" : "candidate";
console.log(JSON.stringify({ app: candidate, helper, helperBlob, phase, base: reviewed.base }));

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
let fixtureLabel = SESSION_LABEL;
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

function reply(method, params) {
  const threadId = params?.threadId ?? SESSION_KEY;
  switch (method) {
    case "sessions.list":
      return {
        sessions: [{ key: SESSION_KEY, label: fixtureLabel, updatedAt: NOW, model: "gpt-5.5" }],
      };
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

// Native buttons are walked in actual DOM order, without clicking writes or opening a menu.
const controlNames = [
  "切换侧边栏",
  "总谱",
  "差异",
  "工作台",
  "通知",
  "切换日/夜主题",
  "锁定 Metre",
  "打开设置",
  "快捷键一览",
];
const longLabel = SESSION_LABEL + "：核对接口兼容并保留全部历史会话🌿".repeat(6);
const ordinaryPadding = [12, 12];
const layout = (page) => page.locator("metre-app metre-live-layout.live-shell");
const titleHost = (page) => page.locator("metre-app metre-topbar");
const title = (page) => titleHost(page).locator(".title");
const exactButton = (page, name) => titleHost(page).getByRole("button", { name, exact: true });
const compactTarget = 1024;

async function measure(page) {
  const header = await layout(page).locator(".row-topbar").boundingBox();
  const details = await titleHost(page).evaluate((host) => {
    const root = host.shadowRoot;
    const target = root.querySelector(".title");
    const text = target.querySelector(".title-text") || target;
    const box = ({ x, y, width, height }) => ({ x, y, width, height });
    const raw = [...text.childNodes].find(
      (node) => node.nodeType === Node.TEXT_NODE && node.data.trim(),
    );
    if (!raw) {
      throw new Error("fixture did not resolve the real session title");
    }
    const range = new Range();
    range.setStart(raw, 0);
    range.setEnd(raw, Array.from(raw.data)[0].length);
    const first = box(range.getBoundingClientRect());
    range.selectNodeContents(text);
    const all = box(range.getBoundingClientRect());
    const titleStyle = getComputedStyle(target);
    const copyStyle = getComputedStyle(text);
    const hostStyle = getComputedStyle(host);
    const buttons = [...root.querySelectorAll("button")];
    return {
      viewport: {
        x: 0,
        y: 0,
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      },
      scroll: [window.scrollX, window.scrollY],
      host: box(host.getBoundingClientRect()),
      target: box(target.getBoundingClientRect()),
      text: box(text.getBoundingClientRect()),
      first,
      all,
      opacity: Number(copyStyle.opacity),
      titleOpacity: Number(titleStyle.opacity),
      titleFont: Number.parseFloat(titleStyle.fontSize),
      overflow: copyStyle.overflowX,
      ellipsis: copyStyle.textOverflow,
      whitespace: copyStyle.whiteSpace,
      padding: [
        Number.parseFloat(hostStyle.paddingLeft),
        Number.parseFloat(hostStyle.paddingRight),
      ],
      wording: text.textContent,
      tooltip: target.getAttribute("title"),
      titleTabIndex: target.tabIndex,
      titleFocusables: target.querySelectorAll("button,a[href],input,select,textarea,[tabindex]")
        .length,
      buttons: buttons.map((button) => ({
        name: button.getAttribute("aria-label") || button.textContent.trim(),
        box: box(button.getBoundingClientRect()),
        disabled: button.disabled,
      })),
    };
  });
  return { header, ...details };
}

const right = (box) => box.x + box.width;
const bottom = (box) => box.y + box.height;
const contains = (outer, inner) =>
  Boolean(outer) &&
  inner.width > 0 &&
  inner.height > 0 &&
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  right(inner) <= right(outer) &&
  bottom(inner) <= bottom(outer);
const separate = (a, b) =>
  right(a) <= b.x || right(b) <= a.x || bottom(a) <= b.y || bottom(b) <= a.y;
const positiveTitleUnderOneGlyph = (data) =>
  data.target.width > 1 &&
  data.target.height > 0 &&
  data.first.width > data.target.width &&
  data.target.width <= 2 * data.titleFont;
const fixedRegion = (data) => ({
  header: data.header,
  host: data.host,
  padding: data.padding,
  buttons: data.buttons,
});

function requireOriginalLayout(data, scenario) {
  assert.deepEqual(data.scroll, [0, 0], scenario + ": unexpected page scrolling");
  assert.deepEqual(data.padding, ordinaryPadding, scenario + ": changed normal padding");
  assert.deepEqual(
    data.buttons.map(({ name }) => name),
    controlNames,
    scenario + ": missing or reordered controls",
  );
  for (const [index, control] of data.buttons.entries()) {
    assert.equal(control.disabled, false, scenario + ": disabled " + control.name);
    for (const outer of [data.viewport, data.header, data.host]) {
      assert.ok(contains(outer, control.box), scenario + ": clipped " + control.name);
    }
    for (const previous of data.buttons.slice(0, index)) {
      assert.ok(separate(control.box, previous.box), scenario + ": overlapping controls");
    }
  }
}

function requireTitle(data, label, kind, old) {
  assert.equal(data.wording, label, "full session title was lost or changed");
  assert.equal(data.tooltip, label, "native tooltip text was lost or changed");
  assert.equal(data.titleTabIndex, -1, "title became a Tab stop");
  assert.equal(data.titleFocusables, 0, "a title descendant became a Tab stop");
  assert.equal(data.titleOpacity, 1, "title hitbox/heading itself was hidden");
  assert.equal(data.whitespace, "nowrap");
  assert.equal(data.ellipsis, "ellipsis");
  assert.equal(data.overflow, "hidden");
  if (kind === "narrow") {
    assert.ok(
      positiveTitleUnderOneGlyph(data),
      "failure shape missing: no positive slot narrower than the first glyph",
    );
    assert.equal(
      data.opacity,
      old ? 1 : 0,
      "legacy partial glyph or candidate no-paint state did not reproduce",
    );
    return;
  }
  assert.ok(data.target.width > 2 * data.titleFont, "wide title case did not have usable room");
  assert.equal(data.opacity, 1, "normal title text is hidden");
  if (kind === "short") {
    assert.ok(
      data.all.width > 0 && data.all.x >= data.text.x && right(data.all) <= right(data.text),
      "short title not fully readable",
    );
  } else {
    assert.ok(
      data.all.width > 0 && right(data.all) > right(data.text),
      "synthetic long label did not exercise normal ellipsis",
    );
  }
}

async function assertRealFocusAndHover(page, selected, label, scenario) {
  requireOriginalLayout(selected, scenario);
  // Trial hits, not actions; verify actual targetability rather than trusting CSS rectangles.
  for (const name of controlNames) {
    await exactButton(page, name).click({ trial: true, timeout: 3000 });
  }
  await exactButton(page, controlNames[0]).focus();
  for (const [index, name] of controlNames.entries()) {
    if (index > 0) {
      await page.keyboard.press("Tab");
    }
    assert.equal(
      await exactButton(page, name).evaluate(
        (button) => button.getRootNode().activeElement === button,
      ),
      true,
      scenario + ": keyboard order differs at " + name,
    );
  }
  await page.keyboard.press("Tab");
  assert.equal(await titleHost(page).evaluate((host) => host.shadowRoot.activeElement), null);
  if (!baseline) {
    const heading = titleHost(page).getByRole("heading", { name: label, exact: true, level: 1 });
    assert.equal(await heading.count(), 1, "full label not exposed as an accessible heading");
    assert.ok(
      (await heading.ariaSnapshot()).includes(label),
      "accessibility snapshot lost the full name",
    );
  }
  await title(page).hover({ timeout: 3000 });
  assert.equal(
    await title(page).evaluate(
      (target) => target.matches(":hover") && Boolean(target.getAttribute("title")),
    ),
    true,
    scenario + ": native tooltip source no longer receives a real hover",
  );
  const after = await measure(page);
  requireOriginalLayout(after, scenario);
  assert.deepEqual(
    fixedRegion(after),
    fixedRegion(selected),
    scenario + ": interactions moved the controls",
  );
}

const settleLayout = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      }),
  );

function requireExactDefaultViewport(data, width, kind) {
  assert.equal(
    data.viewport.width,
    width,
    "rendered CSS viewport was not the requested exact width",
  );
  assert.equal(data.viewport.height, 900, "rendered CSS viewport was not the intended height");
  if (kind === "narrow") {
    assert.equal(width, compactTarget, "the inherited bug is checked at exact 1024px only");
    assert.ok(data.header?.width > 400, "do not substitute the merged compact-header rule");
    assert.ok(
      positiveTitleUnderOneGlyph(data),
      "exact default 1024 no longer has the historical sub-glyph slot",
    );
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
  for (const [width, theme, label, kind, profile] of [
    [compactTarget, "day", SESSION_LABEL, "narrow", "known-short"],
    [compactTarget, "day", longLabel, "narrow", "full-name"],
    [1440, "day", SESSION_LABEL, "short", "fully-readable"],
    [1440, "night", longLabel, "long", "ordinary-ellipsis"],
  ]) {
    fixtureLabel = label;
    const from = calls.length;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: theme === "night" ? "dark" : "light",
      locale: "zh-CN",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await context.routeWebSocket("**", async (socket) => {
      const address = new URL(socket.url());
      if (
        address.origin === origin.replace(/^http:/, "ws:") &&
        ["/", "/ws"].includes(address.pathname)
      ) {
        socket.connectToServer();
      } else {
        await socket.close({ code: 1008, reason: "stock loopback fixture only" });
      }
    });
    const page = await context.newPage();
    const shot = (suffix) =>
      page.screenshot({
        path: path.join(out, `metre-title-${phase}-${width}-${theme}-${profile}-${suffix}.png`),
      });
    try {
      await page.addInitScript((mode) => localStorage.setItem("pk.metre.theme.mode", mode), theme);
      await page.goto(`${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`);
      await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
      await exactButton(page, "总谱").click();
      await page
        .locator("metre-ensemble-board")
        .getByText("同步接口快照", { exact: true })
        .waitFor();
      const visibleTheme = theme === "night" ? "dark" : "light";
      await page.locator(`html[data-theme="${visibleTheme}"]`).waitFor({ state: "attached" });
      await layout(page).locator(".stack-sidebar").waitFor({ state: "visible" });
      await layout(page).locator(".stack-workbench").waitFor({ state: "visible" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await settleLayout(page);
      assert.equal(
        await layout(page).getAttribute("split-mode"),
        "dock",
        "default dock not reproduced",
      );
      assert.equal(await page.evaluate(() => localStorage.getItem("pk.metre.board.width")), null);
      const selected = await measure(page);
      const scenario = `${width}px/${theme}/${profile}`;
      console.log(JSON.stringify({ phase, width, theme, kind, profile, ...selected }));
      // Evidence is the unopened-width-preference default, before trials/hovers.
      await shot("stock-default");
      requireExactDefaultViewport(selected, width, kind);
      requireTitle(selected, label, kind, baseline);
      await assertRealFocusAndHover(page, selected, label, scenario);
      assert.equal(await page.evaluate(() => localStorage.getItem("pk.metre.board.width")), null);
      const observed = calls.slice(from);
      assert.ok(observed.includes("metre.board.snapshot"), "not the real session-backed shell");
      assert.deepEqual(
        observed.filter((method) =>
          /^(?:chat\.(?:send|abort)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval))$/.test(
            method,
          ),
        ),
        [],
        "the read-only fixture attempted a write",
      );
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
