#!/usr/bin/env node
// Native two-Escape regression for the real Metre project-memory overlay.
// Reuses #785's isolated, read-only 447 gateway and denial/focus proof.
// Existing bare PR-shots dispatch only; product and trusted tool have separate SHAs.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = "tools/pr-shots/metre-memory-overlay-escape.mjs";
const fixtureSource = "tools/pr-shots/447-memory-editor-denied-focus.ts";
const fixtureBlob = "38372be155c2502900e698e562424c2f8562162f";
const base = "93563e0ebfb7553d97d94313aa8075ef02ff9100";
const fix = "27ff77e266a832b5ca10c9b749f3bdf575a8647c";
const blobs = new Map([
  ["apps/metre-web/src/a11y/keyboard-guard.ts", "19a888202c1e907eefa5d19405a88a1f9457700d"],
  ["apps/metre-web/src/a11y/shortcut-router.ts", "d0d6c1912855072344c741a05215199d885dd5bf"],
  [
    "apps/metre-web/src/components/memory-editor/metre-memory-editor.ts",
    "9ac29b91ca5644f343aa71c8273d05b3a6db9112",
  ],
  [
    "apps/metre-web/src/components/metre-app-memory-escape.test.ts",
    "9c37772c86a21354d79c51a4a14253b417a9cafe",
  ],
]);
assert.equal(process.env.GITHUB_ACTIONS, "true", "memory overlay proof is CI-only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium only");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch", "use an exact app dispatch");
assert.equal(process.env.SHOTS_MODE, "bare", "fixture only, no live gateway");
assert.ok(!process.argv.includes("--skip-build"), "fresh source build required");
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const target = event.inputs?.sha;
const helper = process.env.GITHUB_SHA;
assert.match(helper ?? "", /^[0-9a-f]{40}$/, "full trusted helper SHA required");
assert.equal(event.inputs?.script, script, "dispatch selected a different tool");
assert.ok(target === base || target === fix, "not the exact reviewed baseline/fix");
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), target, "app checkout is not the requested SHA");
const toolBlob = git("rev-parse", "--verify", `${helper}:${script}`);
assert.equal(
  git("hash-object", "--no-filters", script),
  toolBlob,
  "tool is not the trusted helper",
);
assert.equal(git("rev-parse", "--verify", `${helper}:${fixtureSource}`), fixtureBlob);
assert.equal(git("hash-object", "--no-filters", fixtureSource), fixtureBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "app source changed after checkout",
);
if (target === fix) {
  assert.equal(git("rev-list", "--parents", "-n", "1", target), `${target} ${base}`);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", base, fix).split("\n").toSorted(),
    [...blobs.keys()].toSorted(),
  );
  for (const [file, blob] of blobs) {
    assert.equal(git("ls-tree", target, "--", file), `100644 blob ${blob}\t${file}`);
  }
}
const phase = target === base ? "baseline" : "candidate";
console.log(JSON.stringify({ target, phase, helper, toolBlob, fixtureBlob }));
const {
  assertDeniedFocusFixtureReceipts,
  assertDeniedMemoryKeyboardFocus,
  createDeniedFocusMemoryFixture,
  DENIED_FOCUS_ITEM_ID,
  isolateDeniedFocusContext,
} = await import("./447-memory-editor-denied-focus.ts");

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

