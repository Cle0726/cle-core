#!/usr/bin/env node
// Hosted Metre K8-3 evidence for the real notification bell and focus route.
// Synthetic in-memory records only. Requests, sockets, downloads and mutations are denied.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-notification-bell-disclosure.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "5cf5516f869923efd9d3d60ade51914fda167091";
const fix = "5cf577404175fecea3d5bb17caa53d05745e5770";
const previousFix = "a9c181330aaafe72883081f920f36079e27b7495";
const trees = {
  [base]: "89b118fad846d9795a9abaedc6c2de20f1655ec9",
  [fix]: "f7b16e0d1970869d4371b9a2afabfd7b3ddcdf63",
};
const fields = {
  "apps/metre-web/src/components/metre-app-notification-focus.test.ts": "4996c98de08642c863140d7e9ac3d6983d9cdf9e",
  "apps/metre-web/src/components/metre-app.ts": "0cd3aa91e03bfe0c9c58aa2456231a8db9f7e8f4",
  "apps/metre-web/src/components/topbar/metre-topbar.ts": "7559a5e84975c1d4a764d641c27c0ccf880fb707",
};
const workflow = ".github/workflows/pr-shots.yml";
const workflowBlob = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const helper = process.env.GITHUB_SHA;
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.RUNNER_OS, "Linux");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.equal(process.env.SHOTS_SCRIPT, script);
const positiveRunInteger = (value) => {
  assert.match(value ?? "", /^[1-9][0-9]*$/);
  const result = Number(value);
  assert.ok(Number.isSafeInteger(result));
  return result;
};
const runId = positiveRunInteger(process.env.GITHUB_RUN_ID);
const runAttempt = positiveRunInteger(process.env.GITHUB_RUN_ATTEMPT);
const { inputs } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(inputs.script, script);
assert.equal(inputs.mode, "bare");
assert.equal(JSON.parse(inputs.runs_on), "ubuntu-latest");
const sourceSha = inputs.sha;
assert.ok(sourceSha === base || sourceSha === fix);
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = sourceSha === base ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const names = (left, right) => git("diff", "--name-only", "--no-renames", left, right).split("\n").toSorted();
assert.equal(git("rev-parse", "HEAD"), sourceSha);
assert.equal(git("rev-parse", sourceSha + "^{tree}"), trees[sourceSha]);
assert.equal(git("rev-list", "--parents", "-n", "1", fix), [fix, previousFix, base].join(" "));
assert.deepEqual(names(base, fix), Object.keys(fields).toSorted());
for (const [file, blob] of Object.entries(fields)) {
  assert.equal(git("rev-parse", fix + ":" + file), blob);
}
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + base);
assert.deepEqual(names(base, helper), [script]);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(git("rev-parse", helper + ":" + workflow), workflowBlob);

assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
assert.equal(fs.realpathSync(process.cwd()), fs.realpathSync(root));
const out = path.join(root, "shots");
assert.ok(!fs.existsSync(out), "expected an unused shots directory");
fs.mkdirSync(out);
const dist = path.join(root, "dist", "metre-web");
const childEnv = Object.fromEntries(
  ["PATH", "HOME", "RUNNER_TEMP", "TMPDIR", "LANG", "LC_ALL", "CI", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter((key) => process.env[key] !== undefined)
    .map((key) => [key, process.env[key]]),
);
execFileSync(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(root, "apps", "metre-web"), stdio: "inherit", env: childEnv });
const physical = fs.realpathSync(dist);
const origin = "http://127.0.0.1:48307";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const screenshotHeight = 760;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const records = [];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const width of [390, 1440]) {
    const ctx = await browser.newContext({
      viewport: { width, height: screenshotHeight }, deviceScaleFactor: 1, colorScheme: "light",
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
      page.on("console", (message) => {
        if (message.type() === "error") {
          errors.push(message.text());
        }
      });
      page.on("download", () => downloads.push("attempt"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      await page.evaluate(async () => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) {
          throw new Error("expected isolated bootstrap");
        }
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const app = document.createElement("metre-app");
        const notifications = Array.from({ length: 2 }, (_, index) => Object.freeze({
          id: "synthetic-" + index, kind: "task_complete", threadId: "agent:fixture:notifications",
          title: "合成通知 " + (index + 1), summary: "独立验收夹具", createdAt: 1760000000000 + index,
          read: false, count: 1,
        }));
        Object.freeze(notifications);
        app.model = { ...app.model, notifications, sessions: [{
          key: "agent:fixture:notifications", label: "合成会话",
        }], selectedKey: "agent:fixture:notifications" };
        const actions = [], events = [];
        for (const name of ["mark-read", "mark-all-read", "clear", "clear-all"]) {
          app.addEventListener("metre-notification-" + name, (event) => actions.push(event.type));
        }
        document.body.append(app);
        await app.updateComplete;
        const topbar = app.shadowRoot.querySelector("metre-topbar");
        await topbar.updateComplete;
        const bell = topbar.shadowRoot.querySelector(".notifications-button");
        const help = topbar.shadowRoot.querySelector('button[aria-label="快捷键一览"]');
        if (!bell || !help) {
          throw new Error("missing live topbar controls");
        }
        bell.addEventListener("keydown", (event) => events.push(["bell-key", event.key, event.isTrusted]));
        bell.addEventListener("click", (event) => events.push(["bell-click", event.detail, event.isTrusted]));
        document.addEventListener("keydown", (event) => events.push(["document", event.key, event.isTrusted]), true);
        const isolated = document.createElement("metre-topbar");
        isolated.style.display = "none";
        document.body.append(isolated);
        await isolated.updateComplete;
        const standalone = isolated.shadowRoot.querySelector(".notifications-button").getAttribute("aria-expanded");
        isolated.remove();
        const visible = (button) => {
          const r = button.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth
            && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(button).visibility === "visible";
        };
        const buttons = [...topbar.shadowRoot.querySelectorAll("button")];
        const next = buttons.slice(buttons.indexOf(bell) + 1).find((button) => !button.disabled && visible(button));
        if (!next) {
          throw new Error("no visible ordinary Tab stop follows the live bell");
        }
        window.notificationBellFixture = {
          app, topbar, bell, help, next, visible, standalone, actions, events, notifications,
          focus() {
            let active = document.activeElement;
            while (active?.shadowRoot?.activeElement) {
              active = active.shadowRoot.activeElement;
            }
            return active;
          },
          region() {
            return app.shadowRoot.querySelector("metre-notification-center")?.shadowRoot
              ?.querySelector(".notification-region") ?? null;
          },
        };
      });
      const tabTo = async (property) => {
        for (let i = 0; i < 40; i += 1) {
          await page.keyboard.press("Tab");
          if (await page.evaluate((key) => {
            const f = window.notificationBellFixture;
            return f.focus() === f[key];
          }, property)) {
            return i + 1;
          }
        }
        assert.fail("Tab could not reach " + property);
      };
      const summarize = () => page.evaluate(() => {
        const f = window.notificationBellFixture;
        const active = f.focus();
        const region = f.region();
        return {
          expanded: f.bell.getAttribute("aria-expanded"),
          standalone: f.standalone,
          stableBell: f.bell.isConnected && f.topbar.shadowRoot.querySelector(".notifications-button") === f.bell,
          overlay: Boolean(region),
          help: Boolean(f.app.shadowRoot.querySelector("metre-shortcuts-help")),
          focus: active === f.bell ? "bell" : region && active === region ? "notification-region" : "other",
          unread: f.topbar.shadowRoot.querySelector(".unread-badge")?.textContent ?? null,
          unchanged: f.app.model.notifications === f.notifications && f.notifications.length === 2
            && f.notifications.every((item) => !item.read),
          actions: [...f.actions],
        };
      });
      const capture = async (name) => {
        const file = width + "-" + phase + "-" + name + ".png";
        const full = path.join(out, file);
        await page.screenshot({ path: full, animations: "disabled", caret: "hide" });
        const png = fs.readFileSync(full);
        assert.ok(png.length >= 33 && pngSignature.equals(png.subarray(0, 8)));
        assert.equal(png.toString("ascii", 12, 16), "IHDR");
        const [actualWidth, actualHeight] = [png.readUInt32BE(16), png.readUInt32BE(20)];
        assert.deepEqual([actualWidth, actualHeight], [width, screenshotHeight]);
        return { file, width: actualWidth, height: actualHeight, sha256: createHash("sha256").update(png).digest("hex") };
      };
      const expected = {
        expanded: phase === "candidate" ? "false" : null, standalone: null,
        stableBell: true, overlay: false, help: false, focus: "bell",
        unread: "2", unchanged: true, actions: [],
      };
      const initialTabs = await tabTo("bell");
      const closed = await summarize();
      assert.deepEqual(closed, expected);
      const screenshots = [await capture("closed-focus")];
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => {
        const f = window.notificationBellFixture;
        return f.region() !== null && f.focus() === f.region();
      });
      const entered = await summarize();
      assert.deepEqual(entered, {
        ...expected, expanded: phase === "candidate" ? "true" : null,
        overlay: true, focus: "notification-region",
      });
      screenshots.push(await capture("open-region"));
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => {
        const f = window.notificationBellFixture;
        return f.region() === null && f.focus() === f.bell;
      });
      const escaped = await summarize();
      assert.deepEqual(escaped, expected);
      screenshots.push(await capture("escape-return"));
      await page.keyboard.press("Tab");
      const next = await page.evaluate(() => {
        const f = window.notificationBellFixture;
        return { correct: f.focus() === f.next, label: f.next.getAttribute("aria-label"), helpVisible: f.visible(f.help) };
      });
      assert.equal(next.correct, true, "Tab after returning to the bell lands on the next visible topbar control");
      let helpTabs = 0;
      if (next.helpVisible) {
        if (!await page.evaluate(() => {
          const f = window.notificationBellFixture;
          return f.focus() === f.help;
        })) {
          helpTabs = await tabTo("help");
        }
        await page.keyboard.press("Enter");
      } else {
        await page.keyboard.press("Control+/");
      }
      await page.waitForFunction(() => window.notificationBellFixture.app.shadowRoot.querySelector("metre-shortcuts-help"));
      const other = await summarize();
      assert.deepEqual(other, { ...expected, help: true, focus: "other" });
      screenshots.push(await capture("unrelated-help"));
      const events = await page.evaluate(() => window.notificationBellFixture.events);
      assert.ok(events.some(([source, key, trusted]) => source === "document" && key === "Tab" && trusted));
      assert.ok(events.some(([source, key, trusted]) => source === "document" && key === "Escape" && trusted));
      assert.deepEqual(events.filter(([source, key]) => source === "bell-click" || (source === "bell-key" && key === "Enter")),
        [["bell-key", "Enter", true], ["bell-click", 0, true]]);
      assert.deepEqual([denied, sockets, errors, downloads], [[], [], [], []]);
      records.push({
        width, initialTabs, next, helpTabs, closed, entered, escaped, other, events, screenshots,
        routes, denied, sockets, errors, downloads,
      });
    } finally {
      await ctx.close();
    }
  }
  const receipt = {
    app: sourceSha, tree: trees[sourceSha], helper, helperBlob, workflowBlob,
    runId, runAttempt, phase, browser: browser.version(), records,
  };
  fs.writeFileSync(path.join(out, "metre-notification-bell-disclosure-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_NOTIFICATION_BELL_DISCLOSURE_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
