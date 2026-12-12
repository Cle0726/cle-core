#!/usr/bin/env node
// Hosted A/B: model-catalog refresh preserves the focused model, not its list index; no gateway or actions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-model-catalog-focus.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "85a7b5d22b701228fa5f3521496287339fc4eebc";
const candidate = "dcc9c219d624ef07870c23754912d9eaac4d6cd6";
const product = {
  "apps/metre-web/src/components/engine-menu/metre-engine-menu.test.ts": "50e08b6c421849c79754ce5720ef008519af3751",
  "apps/metre-web/src/components/engine-menu/metre-engine-menu.ts": "6abdf66de8a293b7a887afde9fed04920cc86f24",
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
const origin = "http://127.0.0.1:48252";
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
    await page.evaluate(async () => {
      history.replaceState(null, "", "/metre/");
      const previous = document.querySelector("metre-app");
      const host = document.createElement("metre-app");
      const proof = window.__catalogFocus = { keys: [], clicks: [], selected: [], commits: 0 };
      const entries = ["a", "b", "c"].map(id => ({ id, label: "示例 " + id.toUpperCase() }));
      window.addEventListener("keydown", (e) => proof.keys.push({ key: e.key, trusted: e.isTrusted }), true);
      host.addEventListener("click", (e) => {
        const target = e.composedPath()[0];
        proof.clicks.push({ trigger: target?.closest?.("[data-testid]")?.dataset.testid ?? null,
          detail: e.detail, trusted: e.isTrusted });
      }, true);
      for (const name of ["engine-select", "engine-model-select"]) host.addEventListener(name, () => proof.selected.push(name), true);
      host.model = { sessions: [], selectedKey: null, connection: "disconnected",
        engineMenuState: {
          engines: [{ id: "sample", label: "合成引擎", kind: "external-adapter", available: true, models: entries }],
          selectedEngineId: "sample", selectedModelId: "c",
        }, onEngineMenuChange: () => { proof.commits++; },
      };
      previous.replaceWith(host);
      await host.updateComplete;
      if (host.model.rpc != null || host.scenarioSnapshot != null || !host.shadowRoot.querySelector(".live-shell")) {
        throw new Error("expected real shell with no RPC or scenario overrides");
      }
    });
    const host = page.locator("metre-app");
    const menu = host.locator('metre-engine-menu[slot="leading"]');
    const engine = menu.locator('[data-testid="engine-chip"]');
    const model = menu.locator('[data-testid="model-chip"]');
    const modelRows = menu.locator(".model-row");
    const expectedKeys = [];
    async function press(key) { expectedKeys.push(key); await page.keyboard.press(key); }
    async function snap(stage) {
      const info = await menu.evaluate(el => {
        const r = el.shadowRoot, a = r.activeElement, p = window.__catalogFocus;
        return { activeText: a?.textContent.trim() ?? null, activeTrigger: a?.dataset.testid ?? null,
          activeModel: a?.classList.contains("model-row") ? a.textContent.trim() : null,
          activeIsOriginalB: Boolean(p.originalB && a === p.originalB),
          originalBConnected: Boolean(p.originalB?.isConnected),
          originalChipConnected: Boolean(p.originalChip?.isConnected),
          activeIsOriginalChip: Boolean(p.originalChip && a === p.originalChip),
          anyActiveModel: Boolean(a?.classList.contains("model-row")),
          open: Boolean(r.querySelector('[role="menu"]')),
          rows: Array.from(r.querySelectorAll(".model-row")).map(n => ({ label:n.textContent.trim(),checked:n.getAttribute("aria-checked") })),
          selectedId: el.menuState.selectedModelId, chipLabel: r.querySelector(".model-chip")?.getAttribute("aria-label") ?? null,
          rect: a?.getBoundingClientRect().toJSON() ?? null };
      });
      if (info.rect) assert.ok(info.rect.width > 0 && info.rect.height > 0 && info.rect.top >= 0 && info.rect.bottom <= 900);
      const png = phase + "-model-catalog-" + stage + "-1440.png";
      await page.screenshot({ path: path.join(out, png) });
      marks.push({ stage, ...info, png });
      return info;
    }
    async function refresh(ids) {
      await host.evaluate(async (app, ids) => {
        const old = app.model.engineMenuState;
        const models = ids.map(id => ({ id, label: "示例 " + id.toUpperCase() }));
        app.model = { ...app.model, engineMenuState: { ...old, engines: [{ ...old.engines[0], models }] } };
        await app.updateComplete;
        await app.shadowRoot.querySelector("metre-engine-menu").updateComplete;
      }, ids);
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await engine.focus(); // anchor immediately before the model chip, not a selection.
    await press("Tab");
    assert.ok(await model.evaluate(el => el.getRootNode().activeElement === el));
    await model.evaluate(el => { window.__catalogFocus.originalChip = el; });
    await press("Enter"); // the actual chip's native keyboard activation, never an option.
    assert.equal(await menu.getByRole("menu").count(), 1);
    await press("Tab");
    assert.equal(await menu.locator(".row").evaluate(el => el.getRootNode().activeElement === el), true);
    await press("Tab");
    assert.equal(await modelRows.nth(0).evaluate(el => el.getRootNode().activeElement === el), true);
    await press("Tab");
    await modelRows.nth(1).evaluate(el => {
      if (el.getRootNode().activeElement !== el) throw new Error("native Tab did not reach the intended B row");
      window.__catalogFocus.originalB = el;
    });
    const initial = await snap("before");
    assert.equal(initial.activeModel, "示例 B");
    assert.equal(initial.selectedId, "c");
    await refresh(["b", "c"]);
    const after = await snap("remove-preceding");
    assert.equal(after.open, true);
    assert.equal(after.activeIsOriginalB, true);
    assert.equal(after.activeModel, isFixed ? "示例 B" : "示例 C");
    assert.deepEqual(after.rows, [{label:"示例 B",checked:"false"},{label:"示例 C",checked:"true"}]);
    await refresh(["c"]);
    const gone = await snap("remove-focused");
    assert.equal(gone.open, true);
    assert.equal(gone.originalBConnected, false);
    assert.equal(gone.anyActiveModel, false);
    assert.equal(gone.selectedId, "c");
    assert.deepEqual(gone.rows, [{label:"示例 C",checked:"true"}]);
    await press("Escape");
    const closed = await snap("escape-to-opener");
    assert.ok(!closed.open && closed.activeIsOriginalChip && closed.activeTrigger === "model-chip");

    // #834 control: if the model chip itself disappears, Escape finds the engine fallback.
    await press("Enter");
    assert.equal(await menu.getByRole("menu").count(), 1);
    await refresh(["a"]);
    assert.equal(await model.count(), 0);
    await press("Escape");
    const fallback = await snap("escape-without-opener");
    assert.equal(fallback.open, false);
    assert.equal(fallback.originalChipConnected, false);
    assert.equal(fallback.activeTrigger, "engine-chip");
    const actions = await page.evaluate(() => {
      const p = window.__catalogFocus;
      return { keys: p.keys, clicks: p.clicks, selected: p.selected, commits: p.commits };
    });
    assert.deepEqual(actions.keys, expectedKeys.map(key => ({ key, trusted: true })));
    assert.deepEqual(actions.clicks, Array.from({length:2}, () => ({ trigger:"model-chip", detail:0, trusted:true })));
    assert.deepEqual(actions.selected, []);
    assert.equal(actions.commits, 0);
    assert.deepEqual(prevented, []);
    assert.deepEqual(faults, []);
    console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase, chromium: browser.version(), marks, actions,
      fixture: "disconnected production menu, synthetic catalog revisions; no live catalog/selection calls", prevented, faults }));
  } finally {
    await ctx.close();
  }
} finally {
  await browser.close();
}
