/* Hosted proof only. No gateway, repository diff, live sockets or local HTTP server. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const candidate = "20e033ff610bbe814b372a6f92e57a09561c494b";
const leaf = "apps/metre-web/src/components/diff/metre-diff-tree.ts";
const helper = "tools/pr-shots/k83-diff-tree-visible-arrows.mjs";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok([stock, candidate].includes(head), "wrong product head");
const green = head === candidate;
assert.equal(git("rev-parse", head + ":" + leaf), green
  ? "8df062248da47a24bfc605ead300581aaeb22f3e" : "a3f2ac4c09acc0b77c130377952c1397c4f8ecd5");
const workflowHead = process.env.GITHUB_SHA;
assert.match(workflowHead, /^[a-f0-9]{40}$/);
assert.equal(git("rev-parse", workflowHead + ":.github/workflows/pr-shots.yml"),
  "b253e7f045362eb642041dd27b5e2374ef8cfe12");
const helperBlob = git("rev-parse", workflowHead + ":" + helper);
assert.equal(git("hash-object", "--no-filters", helper), helperBlob);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
const out = path.join(root, "shots");
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-tree-arrows-"));
const buildEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: os.tmpdir(), CI: "true" };
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit", env: buildEnv });

// Only a fixed entry URL and the ordinary, locally generated Vite assets may be read.
const origin = "https://tree-arrows-fixture.invalid";
const mime = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff",
  ".svg": "image/svg+xml", ".png": "image/png" };
const assets = new Map();
for (const entry of readdirSync(path.join(dist, "assets"), { withFileTypes: true })) {
  if (entry.isFile() && /^[A-Za-z0-9_.-]+$/.test(entry.name) && mime[path.extname(entry.name)]) {
    assets.set("/metre/assets/" + entry.name, path.join(dist, "assets", entry.name));
  }
}
const blocked = [], errors = [], shots = [], evidence = [];
const first = "letters/first.txt", next = "letters/next.txt", tail = "tail.txt", dir = "directory:letters";
const synthetic = [first, next, tail].map((key) => [
  "diff --git a/" + key + " b/" + key, "--- a/" + key, "+++ b/" + key,
  "@@ -1 +1 @@", "-" + key + ": before", "+" + key + ": after", "",
].join("\n")).join("");
const browser = await chromium.launch({ headless: true, env: buildEnv });
try {
  // These are the two actual mw-diff-panel scenario sizes; 390 and 820 are not registered for it.
  for (const [width, height] of [[1024, 700], [1440, 900]]) {
    const size = width + "x" + height;
    const entryUrl = origin + "/metre/?scenario=mw-diff-panel&theme=day&viewport=" + size;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
      reducedMotion: "reduce", colorScheme: "light", serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() === "GET" && req.isNavigationRequest() && req.url() === entryUrl) {
        return route.fulfill({ contentType: "text/html", body: readFileSync(path.join(dist, "index.html")) });
      }
      const asset = assets.get(url.pathname);
      if (req.method() === "GET" && url.origin === origin && !url.search && asset && !req.isNavigationRequest()) {
        return route.fulfill({ contentType: mime[path.extname(asset)], body: readFileSync(asset) });
      }
      if (req.method() === "GET" && req.url() === origin + "/favicon.ico" && !req.isNavigationRequest()) {
        return route.fulfill({ status: 204, body: "" });
      }
      blocked.push({ method: req.method(), type: req.resourceType(), path: url.pathname });
      return route.abort();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      blocked.push({ type: "websocket" });
      return socket.close({ code: 1000, reason: "static fixture" });
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => errors.push(String(err)));
    await page.goto(entryUrl, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
    const panel = page.locator('metre-diff-panel[data-testid="diff-panel"]');
    assert.equal(await panel.count(), 1);
    await panel.waitFor({ state: "visible" });
    await panel.evaluate(async (el, text) => {
      const tree = el.shadowRoot.querySelector("metre-diff-tree"), view = el.shadowRoot.querySelector("metre-diff-view");
      if (!tree || !view || !el.diffText) throw Error("missing built-in panel");
      el.diffText = text;
      await el.updateComplete;
      await Promise.all([tree.updateComplete, view.updateComplete]);
      const root = tree.shadowRoot;
      const id = (button) => button?.title || (button ? "directory:" + button.querySelector(".name").textContent.trim() : null);
      const proof = { tree, view, el, id, keys: [], clicks: [] };
      window.__treeArrows = proof;
      const rowOf = (e) => e.composedPath().find((n) => n instanceof HTMLButtonElement && n.matches("button[role=treeitem]"));
      root.addEventListener("keydown", (e) => {
        const row = rowOf(e);
        if (row) proof.keys.push({ row: id(row), key: e.key, trusted: e.isTrusted, event: e });
      }, true);
      root.addEventListener("click", (e) => {
        const row = rowOf(e);
        if (row) proof.clicks.push({ row: id(row), detail: e.detail, trusted: e.isTrusted });
      }, true);
    }, synthetic);

    const read = () => panel.evaluate(async (el) => {
      const p = window.__treeArrows;
      await el.updateComplete;
      await Promise.all([p.tree.updateComplete, p.view.updateComplete]);
      if (p.el !== el || p.tree !== el.shadowRoot.querySelector("metre-diff-tree") ||
          p.view !== el.shadowRoot.querySelector("metre-diff-view")) throw Error("replaced panel, tree or preview");
      const root = p.tree.shadowRoot, view = p.view.shadowRoot;
      const rows = Array.from(root.querySelectorAll('button[role="treeitem"]'));
      const active = root.activeElement, folder = rows.find((row) => row.hasAttribute("aria-expanded"));
      const box = active?.getBoundingClientRect();
      const x = box ? box.left + box.width / 2 : -1, y = box ? box.top + box.height / 2 : -1;
      const rect = box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
      return { active: p.id(active), rect, focusedRowVisible: Boolean(box && x >= 0 && x < innerWidth &&
          y >= 0 && y < innerHeight && active.contains(root.elementFromPoint(x, y))),
        focusVisible: active?.matches(":focus-visible") ?? false,
        visibleRows: rows.map(p.id), expanded: folder.getAttribute("aria-expanded"),
        containsCurrent: folder.getAttribute("data-contains-current"), selectedKey: p.tree.selectedKey,
        ariaCurrent: rows.filter((row) => row.getAttribute("aria-current") === "true").map(p.id),
        header: view.querySelector(".path-header").textContent.trim(),
        hunk: Array.from(view.querySelectorAll("tr.del .content,tr.add .content"), (n) => n.textContent),
        clicks: [...p.clicks], keys: p.keys.map(({ event, ...ev }) => ({ ...ev, prevented: event.defaultPrevented })) };
    });
    const observe = async (label, active, folded) => {
      const s = await read();
      assert.equal(s.active, active, label + " actual focus");
      assert.deepEqual(s.visibleRows, folded ? [dir, tail] : [dir, first, next, tail]);
      assert.equal(s.expanded, String(!folded)); assert.equal(s.containsCurrent, String(folded));
      assert.equal(s.selectedKey, first); assert.equal(s.header, first);
      assert.deepEqual(s.hunk, [first + ": before", first + ": after"]);
      assert.deepEqual(s.ariaCurrent, folded ? [] : [first]);
      assert.deepEqual(s.clicks, folded ? [{ row: dir, detail: 0, trusted: true }] : []);
      evidence.push({ size, label, ...s });
      return s;
    };
    const capture = async (name) => {
      assert.ok(state.focusedRowVisible && state.focusVisible, name + " cannot see keyboard focus");
      const filename = size + "-" + name + ".png";
      const bytes = await page.screenshot({ path: path.join(out, filename), animations: "disabled" });
      assert.equal(bytes.readUInt32BE(16), width); assert.equal(bytes.readUInt32BE(20), height);
      const digest = sha256(bytes);
      assert.equal(sha256(readFileSync(path.join(out, filename))), digest);
      shots.push({ filename, size: bytes.length, sha256: digest });
    };
    // Real Tab from the adjacent close button enters the first rendered tree item.
    await panel.locator("button.close-btn").focus();
    await page.keyboard.press("Tab");
    let state = await observe("tab-to-directory", dir, false);
    assert.equal(state.keys.length, 0);
    const step = async (key, desired, folded, label) => {
      const previous = state;
      await page.keyboard.press(key);
      state = await observe(label, green ? desired : dir, folded);
      assert.equal(state.keys.length, previous.keys.length + 1);
      assert.deepEqual(state.keys.at(-1), { row: previous.active, key, trusted: true, prevented: green });
    };
    await step("ArrowDown", first, false, "open:first");
    await step("ArrowDown", next, false, "open:next");
    await capture("open-down");
    await step("ArrowDown", tail, false, "open:last");
    await step("ArrowDown", tail, false, "open:last-boundary");
    await step("ArrowUp", next, false, "open:reverse-next");
    await step("ArrowUp", first, false, "open:reverse-first");
    await step("ArrowUp", dir, false, "open:directory");
    await step("ArrowUp", dir, false, "open:first-boundary");

    const beforeFold = state.keys.length;
    await page.keyboard.press("Enter"); // native directory disclosure only; no file activation
    state = await observe("trusted-fold", dir, true);
    assert.equal(state.keys.length, beforeFold + 1);
    assert.deepEqual(state.keys.at(-1), { row: dir, key: "Enter", trusted: true, prevented: false });
    await capture("fold-start");
    await step("ArrowDown", tail, true, "closed:skip-children");
    await capture("fold-down");
    await step("ArrowUp", dir, true, "closed:return-to-directory");
    await capture("fold-up");
    await context.close();
  }
  assert.deepEqual(blocked, []); assert.deepEqual(errors, []);
  assert.equal(shots.length, 8);
  console.log(JSON.stringify({ head, workflowHead, helperBlob, browser: browser.version(),
    scope: "Built Lit diff panel on two registered scenario sizes; synthetic inert diff; no live diff reads or file activations.",
    blocked, errors, evidence, shots }));
} finally { await browser.close(); }
