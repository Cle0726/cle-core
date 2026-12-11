#!/usr/bin/env node
// Open the real standalone Metre bootstrap against a mock WebSocket gateway.
// Let LiveShellFacade fetch the board, then prove the original app projects
// that response into a single score pane at both widths and in both themes.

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

// Bind product and capture code independently. Dispatch's stock workflow
// restores tools from its own GitHub SHA after checking out the input SHA.
const ciDock = process.env.GITHUB_ACTIONS === "true";
if (ciDock) {
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const name = process.env.GITHUB_EVENT_NAME;
  const candidate =
    name === "pull_request"
      ? event.pull_request?.head?.sha
      : name === "workflow_dispatch"
        ? event.inputs?.sha
        : null;
  const helper = name === "workflow_dispatch" ? process.env.GITHUB_SHA : candidate;
  for (const [sha, role] of [
    [candidate, "candidate"],
    [helper, "helper"],
  ]) {
    assert.match(sha ?? "", /^[0-9a-f]{40}$/, `PR shots requires an exact ${role} SHA`);
  }
  const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  const scenario = "tools/pr-shots/471-board-wire.mjs";
  assert.equal(git("rev-parse", "HEAD"), candidate, "PR shots checked out the wrong commit");
  const toolBlob = git("rev-parse", "--verify", `${helper}:${scenario}`);
  assert.equal(
    git("hash-object", "--no-filters", scenario),
    toolBlob,
    "Capture script differs from the pinned helper Git blob",
  );
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
    "",
    "Standalone inputs changed after checkout",
  );
  assert.ok(!process.argv.includes("--skip-build"), "Dock acceptance requires a fresh build");
  console.log(
    `471-board-wire: candidate ${candidate}; capture helper ${helper} / blob ${toolBlob}; standalone mock gateway`,
  );
}

const STOCK_SHOT_WIDTHS = [1440, 820];
const SHOT_WIDTHS = ciDock ? [...STOCK_SHOT_WIDTHS, 920, 1024, 390] : STOCK_SHOT_WIDTHS;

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

const PANEL_KEY = "pk.metre.board.width";

function dockRange(viewport, remaining, panelMin, chatMin, panelMax) {
  const responsiveMin = viewport * 0.37;
  return {
    min: Math.ceil(Math.min(panelMin, responsiveMin)),
    max: Math.floor(Math.min(panelMax, remaining - Math.min(chatMin, responsiveMin))),
  };
}

async function assertMaxDockTopbar(page, layout, topbar, grip, scenario) {
  const paneGroup = topbar.getByRole("group", { name: "切换右栏视图", exact: true });
  const settings = topbar.getByRole("button", { name: "打开设置", exact: true });
  const help = topbar.getByRole("button", { name: "快捷键一览", exact: true });
  const controls = [
    ["切换侧边栏", topbar.getByRole("button", { name: "切换侧边栏", exact: true })],
    ...["总谱", "差异", "工作台"].map((name) => [
      name,
      paneGroup.getByRole("button", { name, exact: true }),
    ]),
    ["打开设置", settings],
    ["快捷键一览", help],
  ];
  const measure = async (locator, name) => {
    const bounds = await locator.boundingBox({ timeout: 3000 });
    assert.ok(bounds?.width > 0 && bounds.height > 0, `${scenario}: ${name} has no visible box`);
    return bounds;
  };
  const right = (rect) => rect.x + rect.width;
  const bottom = (rect) => rect.y + rect.height;
  const inside = (inner, outer) =>
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    right(inner) <= right(outer) &&
    bottom(inner) <= bottom(outer);
  const disjoint = (one, two) =>
    right(one) <= two.x || right(two) <= one.x || bottom(one) <= two.y || bottom(two) <= one.y;
  const checkBounds = async () => {
    const [viewport, header, toolbar, divider, ...buttons] = await Promise.all([
      page.evaluate(() => ({
        x: 0,
        y: 0,
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      })),
      measure(layout.locator(".stack-center .row-topbar"), "center header"),
      measure(topbar, "topbar"),
      measure(grip, "dock divider"),
      ...controls.map(([name, locator]) => measure(locator, name)),
    ]);
    for (const [index, controlBounds] of buttons.entries()) {
      const [name] = controls[index];
      const context = `${scenario}: ${name} ${JSON.stringify(controlBounds)}`;
      for (const [region, regionBounds] of [
        ["layout viewport", viewport],
        ["center header", header],
        ["topbar", toolbar],
      ]) {
        assert.ok(
          inside(controlBounds, regionBounds),
          `${context} clipped by ${region} ${JSON.stringify(regionBounds)}`,
        );
      }
      assert.ok(
        disjoint(controlBounds, divider),
        `${context} overlaps dock divider ${JSON.stringify(divider)}`,
      );
      for (let prior = 0; prior < index; prior++) {
        assert.ok(
          disjoint(controlBounds, buttons[prior]),
          `${context} overlaps ${controls[prior][0]} ${JSON.stringify(buttons[prior])}`,
        );
      }
    }
  };

  await checkBounds();
  await settings.click({ trial: true, timeout: 3000 });
  await help.click({ trial: true, timeout: 3000 });
  // Playwright may scroll while making a trial hit actionable; check the actual shot geometry.
  await checkBounds();
}

