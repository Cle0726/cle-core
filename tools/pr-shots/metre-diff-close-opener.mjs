#!/usr/bin/env node
// Hosted Metre K8-3 evidence: explicitly close a real Diff pane with Enter.
// Pins are prespecified; no gateway, installed app, real profile, or clipboard.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-diff-close-opener.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "32ee39ce606af25dbb1d897b1d8fcc4e9d38f837";
const fix = "7cdf9fdd61a3aa735a8f0acdfe3a0df176f99468";
const previousFix = "0cb5c1ed840d8efb8a3f352f0441c70cb01975f3";
const trees = {
  [base]: "c92dbf6ffb3c97fa02da567554821795a305c41e",
  [fix]: "3dd1a3384d8cff000b66461268fb5e315d49fb63",
};
const fields = {
  "apps/metre-web/src/components/metre-app-diff-close-focus.test.ts": "3ee61dbfe1f0ffaea02f8d5a77033bd4fab5042d",
  "apps/metre-web/src/components/metre-app.ts": "20ca82daf1800c0480e6fa2fa0e15887816d145b",
  "apps/metre-web/src/components/topbar/metre-topbar.ts": "95b78f17a3a7c77955bd5e8eaafb5f1a9f12fa9c",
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
const origin = "http://127.0.0.1:48295";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const diffText = "diff --git a/example.txt b/example.txt\n--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+after\n";
const records = [];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const width of [820, 1440]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: "light",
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
      await page.evaluate(async (fixture) => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) throw Error("expected isolated bootstrap");
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const shell = document.createElement("metre-app");
        const key = "agent:fixture:diff-focus";
        shell.model = {
          sessions: [{ key, label: "差异测试" }], selectedKey: key,
          connection: "disconnected", diffText: fixture,
        };
        document.body.append(shell);
        await shell.updateComplete;
        const dock = shell.shadowRoot?.querySelector(".live-shell");
        const bar = shell.shadowRoot?.querySelector("metre-topbar");
        await Promise.all([dock?.updateComplete, bar?.updateComplete]);
        const buttons = [...(bar?.shadowRoot?.querySelectorAll(".pane-button") ?? [])];
        const opener = buttons.find((x) => x.textContent.trim() === "差异");
        const other = buttons.find((x) => x.textContent.trim() === "工作台");
        if (!dock || !bar || !opener || !other || shell.model.rpc || shell.scenarioSnapshot) {
          throw Error("expected real disconnected shell and explicit topbar buttons");
        }
        const p = window.__diffFocusProof = { shell, dock, bar, opener, other, events: [] };
        shell.addEventListener("workbench-close", (event) => {
          if (event.composedPath()[0]?.localName !== "metre-diff-panel") throw Error("unrelated close event");
          p.events.push(["close", "diff"]);
        });
        p.mark = (element, name) => {
          element.addEventListener("keydown", (e) => p.events.push([name, "keydown", e.key, e.isTrusted]), { once: true });
          element.addEventListener("click", (e) => p.events.push([name, "click", e.detail, e.isTrusted]), { once: true });
        };
        p.active = () => {
          let current = document.activeElement;
          while (current?.shadowRoot?.activeElement) current = current.shadowRoot.activeElement;
          if (current === opener) return "diff-opener";
          if (current === other) return "workbench-opener";
          if (current === p.close) return "diff-close";
          if (!current || current === document.body || current === document.documentElement) return "unfocused";
          return "unexpected:" + current.localName;
        };
      }, diffText);
      const bar = page.locator("metre-app metre-topbar");
      let drawerPrerequisite = null;
      if (width === 820) {
        const layout = page.locator("metre-app metre-live-layout.live-shell");
        const drawer = layout.locator(".stack-sidebar");
        const toggle = bar.getByRole("button", { name: "切换侧边栏", exact: true });
        await layout.locator('.shell[data-split-mode="overlay"]').waitFor({ state: "visible" });
        await drawer.waitFor({ state: "visible" });
        assert.equal(await drawer.count(), 1);
        assert.equal(await toggle.getAttribute("aria-expanded"), "true");
        assert.equal(await page.locator("metre-app metre-diff-panel").count(), 0);
        await toggle.evaluate((button) => button.addEventListener("click", (event) => {
          window.__diffFocusProof.drawerClick = [event.isTrusted, event.detail];
        }, { once: true, capture: true }));
        await toggle.click();
        await drawer.waitFor({ state: "hidden" });
        assert.equal(await drawer.count(), 1);
        assert.notEqual(await drawer.getAttribute("hidden"), null);
        assert.equal(await toggle.getAttribute("aria-expanded"), "false");
        assert.equal(await page.locator("metre-app metre-diff-panel").count(), 0);
        assert.deepEqual(await page.evaluate(() => window.__diffFocusProof.drawerClick), [true, 1]);
        drawerPrerequisite = {
          name: "切换侧边栏", action: "pointer-click", trusted: true, detail: 1,
          initialExpanded: true, finalExpanded: false, drawerHidden: true, beforeDiffOpen: true,
        };
        console.log("METRE_DIFF_DRAWER_CLOSED=" + JSON.stringify({ width, app, phase, ...drawerPrerequisite }));
      }
      const opener = bar.getByRole("button", { name: "差异", exact: true });
      const panel = page.locator("metre-app metre-diff-panel");
      const closer = panel.getByRole("button", { name: "收起差异", exact: true });
      const image = async (target, step) => {
        const name = width + "-" + phase + "-" + step + ".png";
        const file = path.join(out, name);
        await target.screenshot({ path: file, animations: "disabled" });
        const bytes = fs.readFileSync(file);
        return { name, sha256: createHash("sha256").update(bytes).digest("hex") };
      };
      const checkpoint = () => page.evaluate(async () => {
        const p = window.__diffFocusProof;
        await p.shell.updateComplete;
        await p.bar.updateComplete;
        if (document.querySelector("metre-app") !== p.shell || !p.opener.isConnected || p.shell.model.rpc) {
          throw Error("unexpected live owner/transport");
        }
        return {
          mode: p.dock.shadowRoot?.querySelector(".shell")?.dataset.splitMode,
          active: p.active(), pressed: p.opener.getAttribute("aria-pressed"),
          mounted: Boolean(p.shell.shadowRoot?.querySelector("metre-diff-panel")),
          sameOpenButton: [...p.bar.shadowRoot.querySelectorAll(".pane-button")].includes(p.opener),
        };
      });
      const mode = width === 820 ? "overlay" : "dock";
      const activeBefore = { mode, active: "diff-close", pressed: "true", mounted: true, sameOpenButton: true };
      const after = (active) => ({ mode, active, pressed: "false", mounted: false, sameOpenButton: true });
      const checks = {};
      const screenshots = [];
      for (const movesFocus of [false, true]) {
        await page.evaluate(() => {
          const p = window.__diffFocusProof;
          p.mark(p.opener, "diff-open");
        });
        await opener.focus();
        await page.keyboard.press("Enter");
        await closer.waitFor({ state: "visible" });
        assert.ok(await closer.isEnabled());
        await page.evaluate((move) => {
          const p = window.__diffFocusProof;
          const panel = p.shell.shadowRoot.querySelector("metre-diff-panel");
          p.close = panel.shadowRoot.querySelector('button[aria-label="收起差异"]');
          p.mark(p.close, "diff-close");
          if (move) {
            // Counter-case only: simulate another UI consumer focusing a real
            // available control before Lit removes the old focused element.
            p.shell.addEventListener("workbench-close", () => p.other.focus(), { once: true });
          }
        }, movesFocus);
        await closer.focus();
        assert.deepEqual(await checkpoint(), activeBefore);
        if (!movesFocus) screenshots.push(await image(panel, "before-close"));
        await page.keyboard.press("Enter");
        await panel.waitFor({ state: "detached" });
        const result = await checkpoint();
        const expected = movesFocus ? "workbench-opener" : phase === "candidate" ? "diff-opener" : "unfocused";
        assert.deepEqual(result, after(expected));
        checks[movesFocus ? "other" : "explicit"] = result;
        screenshots.push(await image(bar, movesFocus ? "other-focus" : "after-close"));
        assert.deepEqual(await checkpoint(), result);
      }
      const events = await page.evaluate(() => window.__diffFocusProof.events);
      const once = [
        ["diff-open", "keydown", "Enter", true], ["diff-open", "click", 0, true],
        ["diff-close", "keydown", "Enter", true], ["close", "diff"], ["diff-close", "click", 0, true],
      ];
      assert.deepEqual(events, [...once, ...once]);
      assert.deepEqual([denied, sockets, errors, downloads], [[], [], [], []]);
      assert.ok(routes.includes("/metre/") && routes.some((url) => url.endsWith(".js")));
      records.push({ width, drawerPrerequisite, checks, events, screenshots, routes: routes.toSorted(), denied, sockets, errors, downloads });
    } finally {
      await ctx.close();
    }
  }
  const receipt = { app, tree: trees[app], helper, helperBlob, workflowBlob, phase, browser: browser.version(), records };
  fs.writeFileSync(path.join(out, "diff-close-focus.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_DIFF_CLOSE_FOCUS_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
