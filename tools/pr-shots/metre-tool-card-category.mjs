#!/usr/bin/env node
// Hosted Metre K8-3 evidence: render tool_call badges in the real standalone timeline.
// Synthetic in-memory envelopes only; no gateway, tool execution, real profile, or clipboard.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-tool-card-category.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "f61ab1e1ce6c8146a36329a29fa4e99e818a7e9d";
const previousFix = "2fd8af243866fea170cf67d0719fa3c3bfc96462";
const fix = "4e62676613a0fb1f975250d3f59798516637be24";
const trees = {
  [base]: "3dd1a3384d8cff000b66461268fb5e315d49fb63",
  [fix]: "9f8cbbd812ffdb99943c110bed923a56a14f4141",
};
const fields = {
  "apps/metre-web/src/components/tool-cards/tool-card-state.ts": "400e68f20396bd6e46c70ac0a71473f5bb3d326e",
  "apps/metre-web/src/components/tool-cards/tool-card-state.test.ts": "fc5c82356765f9a9e1804039230ef7b9fe15099b",
};
const workflow = ".github/workflows/pr-shots.yml";
const workflowBlob = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const helper = process.env.GITHUB_SHA;
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.RUNNER_OS, "Linux");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
const { inputs } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(inputs.script, script);
assert.equal(inputs.mode, "bare");
const app = inputs.sha;
assert.ok(app === base || app === fix);
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = app === base ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const names = (left, right) => git("diff", "--name-only", "--no-renames", left, right).split("\n").sort();
assert.equal(git("rev-parse", "HEAD"), app);
assert.equal(git("rev-parse", app + "^{tree}"), trees[app]);
assert.equal(git("rev-list", "--parents", "-n", "1", fix), fix + " " + previousFix + " " + base);
assert.deepEqual(names(base, fix), Object.keys(fields).sort());
for (const [file, blob] of Object.entries(fields)) assert.equal(git("rev-parse", fix + ":" + file), blob);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + base);
assert.deepEqual(names(base, helper), [script]);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(git("rev-parse", helper + ":" + workflow), workflowBlob);

