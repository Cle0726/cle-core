#!/usr/bin/env node
// Hosted A/B: native row focus follows visible Today/Earlier groups; no gateway or actions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-sidebar-day-order.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "08e074e27b086d7a2ad83d1b62c50f5565aff1b3";
const candidate = "091ffba77d3dbab861cb28bd4c3e430fdac31ac1";
const product = {
  "apps/metre-web/src/components/sidebar/metre-sidebar-panel.test.ts": "bca303bc41b761be13e35b994490503d0450c6a4",
  "apps/metre-web/src/components/sidebar/metre-sidebar-panel.ts": "23ea715b3f927ee7cc3e5c3a029f525487d08d08",
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(dispatch.inputs?.script, script);
const appPin = dispatch.inputs?.sha;
const helper = process.env.GITHUB_SHA;
assert.ok(appPin === baseline || appPin === candidate, "use reviewed exact app pins only");
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = appPin === baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin);
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + baseline);
assert.equal(git("diff", "--name-only", "--no-renames", baseline, helper), script);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + baseline);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", baseline, appPin).split("\n").toSorted(),
    Object.keys(product).toSorted(),
  );
  for (const [name, blob] of Object.entries(product)) {
    assert.equal(git("ls-tree", appPin, "--", name), "100644 blob " + blob + "\t" + name);
  }
}
console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase }));
const outIndex = process.argv.indexOf("--out");
assert.ok(outIndex === -1 || process.argv[outIndex + 1], "missing output directory");
const out = path.resolve(outIndex === -1 ? "pr-shots" : process.argv[outIndex + 1]);
fs.mkdirSync(out, { recursive: true });

