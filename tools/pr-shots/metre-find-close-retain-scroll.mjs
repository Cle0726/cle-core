#!/usr/bin/env node
// Hosted Metre K8-3 evidence: close real in-thread search without leaving the revealed passage.
// Private repro harness: fake timeline only; no gateway, real profile, downloads, or clipboard.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-find-close-retain-scroll.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "32ee39ce606af25dbb1d897b1d8fcc4e9d38f837";
const fix = "b313f068e9685d8d961f07787a968d71d030fb48";
const trees = {
  [base]: "c92dbf6ffb3c97fa02da567554821795a305c41e",
  [fix]: "a4b7c8ecd13989d0cf06fe4cea114528d97eb589",
};
const fields = {
  "apps/metre-web/src/components/search/thread-find-controller.ts": "9abde4d49dfe696f36d31526e3bb58ddef5eadfc",
  "apps/metre-web/src/components/search/thread-find-controller.test.ts": "c81591a790ff785dd841372054020a1c5fa69183",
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
if (phase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", fix), fix + " " + base);
  assert.deepEqual(names(base, fix), Object.keys(fields).sort());
  for (const [file, blob] of Object.entries(fields)) assert.equal(git("rev-parse", fix + ":" + file), blob);
}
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
const origin = "http://127.0.0.1:48299";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const query = "QuartzNeedle38";
const digest = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const records = [];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const width of [390, 820]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 }, deviceScaleFactor: 1, colorScheme: "light",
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
      await page.evaluate(async (needle) => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) throw Error("expected isolated bootstrap");
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const shell = document.createElement("metre-app");
        const key = "agent:fixture:find-retain-scroll";
        shell.model = {
          sessions: [{ key, label: "查找位置测试" }], selectedKey: key,
          connection: "disconnected",
        };
        const mk = (id, sequence, kind, payload) => ({
          type: "event", id, sequence, kind, threadId: key,
          envelope: { id, sequence, kind, threadId: key, payload },
        });
        shell.items = [
          mk("earlier-tool", 1, "tool_call", { name: "read", status: "completed" }),
          ...Array.from({ length: 60 }, (_, i) => mk("fixture-row-" + (i + 1), i + 2, "assistant_message", {
            text: i === 37 ? "阅读目标 " + needle
              : "合成会话行 " + (i + 1) + "。这段文字只用于让滚动容器产生足够的阅读距离。",
          })),
        ];
        document.body.append(shell);
        await shell.updateComplete;
        const timeline = shell.shadowRoot.querySelector("metre-timeline");
        if (!timeline || shell.model.rpc || shell.scenarioSnapshot || shell.items.length !== 61) {
          throw Error("expected real disconnected shell and all timeline items");
        }
        timeline.pinStorage = null;
        await timeline.updateComplete;
        const rows = [...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
        if (rows.length !== 61) throw Error("expected 61 real mounted rows");
        await Promise.all(rows.map((row) => row.updateComplete));
        const tool = rows[0].shadowRoot.querySelector("metre-tool-card");
        if (!tool) throw Error("earlier tool omitted");
        await tool.updateComplete;
        const anchor = tool.shadowRoot.querySelector("button.header");
        const target = rows[38];
        const scroll = timeline.shadowRoot.querySelector(".scroll");
        if (!anchor || !target?.shadowRoot?.textContent?.includes(needle) || !scroll
            || scroll.scrollHeight <= scroll.clientHeight * 3) throw Error("invalid scroll fixture");
        const fixture = window.__findCloseReceipt = { shell, timeline, tool, anchor, target, scroll, events: [] };
        fixture.active = () => {
          let current = document.activeElement;
          while (current?.shadowRoot?.activeElement) current = current.shadowRoot.activeElement;
          return current;
        };
        document.addEventListener("keydown", (event) => {
          if (event.key === "Escape" || (event.ctrlKey && event.key.toLowerCase() === "f")) {
            const el = event.composedPath()[0];
            fixture.events.push({
              key: event.key, ctrl: event.ctrlKey, trusted: event.isTrusted,
              target: el === anchor ? "earlier-tool" : el?.classList?.contains("find-input") ? "find-input" : "other",
            });
          }
        }, true);
        anchor.addEventListener("click", (event) => {
          fixture.events.push({ click: "earlier-tool", trusted: event.isTrusted, detail: event.detail });
        });
        scroll.addEventListener("wheel", (event) => {
          fixture.events.push({ wheel: event.deltaY, trusted: event.isTrusted });
        }, { passive: true });
        fixture.state = () => {
          const currentTimeline = shell.shadowRoot.querySelector("metre-timeline");
          const bar = shell.shadowRoot.querySelector("metre-find-bar");
          const input = bar?.shadowRoot?.querySelector("input.find-input");
          const height = scroll.getBoundingClientRect();
          const visible = (el) => {
            const rect = el.getBoundingClientRect();
            return rect.top >= height.top - 1 && rect.bottom <= height.bottom + 1 && rect.height > 0;
          };
          return {
            sameTimeline: currentTimeline === timeline,
            anchorConnected: anchor.isConnected && tool.shadowRoot.querySelector("button.header") === anchor,
            scrollTop: scroll.scrollTop, maxScroll: scroll.scrollHeight - scroll.clientHeight,
            documentScroll: document.scrollingElement.scrollTop,
            barPresent: !!bar, hit: bar?.getState() ?? null,
            openerVisible: visible(anchor), targetVisible: visible(target),
            focus: fixture.active() === anchor ? "earlier-tool"
              : input && fixture.active() === input ? "find-input" : "other",
          };
        };
      }, query);
      const drawer = page.locator("metre-app metre-live-layout.live-shell .stack-sidebar");
      const toggle = page.locator("metre-app metre-topbar").getByRole("button", { name: "切换侧边栏", exact: true });
      const drawerBefore = await toggle.getAttribute("aria-expanded");
      if (drawerBefore === "true") {
        await toggle.click();
        await drawer.waitFor({ state: "hidden" });
      } else {
        assert.equal(drawerBefore, "false");
      }
      assert.notEqual(await drawer.getAttribute("hidden"), null);
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      const scroll = page.locator("metre-app metre-timeline .scroll");
      const bounds = await scroll.boundingBox();
      assert.ok(bounds && bounds.width > 100 && bounds.height > 100);
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      // From the tail's normal initial mount, exercise natural input, not scrollTop injection.
      await page.mouse.wheel(0, -20000);
      await page.waitForFunction(() => window.__findCloseReceipt.state().scrollTop < 1);
      const anchor = page.locator("metre-app metre-timeline metre-tool-card button.header");
      const bar = page.locator("metre-app metre-find-bar");
      const input = bar.locator("input.find-input");
      await anchor.click();
      await anchor.click();
      const state = () => page.evaluate(() => window.__findCloseReceipt.state());
      const openFind = async () => {
        await page.keyboard.press("Control+f");
        await page.waitForFunction(() => window.__findCloseReceipt.state().focus === "find-input");
      };
      const closeFind = async () => {
        await page.keyboard.press("Escape");
        await bar.waitFor({ state: "detached" });
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      };
      const screenshots = [];
      const capture = async (step) => {
        const name = width + "-" + phase + "-" + step + ".png";
        const full = path.join(out, name);
        await page.screenshot({ path: full, animations: "disabled", caret: "hide" });
        screenshots.push({ name, sha256: digest(full) });
      };
      const start = await state();
      console.log("METRE_FIND_CLOSE_SCROLL_START=" + JSON.stringify({ width, app, phase, start }));
      assert.ok(start.sameTimeline && start.anchorConnected && start.openerVisible && !start.targetVisible);
      assert.equal(start.scrollTop, 0);
      assert.equal(start.focus, "earlier-tool");
      await openFind();
      const controlBefore = await state();
      assert.ok(controlBefore.openerVisible && controlBefore.barPresent);
      await closeFind();
      const controlAfter = await state();
      assert.equal(controlAfter.focus, "earlier-tool");
      assert.equal(controlAfter.scrollTop, start.scrollTop);
      assert.equal(controlAfter.documentScroll, start.documentScroll);
      assert.ok(controlAfter.sameTimeline && controlAfter.anchorConnected && controlAfter.openerVisible);
      await capture("near-opener-control");

      await openFind();
      assert.equal(await input.count(), 1);
      await page.keyboard.type(query);
      await page.waitForFunction(() => {
        const s = window.__findCloseReceipt.state();
        return s.hit?.total === 1 && s.hit?.current === 0 && s.targetVisible;
      });
      const before = await state();
      console.log("METRE_FIND_CLOSE_SCROLL_BEFORE=" + JSON.stringify({ width, app, phase, before }));
      assert.equal(before.hit.query, query);
      assert.equal(before.focus, "find-input");
      assert.ok(before.sameTimeline && before.anchorConnected && before.targetVisible && !before.openerVisible);
      assert.ok(before.scrollTop > 500 && before.maxScroll - before.scrollTop > 160);
      await capture("revealed-before-escape");
      await closeFind();
      const after = await state();
      await capture("after-escape");
      const events = await page.evaluate(() => window.__findCloseReceipt.events);
      await page.keyboard.press("Tab");
      const nextKeyboardFocus = await page.evaluate(() => {
        const f = window.__findCloseReceipt;
        const el = f.active();
        return { tag: el?.tagName ?? null, label: el?.getAttribute("aria-label") ?? null,
          sameAsOpener: el === f.anchor, scrollTop: f.scroll.scrollTop };
      });
      const record = { width, phase, start, controlBefore, controlAfter, before, after,
        nextKeyboardFocus, drawerBefore, events, screenshots, routes, denied, sockets, errors, downloads };
      records.push(record);
      console.log("METRE_FIND_CLOSE_SCROLL_CASE=" + JSON.stringify({ app, ...record }));
      assert.deepEqual(events.filter((e) => e.key), [
        { key: "f", ctrl: true, trusted: true, target: "earlier-tool" },
        { key: "Escape", ctrl: false, trusted: true, target: "find-input" },
        { key: "f", ctrl: true, trusted: true, target: "earlier-tool" },
        { key: "Escape", ctrl: false, trusted: true, target: "find-input" },
      ]);
      assert.ok(events.some((e) => e.wheel < 0 && e.trusted));
      const clicks = events.filter((e) => e.click);
      assert.equal(clicks.length, 2);
      assert.ok(clicks.every((e) => e.click === "earlier-tool" && e.trusted && (e.detail === 1 || e.detail === 2)));
      assert.deepEqual([denied, sockets, errors, downloads], [[], [], [], []]);
      assert.ok(after.sameTimeline && after.anchorConnected && !after.barPresent);
      assert.equal(after.focus, "earlier-tool");
      assert.equal(after.documentScroll, before.documentScroll);
      if (phase === "baseline") {
        assert.ok(before.scrollTop - after.scrollTop > 500 && after.openerVisible && !after.targetVisible,
          "stock did not jump to the earlier focused opener inside the same scroll container");
      } else {
        assert.ok(Math.abs(after.scrollTop - before.scrollTop) <= 1 && !after.openerVisible && after.targetVisible,
          "candidate did not preserve the revealed position while returning logical focus");
      }
    } finally {
      await ctx.close();
    }
  }
  const receipt = { app, tree: trees[app], helper, helperBlob, workflowBlob, phase, browser: browser.version(), records };
  fs.writeFileSync(path.join(out, "metre-find-close-scroll-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_FIND_CLOSE_SCROLL_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
