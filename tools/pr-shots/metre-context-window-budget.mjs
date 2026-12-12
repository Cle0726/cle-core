#!/usr/bin/env node
// Hosted A/B: native context warnings after a model-window switch; no gateway or actions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-context-window-budget.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "12d64a2a969558c6ebda903ee29822ae011d74a9";
const candidate = "9caa99333ca2b0f81237183c4947adc3723ccc8f";
const product = {
  "apps/metre-web/src/components/telemetry/metre-telemetry-bar.test.ts": "14489eecea52db88d1aa8ff8dbb7182f741a3d64",
  "apps/metre-web/src/components/telemetry/context.ts": "8c92445d8602af0fb7db4bcbb83531404a7c37f0",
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
const origin = "http://127.0.0.1:48243";
const scenario = "/metre/?scenario=mw-split-board&theme=day";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const marks = [];
const prevented = [];
const isFixed = phase === "candidate";
const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1,
    colorScheme: "light", locale: "zh-CN", serviceWorkers: "block", reducedMotion: "reduce" });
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
    await page.goto(origin + scenario);
    await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready === true);
    // The fixture query only registers the built app (no gateway); remount the production
    // shell at its normal URL. The selected session, readings and budgets are entirely synthetic.
    await page.evaluate(async () => {
      history.replaceState(null, "", "/metre/");
      const previous = document.querySelector("metre-app");
      const host = document.createElement("metre-app");
      const key = "synthetic-context-model-switch";
      host.model = { sessions: [{ key, label: "合成会话" }], selectedKey: key, connection: "disconnected" };
      window.__contextActions = { clicks: 0, compact: 0, usage: 0 };
      host.addEventListener("click", () => window.__contextActions.clicks++, true);
      host.addEventListener("metre-telemetry-compact", () => window.__contextActions.compact++, true);
      host.addEventListener("metre-telemetry-open-usage", () => window.__contextActions.usage++, true);
      previous.replaceWith(host);
      await host.updateComplete;
      if (host.model.rpc != null || host.scenarioSnapshot != null || !host.shadowRoot.querySelector(".live-shell")) {
        throw new Error("expected production shell without RPC or scenario takeover");
      }
    });
    const host = page.locator("metre-app");
    const bar = host.locator('.live-stage--thread metre-telemetry-bar');
    const status = bar.getByRole("status");
    const compact = bar.getByRole("button", { name: "整理上下文", exact: true });
    const session = "synthetic-context-model-switch";
    const labels = { high: "建议整理上下文", mid: "上下文接近上限", low: "上下文正常" };
    const budgetA = { window: 100_000, threshold: 90_000, triggerRatio: 0.9 };
    const budgetB = { window: 200_000, threshold: 180_000, triggerRatio: 0.9 };
    const stages = [
      { id: "old-high", used: 90_000, limit: 100_000, budget: budgetA, tier: "high" },
      { id: "stale-low", used: 90_000, limit: 200_000, budget: budgetA, approx: true, tier: isFixed ? "low" : "high" },
      { id: "stale-mid", used: 120_000, limit: 200_000, budget: budgetA, approx: true, tier: isFixed ? "mid" : "high" },
      { id: "current-below", used: 161_999, limit: 200_000, budget: budgetB, tier: "mid" },
      { id: "current-at", used: 162_000, limit: 200_000, budget: budgetB, tier: "high" },
      { id: "no-budget", used: 162_000, limit: 200_000, budget: null, tier: "mid" },
    ];
    for (const step of stages) {
      await host.evaluate(async (app, state) => {
        const context = {
          used: state.used, limit: state.limit, approximate: Boolean(state.approx), compactionBudget: state.budget,
        };
        app.model = { ...app.model, telemetrySummary: { context, latency: null, usage: null } };
        await app.updateComplete;
        const el = app.shadowRoot.querySelector("metre-telemetry-bar");
        if (!el) throw new Error("native telemetry view absent from selected session");
        await el.updateComplete;
        if (!window.__contextBar) window.__contextBar = el;
        if (!window.__contextStatus) window.__contextStatus = el.shadowRoot.querySelector('[role="status"]');
        if (window.__contextBar !== el || window.__contextStatus !== el.shadowRoot.querySelector('[role="status"]')) {
          throw new Error("telemetry row was not preserved across revisions");
        }
        if (app.model.rpc != null || app.model.selectedKey !== "synthetic-context-model-switch") {
          throw new Error("unexpected session or transport");
        }
      }, step);
      const percent = Math.round((step.used / step.limit) * 100);
      const expected = "上下文 " + percent + "%" + (step.approx ? " (约)" : "");
      assert.equal(await status.count(), 1);
      assert.equal(await bar.getByRole("status", { name: labels[step.tier], exact: true }).count(), 1);
      assert.equal((await status.innerText()).trim(), expected);
      const tierClass = (await status.getAttribute("class")).split(/\s+/).filter((n) => n.startsWith("watermark-"));
      assert.deepEqual(tierClass, ["watermark-" + step.tier]);
      assert.equal(await compact.count(), step.tier === "high" ? 1 : 0);
      if (step.tier === "high") assert.ok(await compact.isVisible());
      const hint = await status.getAttribute("title");
      assert.equal(hint, step.tier === "high" ? "即将自动整理上下文（90%），建议现在手动整理" :
        step.tier === "mid" ? "上下文已超过一半，可考虑整理以节省窗口" : labels.low);
      assert.equal(await bar.getByRole("button", { name: "查看用量详情" }).count(), 0);
      const rect = await status.boundingBox();
      assert.ok(rect && rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 &&
        rect.x + rect.width <= 1440 && rect.y + rect.height <= 900, "visible status in original capture");
      const name = phase + "-context-window-" + step.id + "-1440.png";
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.screenshot({ path: path.join(out, name) });
      marks.push({ stage: step.id, used: step.used, limit: step.limit, budget: step.budget, expected, hint,
        role: "status", name: labels[step.tier], tierClass, compact: await compact.count(), rect, png: name });
    }
    const actions = await page.evaluate(() => window.__contextActions);
    assert.deepEqual(actions, { clicks: 0, compact: 0, usage: 0 });
    assert.deepEqual(prevented, []);
    assert.deepEqual(faults, []);
    console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase, chromium: browser.version(),
      fixture: "built live session; local synthetic context revisions, disconnected without RPC", session, marks,
      actions, prevented, faults }));
  } finally {
    await ctx.close();
  }
} finally {
  await browser.close();
}