async function acceptDockAndDrawer(page, width, theme) {
  const layout = page.locator("metre-app metre-live-layout.live-shell");
  const topbar = page.locator("metre-app metre-topbar");
  const scoreButton = topbar.getByRole("button", { name: "总谱", exact: true });
  const hamburger = topbar.getByRole("button", { name: "切换侧边栏", exact: true });
  const panel = layout.locator(".stack-workbench");
  const sidebar = layout.locator(".stack-sidebar");
  const stage = layout.locator(".stack-stage");
  const grip = layout.getByRole("separator", { name: "调整副栏宽度", exact: true });
  const savedWidth = () => page.evaluate((key) => localStorage.getItem(key), PANEL_KEY);
  const closeTo = (actual, expected, text) =>
    assert.ok(Math.abs(actual - expected) <= 2, `${text}: ${actual} vs ${expected}`);
  const panelWidth = async () => (await panel.boundingBox())?.width ?? 0;

  assert.equal(new URL(page.url()).pathname, "/metre/");
  await panel.waitFor({ state: "visible" });
  await stage.waitFor({ state: "visible" });
  if (width >= 920) {
    assert.equal(await layout.getAttribute("split-mode"), "dock");
    await sidebar.waitFor({ state: "visible" });
    await grip.click({ trial: true }); // Verify browser hit-testing inside the shadow tree.
    const geometry = await layout.evaluate((el) => {
      const row = el.shadowRoot.querySelector(".row-body");
      const sidebarBounds = row.querySelector(".stack-sidebar").getBoundingClientRect();
      const center = row.querySelector(".stack-center").getBoundingClientRect();
      const workbench = row.querySelector(".stack-workbench");
      const style = getComputedStyle(workbench);
      const px = (name, fallback) => {
        const value = style.getPropertyValue(name).trim();
        return /^\d+(?:\.\d+)?px$/.test(value) ? Number.parseFloat(value) : fallback;
      };
      return {
        viewport: innerWidth,
        remaining: row.getBoundingClientRect().width - sidebarBounds.width,
        sidebarRight: sidebarBounds.right,
        centerLeft: center.left,
        centerRight: center.right,
        panelLeft: workbench.getBoundingClientRect().left,
        panelMin: px("--metre-panel-min", 390),
        chatMin: px("--metre-chat-min", 520),
        panelMax: px("--metre-panel-max", 900),
      };
    });
    assert.equal(geometry.viewport, width);
    assert.ok(geometry.sidebarRight <= geometry.centerLeft + 1, "sidebar overlaps the center");
    assert.ok(geometry.centerRight <= geometry.panelLeft + 1, "dock overlaps the center");
    const { min, max } = dockRange(
      width,
      geometry.remaining,
      geometry.panelMin,
      geometry.chatMin,
      geometry.panelMax,
    );
    assert.ok(max > min, "dock has no usable range");
    assert.equal(await grip.getAttribute("tabindex"), "0");
    assert.equal(await grip.getAttribute("aria-controls"), "metre-live-workbench");
    assert.equal(await panel.getAttribute("id"), "metre-live-workbench");
    assert.equal(await grip.getAttribute("aria-valuemin"), String(min));
    assert.equal(await grip.getAttribute("aria-valuemax"), String(max));
    assert.equal(await savedWidth(), null);
    const original = await panelWidth();
    closeTo(Number(await grip.getAttribute("aria-valuenow")), original, "ARIA initial width");

    const waitWidth = async (wanted) => {
      try {
        await page.waitForFunction(
          ({ targetWidth }) => {
            const root = document.querySelector("metre-app")?.shadowRoot;
            const shell = root?.querySelector("metre-live-layout")?.shadowRoot;
            const pane = shell?.querySelector(".stack-workbench");
            const liveGrip = pane?.querySelector(".workbench-grip");
            return (
              liveGrip?.getAttribute("aria-valuenow") === String(targetWidth) &&
              Math.abs(pane.getBoundingClientRect().width - targetWidth) <= 2
            );
          },
          { targetWidth: wanted },
        );
      } catch (error) {
        const failureGeometry = await page
          .evaluate((storageKey) => {
            const root = document.querySelector("metre-app")?.shadowRoot;
            const shell = root?.querySelector("metre-live-layout")?.shadowRoot;
            const row = shell?.querySelector(".row-body");
            const pane = row?.querySelector(".stack-workbench");
            const focusGrip = pane?.querySelector(".workbench-grip");
            const measure = (el) => {
              if (!el) {
                return null;
              }
              const { width: rectWidth, left, right } = el.getBoundingClientRect();
              const { flexBasis, flexShrink, minWidth, maxWidth } = getComputedStyle(el);
              return { width: rectWidth, left, right, flexBasis, flexShrink, minWidth, maxWidth };
            };
            const numeric = (value) => (/^\d+(?:\.\d+)?$/.test(value ?? "") ? Number(value) : null);
            let saved = null;
            try {
              saved = numeric(localStorage.getItem(storageKey));
            } catch {}
            return {
              viewport: innerWidth,
              actual: pane?.getBoundingClientRect().width ?? null,
              row: measure(row),
              center: measure(row?.querySelector(".stack-center")),
              sidebar: measure(row?.querySelector(".stack-sidebar")),
              panel: measure(pane),
              preferred: pane?.style.getPropertyValue("--metre-workbench-preferred") || null,
              aria: {
                min: numeric(focusGrip?.getAttribute("aria-valuemin")),
                max: numeric(focusGrip?.getAttribute("aria-valuemax")),
                now: numeric(focusGrip?.getAttribute("aria-valuenow")),
              },
              saved,
              focused: focusGrip
                ? shell?.activeElement === focusGrip || focusGrip.matches(":focus")
                : false,
            };
          }, PANEL_KEY)
          .catch(() => null);
        throw new Error(
          `dock width wait failed (viewport=${width}, theme=${theme}, wanted=${wanted}): ${JSON.stringify(failureGeometry)}`,
          { cause: error },
        );
      }
    };
    await grip.focus();
    assert.ok(await grip.evaluate((el) => el.matches(":focus")), "dock grip did not receive focus");
    await page.keyboard.press("Home");
    await waitWidth(min);
    await page.keyboard.press("ArrowLeft");
    const arrow = Math.min(min + 16, max);
    await waitWidth(arrow);
    assert.equal(await savedWidth(), String(arrow), "keyboard did not persist the width");
    await page.keyboard.press("ArrowRight");
    await waitWidth(min);
    await page.keyboard.press("End");
    await waitWidth(max);
    await page.keyboard.press("Home");
    await waitWidth(min);

    // Fresh mouse hit at the minimum. Overshoot the allowable width by dragging
    // nearly to the left of the viewport; even the wide pane must clamp to max.
    const box = await grip.boundingBox();
    assert.ok(box, "dock grip missing after keyboard input");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    assert.ok(x - 1 > max - min, "fixture cannot reach the clamp edge");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(1, y, { steps: 8 });
    await page.mouse.up();
    await waitWidth(max);
    assert.equal(await savedWidth(), String(max), "clamped pointer width was not persisted");
    if (width === 920 || width === 1024) {
      await assertMaxDockTopbar(page, layout, topbar, grip, `${width}/${theme} dock at max`);
      await page.screenshot({
        path: path.join(out, `471-board-wire-${width}-${theme}-dock-at-max.png`),
      });
    }

    if (width === 1440) {
      await page.reload();
      await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
      await scoreButton.click();
      await panel.waitFor({ state: "visible" });
      await waitWidth(max);
      assert.equal(await savedWidth(), String(max), "dock width did not survive reload");
      await grip.dblclick();
    } else {
      await grip.press("Enter");
    }
    await layout.evaluate((el) => el.updateComplete);
    assert.equal(await savedWidth(), null, "reset did not clear dock preference");
    closeTo(await panelWidth(), original, "reset did not restore default width");
    return;
  }

  assert.equal(await layout.getAttribute("split-mode"), "overlay");
  assert.equal(await grip.count(), 0);
  assert.ok(!(await sidebar.isVisible()), "workbench did not hide the sidebar at narrow width");
  assert.equal(await hamburger.getAttribute("aria-expanded"), "false");
  await hamburger.click(); // No force/evaluate: must hit the real topbar above the drawer.
  await panel.waitFor({ state: "hidden" });
  await sidebar.waitFor({ state: "visible" });
  assert.equal(await hamburger.getAttribute("aria-expanded"), "true");
  const selected = page
    .locator("metre-sidebar-panel")
    .locator(`[role=option][data-key="${SESSION_KEY}"][aria-selected=true]`);
  await selected.click();
  assert.equal(new URL(page.url()).searchParams.get("session"), SESSION_KEY);

  const composer = page
    .locator("metre-composer-bar")
    .getByRole("textbox", { name: "消息输入框", exact: true });
  await hamburger.click();
  await sidebar.waitFor({ state: "hidden" });
  const draft = "未发送的布局测试草稿";
  await composer.fill(draft);
  await scoreButton.click();
  await panel.waitFor({ state: "visible" });
  assert.equal(await grip.count(), 0, "overlay must not expose desktop resize");
  await hamburger.click();
  await panel.waitFor({ state: "hidden" });
  await sidebar.waitFor({ state: "visible" });
  assert.equal(await composer.inputValue(), draft, "drawer round trip discarded the draft");
  assert.equal(await savedWidth(), null, "overlay wrote the desktop width preference");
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
  for (const width of SHOT_WIDTHS) {
    const stock = STOCK_SHOT_WIDTHS.includes(width);
    for (const theme of stock ? ["day", "night"] : ["day"]) {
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
        if (stock) {
          await score.locator("metre-tuning-rehearsal-card").scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(out, `471-board-wire-${width}-${theme}-detail.png`),
          });
        }
        if (ciDock) {
          await acceptDockAndDrawer(page, width, theme);
          assert.ok(
            !calls.slice(from).includes("chat.send"),
            "draft was sent during drawer exercise",
          );
          console.log(`471-board-wire: dock/drawer assertions passed (${width}, ${theme})`);
        }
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
