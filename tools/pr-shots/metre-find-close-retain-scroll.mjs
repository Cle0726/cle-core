#!/usr/bin/env node
// Hosted exact A/B of find-close scroll in desktop dock; trusted Escape and natural next Tab.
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
const base = "f0641f817d9a760615dbfc4d5b42944f1e26e395";
const fix = "9f470b85dce0ca84626cafae67a58a33cf7132cc";
const trees = {
  [base]: "9f8cbbd812ffdb99943c110bed923a56a14f4141",
  [fix]: "fb69bef14f28ca16015c053d81ad69c21205b5e3",
};
const fields = {
  "apps/metre-web/src/components/search/thread-find-controller.ts": "b59ae6a8e8d9618deb4fb4578bb248b77c7c8613",
  "apps/metre-web/src/components/search/thread-find-controller.test.ts": "c97e5d44e4a846d908e7200f5f45362f217c2327",
};
const fixFields = {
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
for (const [file, blob] of Object.entries(fields)) assert.equal(git("rev-parse", base + ":" + file), blob);
assert.equal(git("rev-list", "--parents", "-n", "1", fix), fix + " cf60e746fab3c13b8a022d65dc9c3ebde558b281 " + base);
assert.deepEqual(names(base, fix), Object.keys(fixFields).sort());
for (const [file, blob] of Object.entries(fixFields)) assert.equal(git("rev-parse", fix + ":" + file), blob);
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
  for (const width of [1024, 1440]) {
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
      const setup = await page.evaluate(async (needle) => {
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
        const mount = {
          timelinePresent: Boolean(timeline),
          bridgeAbsent: !shell.model.rpc,
          scenarioRemoved: shell.scenarioSnapshot === null,
          modelConnection: shell.model.connection,
          itemCount: shell.items.length,
        };
        if (!timeline) return { ...mount, rowCount: 0 };
        timeline.pinStorage = null;
        await timeline.updateComplete;
        const rows = [...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
        await Promise.all(rows.map((row) => row.updateComplete));
        const tool = rows[0]?.shadowRoot?.querySelector("metre-tool-card");
        if (tool) await tool.updateComplete;
        const anchor = tool?.shadowRoot?.querySelector("button.header");
        const target = rows.find((row) => row.item.id === "fixture-row-38");
        const targetText = target?.shadowRoot?.querySelector(".message-body")?.textContent;
        const scroll = timeline.shadowRoot?.querySelector(".scroll");
        const layout = shell.shadowRoot.querySelector("metre-live-layout");
        const dockShell = layout?.shadowRoot?.querySelector(".shell");
        const sidebar = layout?.shadowRoot?.querySelector(".stack-sidebar");
        const viewport = {
          ...mount, rowCount: rows.length,
          dockViewport: shell.hasAttribute("data-live-dock-viewport"),
          splitMode: dockShell?.getAttribute("data-split-mode") ?? null,
          sidebarVisible: Boolean(sidebar && !sidebar.hidden && sidebar.getBoundingClientRect().width > 0),
          shellHeight: shell.getBoundingClientRect().height,
          viewHeight: innerHeight,
          scrollWidth: scroll?.clientWidth ?? null,
          scrollClientHeight: scroll?.clientHeight ?? null,
          scrollHeight: scroll?.scrollHeight ?? null,
          overflowY: scroll ? getComputedStyle(scroll).overflowY : null,
          documentClientHeight: document.scrollingElement.clientHeight,
          documentScrollHeight: document.scrollingElement.scrollHeight,
          anchorPresent: Boolean(anchor?.isConnected),
          anchorTitle: tool?.shadowRoot?.querySelector(".title")?.textContent?.trim() ?? null,
          targetIndex: target ? rows.indexOf(target) : -1,
          targetKind: target?.item.kind ?? null,
          targetText: targetText?.trim() ?? null,
          containsOnlyExpectedNeedle: Boolean(targetText?.includes(needle)) &&
            rows.filter((row) => row.shadowRoot?.querySelector(".message-body")?.textContent?.includes(needle)).length === 1,
        };
        if (!anchor || !target || !scroll) return viewport;
        const fixture = window.__findCloseReceipt = { shell, timeline, tool, anchor, target, scroll, events: [] };
        fixture.active = () => {
          let current = document.activeElement;
          while (current?.shadowRoot?.activeElement) current = current.shadowRoot.activeElement;
          return current;
        };
        document.addEventListener("keydown", (event) => {
          if (event.key === "Escape" || event.key === "Tab" || (event.ctrlKey && event.key.toLowerCase() === "f")) {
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
        return viewport;
      }, query);
      console.log("METRE_FIND_CLOSE_SCROLL_SETUP=" + JSON.stringify({ app, phase, width, ...setup }));
      assert.equal(setup.timelinePresent, true, "real timeline not mounted");
      assert.equal(setup.bridgeAbsent, true, "fixture must not set a gateway port");
      assert.equal(setup.scenarioRemoved, true, "isolated boot shell was not replaced");
      assert.equal(setup.modelConnection, "disconnected", "live connection not allowed");
      assert.equal(setup.itemCount, 61, "app items missing");
      assert.equal(setup.rowCount, 61, "timeline DOM row count does not match projection");
      assert.equal(setup.dockViewport, true, "real app has no dock-owned viewport");
      assert.equal(setup.splitMode, "dock", "loaded layout is not in desktop dock mode");
      assert.ok(Math.abs(setup.shellHeight - setup.viewHeight) <= 1, "native viewport height not selected");
      assert.ok(setup.scrollWidth > 100 && setup.scrollClientHeight > 100, "timeline viewport not usable");
      assert.equal(setup.overflowY, "auto", "app timeline not the natural scrolling element");
      assert.ok(setup.scrollHeight - setup.scrollClientHeight > 1200, "not enough natural internal overflow");
      assert.ok(setup.documentScrollHeight - setup.documentClientHeight <= 1, "document is a competing scroller");
      assert.equal(setup.anchorPresent, true, "earlier tool heading is not attached");
      assert.equal(setup.anchorTitle, "read", "incorrect earlier tool opener");
      assert.equal(setup.targetIndex, 38, "target row ordinal wrong after tool prefix");
      assert.equal(setup.targetKind, "assistant_message", "target is not a readable assistant turn");
      assert.equal(setup.targetText, "阅读目标 " + query, "expected unique marker missing from the real message DOM");
      assert.equal(setup.containsOnlyExpectedNeedle, true, "marker appears in more than one rendered message");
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
      // Established stock A 49224702081, both natural desktop dock sizes.
      assert.equal(before.scrollTop, 2082);
      assert.equal(before.documentScroll, 0);
      await capture("revealed-before-escape");
      await closeFind();
      const after = await state();
      await capture("after-escape");
      await page.keyboard.press("Tab");
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const nextKeyboardFocus = await page.evaluate(() => {
        const f = window.__findCloseReceipt;
        const el = f.active();
        const st = f.state();
        const actualButton = f.timeline.shadowRoot.querySelector("button.back-to-bottom");
        const r = el?.getBoundingClientRect();
        const style = el ? getComputedStyle(el) : null;
        const visible = Boolean(r && r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 &&
          r.bottom <= innerHeight && r.right <= innerWidth && style.visibility === "visible" && style.display !== "none");
        return {
          tag: el?.tagName ?? null, label: el?.getAttribute("aria-label") ?? null,
          text: el?.tagName === "BUTTON" ? el.textContent.trim() : null,
          nativeTimelineButton: el === actualButton && el?.tagName === "BUTTON",
          visible, nativeButtonDisabled: actualButton?.disabled ?? null,
          sameAsOpener: el === f.anchor, sameTimeline: st.sameTimeline, scrollTop: st.scrollTop,
          documentScroll: st.documentScroll, targetVisible: st.targetVisible, openerVisible: st.openerVisible,
        };
      });
      await capture("after-natural-tab");
      const events = await page.evaluate(() => window.__findCloseReceipt.events);
      const record = { width, phase, setup, start, controlBefore, controlAfter, before, after,
        nextKeyboardFocus, events, screenshots, routes, denied, sockets, errors, downloads };
      records.push(record);
      console.log("METRE_FIND_CLOSE_SCROLL_CASE=" + JSON.stringify({ app, ...record }));
      assert.deepEqual(events.filter((e) => e.key && e.key !== "Tab"), [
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
      assert.deepEqual(events.filter((e) => e.key === "Tab"), [
        { key: "Tab", ctrl: false, trusted: true, target: "earlier-tool" },
      ]);
      assert.ok(nextKeyboardFocus.nativeTimelineButton && nextKeyboardFocus.visible &&
        nextKeyboardFocus.sameTimeline && !nextKeyboardFocus.sameAsOpener &&
        nextKeyboardFocus.nativeButtonDisabled === false && nextKeyboardFocus.text.startsWith("回到底部"),
        "natural Tab did not advance to a visible native timeline button");
      assert.equal(nextKeyboardFocus.documentScroll, after.documentScroll, "natural Tab moved document scroll");
      assert.equal(nextKeyboardFocus.scrollTop, after.scrollTop, "natural Tab moved the reading viewport");
      assert.equal(nextKeyboardFocus.targetVisible, after.targetVisible, "natural Tab displaced the reading target");
      if (phase === "baseline") {
        assert.equal(after.scrollTop, 0);
        assert.ok(before.scrollTop - after.scrollTop > 500 && after.openerVisible && !after.targetVisible,
          "stock did not jump to the earlier focused opener inside the same scroll container");
      } else {
        assert.equal(after.scrollTop, before.scrollTop, "candidate shifted the captured search position");
        assert.ok(!after.openerVisible && after.targetVisible && nextKeyboardFocus.targetVisible,
          "candidate did not preserve visible passage with logical focus restored");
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