const dist = path.join(root, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: path.join(root, "apps", "metre-web"),
    stdio: "inherit",
  },
);
assert.ok(fs.existsSync(path.join(dist, "index.html")));
const origin = "http://127.0.0.1:48247";
const scenario = "/metre/?scenario=mw-split-board&theme=day";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const marks = [];
const prevented = [];
const isFixed = phase === "candidate";
const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
    colorScheme: "light", timezoneId: "UTC", locale: "zh-CN", serviceWorkers: "block", reducedMotion: "reduce" });
  try {
    const faults = [];
    // Fulfill exact built assets in-process; no HTTP server and no outbound transports.
    await ctx.route("**/*", async (route) => {
      const r = route.request();
      const u = new URL(r.url());
      if (u.origin === origin && r.method() === "GET" && u.pathname.startsWith("/metre/")) {
        const rel = decodeURIComponent(u.pathname.slice("/metre/".length)) || "index.html";
        const f = path.resolve(dist, rel);
        if (f.startsWith(dist + path.sep) && Object.hasOwn(mime, path.extname(f)) &&
            fs.existsSync(f) && fs.statSync(f).isFile()) {
          await route.fulfill({ path: f, contentType: mime[path.extname(f)] });
          return;
        }
      }
      if (u.origin === origin && r.method() === "GET" && u.pathname === "/favicon.ico") {
        await route.fulfill({ status: 204 });
        return;
      }
      prevented.push([r.method(), u.origin, u.pathname]);
      await route.abort("blockedbyclient");
    });
    await ctx.routeWebSocket("**", async (ws) => {
      prevented.push(["WS", new URL(ws.url()).origin]);
      await ws.close({ code: 1008, reason: "fixture accepts no gateway connections" });
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => faults.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-11T12:00:00.000Z"));
    await page.goto(origin + scenario);
    await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready === true);
    await page.evaluate(async () => {
      history.replaceState(null, "", "/metre/");
      const old = document.querySelector("metre-app");
      const app = document.createElement("metre-app");
      const proof = window.__dayGroups = { keys: [], calls: [], clicks: 0 };
      window.addEventListener("keydown", (e) => proof.keys.push({ key: e.key, trusted: e.isTrusted }), true);
      app.addEventListener("click", () => proof.clicks++, true);
      for (const event of ["metre-sidebar-select", "metre-session-jump", "metre-sidebar-toggle-archive",
        "metre-sidebar-toggle-pin", "metre-sidebar-rename", "metre-sidebar-delete", "metre-sidebar-filter-change"]) {
        app.addEventListener(event, () => proof.calls.push(event), true);
      }
      const metaByKey = new Map([["sample:pin", { pinned: true }], ["sample:archive", { archived: true }]]);
      const port = { filter: "all", metaByKey, pendingKeys: new Set(), lastErrorByKey: new Map() };
      for (const action of ["setFilter", "togglePin", "toggleArchive", "renameSession", "deleteSession"]) {
        port[action] = () => proof.calls.push(action);
      }
      const now = Date.now();
      const earlier = now - 3 * 86400_000;
      if (now !== Date.UTC(2026, 11, 11, 12) || new Date(now).getHours() !== 12) throw new Error("unexpected fixture clock");
      app.model = {
        sessions: [
          { key: "sample:child", label: "今天的子会话", parentSessionKey: "sample:parent", updatedAt: now },
          { key: "sample:parent", label: "较早的父会话", updatedAt: earlier },
          { key: "sample:pin", label: "置顶会话", updatedAt: now },
          { key: "sample:archive", label: "归档会话", updatedAt: now },
        ], selectedKey: null, connection: "disconnected", sidebarActions: port,
      };
      old.replaceWith(app);
      await app.updateComplete;
      if (app.model.rpc != null || app.scenarioSnapshot != null || !app.shadowRoot.querySelector(".live-shell")) {
        throw new Error("expected real production live-shell with no RPC attachment");
      }
    });
    const host = page.locator("metre-app");
    const side = host.locator("metre-live-layout.live-shell > metre-sidebar-panel[slot=sidebar]");
    const opts = side.getByRole("option");
    const archive = side.getByRole("button", { name: "已归档 (1)", exact: true });
    const pin = "sample:pin", today = "sample:child", earlier = "sample:parent";
    const expectedKeys = [];
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const fixture of ["mixed", "flat"]) {
      if (fixture === "flat") {
        // Same visible rows/labels. Only the synthetic child becomes a peer, so the
        // source order already agrees with the visual order on both product SHAs.
        await host.evaluate(async (app) => {
          app.model = { ...app.model, sessions: app.model.sessions.map((r) => {
            if (r.key !== "sample:child") return r;
            const { parentSessionKey: _ignored, ...flat } = r;
            return flat;
          }) };
          await app.updateComplete;
          await app.shadowRoot.querySelector("metre-sidebar-panel").updateComplete;
        });
      }
      assert.deepEqual(await opts.evaluateAll((xs) => xs.map((e) => e.dataset.key)), [pin, today, earlier]);
      assert.deepEqual(await side.locator(".day-label").allTextContents(), ["今天", "较早"]);
      assert.equal(await archive.getAttribute("aria-expanded"), "false");
      // Only place focus on the preceding visible nav control; Tab itself must land on
      // the roving option and the following arrows are trusted browser input.
      await side.getByRole("button", { name: "用量", exact: true }).focus();
      const firstDown = fixture === "flat" || isFixed ? today : earlier;
      const secondDown = firstDown === today ? earlier : today;
      const sequence = [
        ["tab", "Tab", pin], ["down-1", "ArrowDown", firstDown], ["down-2", "ArrowDown", secondDown],
        ["wrap", "ArrowDown", pin], ["end", "End", secondDown], ["up", "ArrowUp", firstDown], ["home", "Home", pin],
      ];
      for (const [stage, key, want] of sequence) {
        expectedKeys.push(key);
        await page.keyboard.press(key);
        // Native focus handling follows a Lit update. Wait for the inner shadow root's
        // actual active option, never setting its focus or synthesizing a key event.
        await page.waitForFunction(({ want }) => {
          const s = document.querySelector("metre-app").shadowRoot.querySelector("metre-sidebar-panel").shadowRoot;
          return s.activeElement?.dataset.key === want && s.activeElement?.getAttribute("role") === "option" &&
            s.activeElement.tabIndex === 0;
        }, { want }, { timeout: 5_000 });
        const snap = await side.evaluate((s) => {
          const root = s.shadowRoot;
          const arr = Array.from(root.querySelectorAll('[role="option"]'));
          const a = root.activeElement;
          const box = a.getBoundingClientRect();
          return {
            active: a.dataset.key, order: arr.map((e) => e.dataset.key),
            roving: arr.filter((e) => e.tabIndex === 0).map((e) => e.dataset.key),
            selected: arr.filter((e) => e.getAttribute("aria-selected") === "true").map((e) => e.dataset.key),
            archived: root.querySelector(".group-header").getAttribute("aria-expanded"),
            group: a.closest("ul").dataset.group, ring: a.matches(":focus-visible"),
            rect: { x: box.x, y: box.y, w: box.width, h: box.height },
          };
        });
        assert.deepEqual(snap.order, [pin, today, earlier]);
        assert.deepEqual(snap.roving, [want]);
        assert.deepEqual(snap.selected, []);
        assert.equal(snap.active, want);
        assert.equal(snap.ring, true);
        assert.equal(snap.archived, "false");
        assert.equal(snap.group, want === pin ? "pinned" : want === today ? "active-today" : "active-earlier");
        assert.ok(snap.rect.x >= 0 && snap.rect.y >= 0 && snap.rect.w > 0 && snap.rect.h > 0 &&
          snap.rect.x + snap.rect.w <= 1440 && snap.rect.y + snap.rect.h <= 900);
        let png = null;
        if (["tab", "down-1", "down-2", "wrap"].includes(stage)) {
          png = phase + "-sidebar-day-" + fixture + "-" + stage + "-1440.png";
          await page.screenshot({ path: path.join(out, png) });
        }
        marks.push({ fixture, stage, key, ...snap, png });
      }
    }
    const result = await page.evaluate(() => ({
      events: window.__dayGroups, selected: document.querySelector("metre-app").model.selectedKey,
    }));
    assert.equal(result.selected, null);
    assert.deepEqual(result.events.calls, []);
    assert.equal(result.events.clicks, 0);
    assert.deepEqual(result.events.keys, expectedKeys.map((key) => ({ key, trusted: true })));
    assert.deepEqual(prevented, []);
    assert.deepEqual(faults, []);
    console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase, chromium: browser.version(), marks,
      fixture: "synthetic sessions in disconnected production shell; 2026-12-11 12:00 UTC", result, prevented, faults }));
  } finally {
    await ctx.close();
  }
} finally {
  await browser.close();
}