function createResponder() {
  const now = Date.now();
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

const receipts = [];
const forbidden = [];
const wss = new WebSocketServer({ server });
wss.on("connection", (socket) => {
  const responder = createResponder();
  const fixture = createDeniedFocusMemoryFixture(SESSION_KEY, seedMemoryItems(Date.now()));
  receipts.push(fixture);
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({ type: "event", event: "connect.challenge", payload: { nonce: "nested-memory-escape" } });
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
    if (frame.method === "pinkie.metre.memory") {
      send({ type: "res", id: frame.id, ...fixture.reply(frame.params) });
      return;
    }
    if (
      /^(?:chat\.(?:send|abort)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval))$/.test(
        frame.method,
      )
    ) {
      forbidden.push(frame.method);
      send({ type: "res", id: frame.id, ok: false, error: { code: "fixture-read-only" } });
      return;
    }
    const payload =
      frame.method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }
        : responder(frame.method, frame.params);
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
const original = seedMemoryItems(0).find(({ id }) => id === DENIED_FOCUS_ITEM_ID);
assert.ok(original, "read-only synthetic memory row missing");
const escapeDraft = "CI-only cancel this memory draft";

async function checkEscape(page, overlay, shot) {
  const editor = overlay.locator("metre-memory-editor");
  const unchanged = editor.getByText(original.text, { exact: true });
  const trigger = editor.locator(`[data-memory-edit-trigger="${DENIED_FOCUS_ITEM_ID}"]`);
  await unchanged.waitFor();
  await trigger.click();
  const input = editor.getByRole("textbox", { name: "编辑项目记忆", exact: true });
  await input.waitFor();
  // Same route that users have: after clicking Edit, the input precedes it in Tab order.
  await page.keyboard.press("Shift+Tab");
  assert.ok(await input.evaluate((node) => node.getRootNode().activeElement === node));
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.type(escapeDraft);
  assert.equal(await input.inputValue(), escapeDraft);

  // IME is deliberately synthetic; the two ordinary presses below hit Chromium.
  assert.equal(
    await input.evaluate((node) =>
      node.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          composed: true,
          cancelable: true,
          isComposing: true,
        }),
      ),
    ),
    true,
    "composing Escape should not be intercepted",
  );
  assert.ok(await overlay.isVisible(), "composing Escape closed the overlay");
  assert.equal(await input.inputValue(), escapeDraft);
  assert.ok(await input.evaluate((node) => node.getRootNode().activeElement === node));
  await shot("editing");

  await page.keyboard.press("Escape");
  await input.waitFor({ state: "detached" });
  if (phase === "baseline") {
    await overlay.waitFor({ state: "detached" });
    await shot("legacy-both-closed");
    return;
  }
  await unchanged.waitFor({ state: "visible" });
  assert.ok(await overlay.isVisible(), "first Escape closed the project-memory dialog");
  assert.ok(
    await trigger.evaluate((node) => node.getRootNode().activeElement === node),
    "first Escape did not focus the same row's Edit button",
  );
  await shot("only-edit-closed");

  await page.keyboard.press("Escape");
  await overlay.waitFor({ state: "detached" });
  await shot("dialog-closed");
}

let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const [width, theme, scenario] of [
    [820, "day", "escape"],
    [1440, "night", "escape"],
    [820, "day", "denied-save"],
  ]) {
    const start = receipts.length;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: theme === "night" ? "dark" : "light",
      locale: "zh-CN",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await isolateDeniedFocusContext(context, origin);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const shot = (suffix) =>
      page.screenshot({
        path: path.join(
          out,
          `memory-overlay-escape-${phase}-${width}-${theme}-${scenario}-${suffix}.png`,
        ),
        animations: "disabled",
      });
    try {
      await page.addInitScript((mode) => localStorage.setItem("pk.metre.theme.mode", mode), theme);
      await page.goto(`${origin}/metre/?theme=${theme}&session=${encodeURIComponent(SESSION_KEY)}`);
      await page.getByText("项目记忆里已经记下了").first().waitFor();
      const visibleTheme = theme === "night" ? "dark" : "light";
      await page.locator(`html[data-theme="${visibleTheme}"]`).waitFor({ state: "attached" });
      await page.keyboard.press("Control+k");
      await page.locator("metre-command-palette").getByText("项目记忆", { exact: true }).click();
      const overlay = page.getByRole("dialog", { name: "项目记忆", exact: true });
      await overlay.waitFor({ state: "visible" });
      if (scenario === "denied-save") {
        await assertDeniedMemoryKeyboardFocus(page, overlay, original.text);
        await shot("focus-returned");
      } else {
        await checkEscape(page, overlay, shot);
      }
      const observed = receipts.slice(start).map((fixture) => fixture.summary());
      if (scenario === "denied-save") {
        assertDeniedFocusFixtureReceipts(observed);
      } else {
        assert.ok(
          observed.some(({ lists }) => lists > 0),
          "did not read the seeded row",
        );
        assert.ok(
          observed.every(
            ({ deniedEdits, rejectedUnexpected, unchanged }) =>
              deniedEdits === 0 && rejectedUnexpected === 0 && unchanged,
          ),
          "Escape attempted a save or mutated fixture state",
        );
      }
      assert.deepEqual(forbidden, [], "fixture made an unrelated write");
      assert.deepEqual(pageErrors, [], "uncaught browser page error");
      console.log(JSON.stringify({ target, phase, width, theme, scenario, observed }));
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
