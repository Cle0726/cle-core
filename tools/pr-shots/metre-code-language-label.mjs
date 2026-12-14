#!/usr/bin/env node
// Hosted evidence for the real Metre timeline's command_output.delta language label.
// No commands, clipboard, modules outside the built bundle, sockets, or real profile data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-code-language-label.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "f0641f817d9a760615dbfc4d5b42944f1e26e395";
const fix = "2b4bc69f4b489b42e3940f3973c22943b5d14635";
const previousFix = "42fcf66beb1c4af2d73cbafc869f2b90efc0a15d";
const trees = {
  [base]: "9f8cbbd812ffdb99943c110bed923a56a14f4141",
  [fix]: "36aad3bd336eda915896fd13919d497ecb8f03b4",
};
const product = {
  "apps/metre-web/src/components/code-block/code-block-state.ts": "ed725388c1e1543172f09faef4443a3c0cc66d11",
  "apps/metre-web/src/components/code-block/code-block-state.test.ts": "0e1bdb59cfcce7a5054dd4a10df4384156d95afd",
};
const workflow = ".github/workflows/pr-shots.yml";
const workflowBlob = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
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
const helper = process.env.GITHUB_SHA;
assert.ok(app === base || app === fix);
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = app === base ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const files = (a, b) => git("diff", "--name-only", "--no-renames", a, b).split("\n").sort();
assert.equal(git("rev-parse", "HEAD"), app);
assert.equal(git("rev-parse", app + "^{tree}"), trees[app]);
assert.equal(git("merge-base", base, fix), base);
assert.equal(git("rev-list", "--parents", "-n", "1", fix), fix + " " + previousFix + " " + base);
assert.deepEqual(files(base, fix), Object.keys(product).sort());
for (const [file, blob] of Object.entries(product)) assert.equal(git("rev-parse", fix + ":" + file), blob);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + base);
assert.deepEqual(files(base, helper), [script]);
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
  { id: "literal-constructor", language: "  Constructor  ", old: "function Object() { [native code] }", label: "Constructor", code: "synthetic output one" },
  { id: "literal-proto", language: "__proto__", old: "[object Object]", label: "__proto__", code: "synthetic output two" },
  { id: "known-alias", language: "  JS  ", label: "JavaScript", code: "synthetic output three" },
  { id: "unknown-control", language: "  Zig  ", label: "Zig", code: "synthetic output four" },
  { id: "empty-control", language: "", label: "纯文本", code: "synthetic output five" },
];
const digest = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const records = [];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const width of [390, 820]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 860 }, deviceScaleFactor: 1, colorScheme: "light",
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
          await route.fulfill({ status: 204 });
          return;
        }
        denied.push([req.method(), url.origin, url.pathname]);
        await route.abort("blockedbyclient");
      });
      await ctx.routeWebSocket("**", async (socket) => {
        sockets.push("attempt");
        await socket.close({ code: 1008, reason: "fixture forbids gateway" });
      });
      await ctx.addInitScript(() => {
        const guard = window.__codeLanguageClipboardAttempts = [];
        Object.defineProperty(navigator, "clipboard", {
          value: Object.fromEntries(["write", "writeText", "read", "readText"].map((op) => [op, () => {
            guard.push(op);
            throw Error("fixture forbids clipboard");
          }])),
        });
      });
      const page = await ctx.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      page.on("download", () => downloads.push("attempt"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      const actual = await page.evaluate(async (fixtures) => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) throw Error("expected isolated bootstrap");
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const surface = document.createElement("main");
        surface.style.cssText = "width:100%;height:800px;overflow:hidden;background:var(--metre-bg)";
        const timeline = document.createElement("metre-timeline");
        if (!timeline.updateComplete) throw Error("compiled timeline not registered");
        timeline.sessionKey = "agent:fixture:code-language";
        timeline.pinStorage = null;
        timeline.items = fixtures.map(({ id, code, language }, i) => {
          const kind = "command_output.delta";
          return {
            type: "event", id, kind, sequence: i + 1, threadId: timeline.sessionKey,
            envelope: { id, kind, sequence: i + 1, threadId: timeline.sessionKey, payload: { code, language } },
          };
        });
        surface.append(timeline);
        document.body.append(surface);
        await timeline.updateComplete;
        const turns = [...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
        if (turns.length !== fixtures.length) throw Error("wrong count of real timeline turns");
        await Promise.all(turns.map((turn) => turn.updateComplete));
        const blocks = turns.map((turn) => turn.shadowRoot.querySelector("metre-code-block"));
        if (blocks.some((block) => !block)) throw Error("missing actual rendered code block");
        await Promise.all(blocks.map((block) => block.updateComplete));
        await document.fonts.ready;
        if (!timeline.isConnected || document.querySelector("metre-app") ||
            turns.some((turn, i) => turn.shadowRoot.querySelector("metre-code-block") !== blocks[i])) {
          throw Error("timeline identity changed");
        }
        return blocks.map((block, i) => {
          const shadow = block.shadowRoot;
          const label = shadow.querySelector(".language-label");
          const box = label.getBoundingClientRect();
          const css = getComputedStyle(label);
          return {
            id: turns[i].item.id,
            label: label.textContent.trim(),
            code: [...shadow.querySelectorAll(".code-line")].map((line) => line.textContent),
            visible: box.width > 0 && box.height > 0 && box.left >= 0 &&
              box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
              css.display !== "none" && css.visibility === "visible" && css.opacity !== "0",
            copyState: shadow.querySelector("[data-copy-state]").dataset.copyState,
          };
        });
      }, samples);
      assert.deepEqual(actual, samples.map((sample) => ({
        id: sample.id,
        label: phase === "baseline" ? (sample.old ?? sample.label) : sample.label,
        code: [sample.code],
        visible: true,
        copyState: "idle",
      })));
      const file = width + "-" + phase + "-command-output.png";
      const shot = path.join(out, file);
      await page.screenshot({ path: shot, animations: "disabled", caret: "hide" });
      const clipboard = await page.evaluate(() => window.__codeLanguageClipboardAttempts);
      assert.deepEqual([denied, sockets, errors, downloads, clipboard], [[], [], [], [], []]);
      records.push({ width, actual, routes, denied, sockets, errors, downloads, clipboard,
        screenshots: [{ name: file, sha256: digest(shot) }] });
    } finally {
      await ctx.close();
    }
  }
  const receipt = { app, tree: trees[app], helper, helperBlob, workflowBlob, phase, browser: browser.version(), records };
  fs.writeFileSync(path.join(out, "metre-code-language-label-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_CODE_LANGUAGE_LABEL_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
