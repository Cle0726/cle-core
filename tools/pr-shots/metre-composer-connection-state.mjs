#!/usr/bin/env node
// Hosted A/B: read-only native composer connection dot and Chromium accessibility tree; no gateway or actions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-composer-connection-state.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "f650e30065993a103cb9f99e489bf1eedd9ffd66";
const candidate = "23a6251c1f8a0b8d73753261b9cf3958d99e0575";
const product = {
  "apps/metre-web/src/components/composer/metre-composer-bar.test.ts": "4c8cc1d86c6db7a8a25300b1cfe5437f4180743a",
  "apps/metre-web/src/components/composer/metre-composer-bar.ts": "b2caee2769d88dab6cb508bd96209e860b65b212",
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
const origin = "http://127.0.0.1:48237";
const scenario = "/metre/?scenario=mw-split-board&theme=day";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const marks = [];
const prevented = [];
const isFixed = phase === "candidate";
const browser = await chromium.launch({ headless: true });
function findNodes(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    findNodes(child, predicate, found);
  }
  return found;
}
function attributes(node) {
  const result = {};
  const a = node.attributes ?? [];
  for (let i = 0; i < a.length; i += 2) result[a[i]] = a[i + 1];
  return result;
}
async function readAxDot(session) {
  const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
  const bars = findNodes(root, (n) => n.localName === "metre-composer-bar");
  assert.equal(bars.length, 1);
  const dots = findNodes(bars[0], (n) => {
    const a = attributes(n);
    return (a.class ?? "").split(/\s+/).includes("status-dot") && Object.hasOwn(a, "data-state");
  });
  assert.equal(dots.length, 1);
  const id = dots[0].backendNodeId;
  const { nodes } = await session.send("Accessibility.getPartialAXTree", { backendNodeId: id });
  const hit = nodes.find((n) => n.backendDOMNodeId === id);
  assert.ok(hit, "read the exact dot's Chromium AX node");
  return { id, role: hit.role?.value ?? "", name: hit.name?.value ?? "", ignored: hit.ignored };
}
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
    const bar = page.locator("metre-app").locator("metre-composer-bar");
    const dot = bar.locator(".status-dot");
    const more = bar.getByRole("button", { name: "更多", exact: true });
    await dot.waitFor({ state: "visible" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const client = await ctx.newCDPSession(page);
    await client.send("Accessibility.enable");
    await bar.evaluate(async (el) => {
      // Only pre-existing in-memory display properties, never a send / connection.
      el.queuedCount = 2;
      await el.updateComplete;
      window.__composerDotProof = { clicks: 0, submits: 0 };
      el.addEventListener("click", () => { window.__composerDotProof.clicks++; }, true);
      el.addEventListener("metre-composer-submit", () => { window.__composerDotProof.submits++; }, true);
    });
    const draft = await bar.locator("textarea.input").inputValue();
    const ringName = await bar.locator(".usage-ring").getAttribute("aria-label");
    assert.ok(ringName?.startsWith("用量 "));
    for (const [stage, state] of [["online", "online"], ["offline", "offline"], ["restored", "online"]]) {
      await bar.locator("textarea.input").focus();
      await bar.evaluate(async (el, next) => { el.connectionState = next; await el.updateComplete; }, state);
      const label = state === "online" ? "连接状态：在线" : "连接状态：离线";
      const other = state === "online" ? "连接状态：离线" : "连接状态：在线";
      const dom = await bar.evaluate((el) => {
        const d = el.shadowRoot.querySelector(".status-dot");
        const input = el.shadowRoot.querySelector("textarea.input");
        return {
          state: d.dataset.state, role: d.getAttribute("role"), label: d.getAttribute("aria-label"),
          title: d.getAttribute("title"), tabIndex: d.tabIndex, color: getComputedStyle(d).backgroundColor,
          focused: el.shadowRoot.activeElement === input, draft: input.value,
          queue: el.shadowRoot.querySelector(".queued-badge")?.textContent.trim(),
          ring: el.shadowRoot.querySelector(".usage-ring")?.getAttribute("aria-label"),
          ...window.__composerDotProof,
        };
      });
      assert.equal(dom.state, state);
      assert.equal(dom.role, isFixed ? "img" : "status");
      assert.equal(dom.label, isFixed ? label : null);
      assert.equal(dom.title, isFixed ? label : null);
      assert.equal(dom.tabIndex, -1);
      assert.equal(dom.focused, true);
      assert.equal(dom.draft, draft);
      assert.equal(dom.queue, "排队 2 条");
      assert.equal(dom.ring, ringName);
      const ax = await readAxDot(client);
      assert.equal(ax.name, isFixed ? label : "");
      if (isFixed) {
        assert.ok(ax.role === "image" || ax.role === "img", "browser exposes an image role");
        assert.equal(ax.ignored, false);
      }
      assert.equal(await bar.getByRole("img", { name: label, exact: true }).count(), isFixed ? 1 : 0);
      assert.equal(await bar.getByRole("img", { name: other, exact: true }).count(), 0);

      // Bracket the dot using genuine Tab traversal without activating either neighbor.
      await more.focus();
      await page.keyboard.press("Shift+Tab");
      const previous = await page.evaluate(() => {
        let f = document.activeElement;
        while (f?.shadowRoot?.activeElement) f = f.shadowRoot.activeElement;
        return f ? { tag: f.localName, cls: f.className, name: f.getAttribute("aria-label") ?? f.textContent.trim() } : null;
      });
      assert.equal(previous?.tag, "button");
      assert.ok(previous.name && previous.name !== "更多");
      await page.keyboard.press("Tab");
      assert.equal(await more.evaluate((el) => el.getRootNode().activeElement === el), true);
      assert.deepEqual([dom.clicks, dom.submits], [0, 0]);
      const pos = await dot.boundingBox();
      assert.ok(pos && pos.width > 0 && pos.height > 0);
      marks.push({ stage, dom, ax, previous, next: "更多", pos });
      await page.screenshot({ path: path.join(out, phase + "-composer-connection-" + stage + "-1440.png") });
    }
    assert.notEqual(marks[0].dom.color, marks[1].dom.color);
    assert.equal(marks[0].dom.color, marks[2].dom.color);
    assert.ok(marks.every((m) => m.ax.id === marks[0].ax.id));
    assert.deepEqual(await page.evaluate(() => window.__composerDotProof), { clicks: 0, submits: 0 });
    assert.deepEqual(faults, []);
    assert.deepEqual(prevented, []);
    console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase, chromium: browser.version(),
      fixture: "native full-shell scenario; read-only in-memory connection projection", marks, prevented }));
  } finally {
    await ctx.close();
  }
} finally {
  await browser.close();
}