const at = process.argv.indexOf("--out");
assert.ok(at >= 0 && process.argv[at + 1]);
const out = path.resolve(process.argv[at + 1]);
fs.mkdirSync(out, { recursive: true });
const dist = path.join(root, "dist", "metre-web");
const childEnv = Object.fromEntries(
  ["PATH", "HOME", "RUNNER_TEMP", "TMPDIR", "LANG", "LC_ALL", "CI", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter((key) => process.env[key] !== undefined)
    .map((key) => [key, process.env[key]]),
);
execFileSync(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(root, "apps", "metre-web"), stdio: "inherit", env: childEnv });
const physical = fs.realpathSync(dist);
const origin = "http://127.0.0.1:48298";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const samples = [
  { id: "legacy-read", payload: { tool: "read", status: "completed" }, title: "read", expected: "读取", status: "已完成" },
  { id: "legacy-write", payload: { tool: "write_file", status: "completed", output: "synthetic output" }, title: "write_file", expected: "写入", status: "已完成" },
  { id: "legacy-command", payload: { tool: "bash", status: "completed" }, title: "bash", expected: "命令", status: "已完成" },
  { id: "known-control", payload: { name: "read", tool: "bash", status: "completed" }, title: "read", baseline: "读取", expected: "读取", status: "已完成" },
  { id: "unknown-control", payload: { name: "custom-task", tool: "read", status: "running" }, title: "custom-task", expected: "工具", status: "运行中" },
];
const digest = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const records = [];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const width of [390, 820]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 760 }, deviceScaleFactor: 1, colorScheme: "light",
      locale: "zh-CN", reducedMotion: "reduce", serviceWorkers: "block",
      acceptDownloads: false, permissions: [],
    });
    try {
      const denied = [], sockets = [], errors = [], downloads = [], routes = [];
      await ctx.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/")) {
          const file = path.resolve(dist, decodeURIComponent(url.pathname.slice(7)) || "index.html");
          const ext = path.extname(file);
          if (file.startsWith(dist + path.sep) && Object.hasOwn(mime, ext) && fs.existsSync(file) &&
              fs.statSync(file).isFile() && fs.realpathSync(file).startsWith(physical + path.sep)) {
            routes.push(url.pathname);
            await route.fulfill({
              path: file, contentType: mime[ext],
              headers: { "content-security-policy": csp, "referrer-policy": "no-referrer" },
            });
            return;
          }
        }
        if (req.method() === "GET" && url.origin === origin && url.pathname === "/favicon.ico") {
          await route.fulfill({ status: 204 }); return;
        }
        denied.push([req.method(), url.origin, url.pathname]);
        await route.abort("blockedbyclient");
      });
      await ctx.routeWebSocket("**", async (socket) => {
        sockets.push("attempt");
        await socket.close({ code: 1008, reason: "fixture forbids gateway" });
      });
      const page = await ctx.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      page.on("download", () => downloads.push("attempt"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      await page.evaluate(async (fixtures) => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) throw Error("expected isolated bootstrap");
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const surface = document.createElement("main");
        // Only presentation of the test surface; real timeline and cards render untouched.
        surface.style.cssText = "width:100%;height:680px;overflow:hidden;background:var(--metre-bg)";
        const timeline = document.createElement("metre-timeline");
        if (!timeline.updateComplete) throw Error("compiled timeline component is not registered");
        timeline.sessionKey = "agent:fixture:tool-kind";
        timeline.pinStorage = null;
        timeline.items = fixtures.map(({ id, payload }, i) => ({
          type: "event", id, kind: "tool_call", sequence: i + 1, threadId: timeline.sessionKey,
          envelope: { id, kind: "tool_call", sequence: i + 1, threadId: timeline.sessionKey, payload },
        }));
        surface.append(timeline);
        document.body.append(surface);
        await timeline.updateComplete;
        const turns = [...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
        if (turns.length !== fixtures.length) throw Error("wrong number of real timeline turns");
        await Promise.all(turns.map((turn) => turn.updateComplete));
        const cards = turns.map((turn) => turn.shadowRoot.querySelector("metre-tool-card"));
        if (cards.some((card) => !card)) throw Error("timeline missing real tool card");
        await Promise.all(cards.map((card) => card.updateComplete));
        window.__toolCategoryFixture = { timeline, turns, cards, events: [] };
        const header = cards[1].shadowRoot.querySelector(".header");
        header.addEventListener("keydown", (event) => {
          window.__toolCategoryFixture.events.push(["key", event.key, event.isTrusted]);
        }, { once: true });
        header.addEventListener("click", (event) => {
          window.__toolCategoryFixture.events.push(["click", event.detail, event.isTrusted]);
        }, { once: true });
      }, samples);
      const summarize = () => page.evaluate(() => {
        const { timeline, turns, cards } = window.__toolCategoryFixture;
        if (!timeline.isConnected || document.querySelector("metre-app") ||
            turns.some((turn, i) => turn.shadowRoot.querySelector("metre-tool-card") !== cards[i])) {
          throw Error("timeline identity changed");
        }
        return cards.map((card) => {
          const shadow = card.shadowRoot;
          const badge = shadow.querySelector(".kind");
          const rect = badge.getBoundingClientRect();
          const style = getComputedStyle(badge);
          return {
            id: card.id,
            category: badge.textContent.trim(),
            visible: rect.width > 0 && rect.height > 0 && rect.left >= 0 &&
              rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
              style.display !== "none" && style.visibility === "visible" && style.opacity !== "0",
            title: shadow.querySelector(".title").textContent.trim(),
            status: shadow.querySelector(".status").textContent.trim(),
            expanded: shadow.querySelector(".header").getAttribute("aria-expanded"),
            body: shadow.querySelector("pre")?.textContent ?? null,
          };
        });
      });
      const expected = samples.map((sample) => ({
        id: sample.id, category: phase === "baseline" ? (sample.baseline ?? "工具") : sample.expected,
        visible: true, title: sample.title, status: sample.status, expanded: "false", body: null,
      }));
      const collapsed = await summarize();
      assert.deepEqual(collapsed, expected);
      const screenshots = [];
      const capture = async (name) => {
        const file = width + "-" + phase + "-" + name + ".png";
        const full = path.join(out, file);
        await page.screenshot({ path: full, animations: "disabled", caret: "hide" });
        screenshots.push({ name: file, sha256: digest(full) });
      };
      await capture("collapsed");
      const header = page.locator("metre-timeline metre-tool-card").nth(1).locator("button.header");
      await header.press("Enter");
      await page.waitForFunction(() => window.__toolCategoryFixture.cards[1].shadowRoot.querySelector(".header")
        .getAttribute("aria-expanded") === "true");
      const expanded = await summarize();
      assert.deepEqual(expanded, expected.map((item, i) => i === 1
        ? { ...item, expanded: "true", body: "synthetic output" }
        : item));
      const events = await page.evaluate(() => window.__toolCategoryFixture.events);
      assert.deepEqual(events, [["key", "Enter", true], ["click", 0, true]]);
      await capture("expanded");
      assert.deepEqual([denied, sockets, errors, downloads], [[], [], [], []]);
      records.push({ width, collapsed, expanded, events, screenshots, routes, denied, sockets, errors, downloads });
    } finally {
      await ctx.close();
    }
  }
  const receipt = { app, tree: trees[app], helper, helperBlob, workflowBlob, phase, browser: browser.version(), records };
  fs.writeFileSync(path.join(out, "metre-tool-card-category-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_TOOL_CARD_CATEGORY_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
