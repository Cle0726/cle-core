#!/usr/bin/env node
// Exact source-level hosted browser evidence; no live bootstrap or gateway.
// Use the unchanged PR-shots workflow, mode=bare, ubuntu-latest.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { extname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

const BASE = "f0641f817d9a760615dbfc4d5b42944f1e26e395";
const FIXED = "8426cf04710069f06b43b9b978d3e46a46f22c16";
const WORKFLOW = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const PRODUCT = [
  "apps/metre-web/src/components/metre-app.ts",
  "apps/metre-web/src/components/sidebar/metre-sidebar-panel.ts",
  "apps/metre-web/src/components/sidebar/metre-sidebar-preview.test.ts",
  "apps/metre-web/src/components/sidebar/sidebar-row-preview.ts",
];
const REPO = "Cle0726/cle-core";
const BRANCH = "lian/verify-metre-sidebar-preview-dock-pair-f0641f81";
const SCRIPT = "tools/pr-shots/metre-sidebar-preview-proof.mjs";
const WPATH = ".github/workflows/pr-shots.yml";
const TREES = new Map([
  [BASE, "9f8cbbd812ffdb99943c110bed923a56a14f4141"],
  [FIXED, "cec227fabf15bed239dcdf72ff4c0a363ea5adfe"],
]);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const gitRaw = (...args) => execFileSync("git", args);
const git = (...args) => gitRaw(...args).toString("utf8").trim();
const root = await realpath(process.cwd());
const ev = process.env;
assert.equal(process.platform, "linux");
assert.equal(ev.GITHUB_ACTIONS, "true");
assert.equal(ev.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(ev.RUNNER_OS, "Linux");
assert.equal(ev.RUNNER_ARCH, "X64");
assert.equal(ev.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(ev.GITHUB_REPOSITORY, REPO);
assert.equal(ev.GITHUB_WORKFLOW, "PR shots");
assert.equal(ev.GITHUB_REF, "refs/heads/" + BRANCH);
assert.equal(ev.GITHUB_WORKFLOW_REF, REPO + "/" + WPATH + "@refs/heads/" + BRANCH);
assert.match(ev.GITHUB_RUN_ID ?? "", /^[1-9]\d*$/);
assert.equal(ev.GITHUB_RUN_ATTEMPT, "1");
assert.equal(ev.SHOTS_MODE, "bare");
assert.equal(ev.SHOTS_SCRIPT, SCRIPT);
assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
assert.equal(await realpath(git("rev-parse", "--show-toplevel")), root);
assert.equal(await realpath(fileURLToPath(import.meta.url)), resolve(root, SCRIPT));

const event = JSON.parse(await readFile(ev.GITHUB_EVENT_PATH, "utf8"));
assert.equal(event.repository.full_name, REPO);
assert.ok(event.ref === BRANCH || event.ref === "refs/heads/" + BRANCH);
const head = git("rev-parse", "HEAD");
const tree = git("rev-parse", "HEAD^{tree}");
const fixed = head === FIXED;
assert.ok(TREES.has(head), "only the exact A or B product head is eligible");
assert.equal(tree, TREES.get(head));
assert.deepEqual(event.inputs, { sha: head, script: SCRIPT, runs_on: '"ubuntu-latest"', mode: "bare" });
assert.equal(git("rev-parse", "HEAD:" + WPATH), WORKFLOW);
assert.deepEqual(git("diff", "--name-only", BASE, head).split("\n").filter(Boolean), fixed ? PRODUCT : []);
assert.equal(git("status", "--porcelain", "--", "apps/metre-web"), "", "product checkout has local overlays");

// Read the exact GitHub workflow object, not a branch tip. A blob cannot
// contain its own Git ID: bind the checked script to this exact workflow SHA
// and emit all three values for independent comparison with the private pin.
const helper = ev.GITHUB_SHA ?? "";
assert.match(helper, /^[0-9a-f]{40}$/);
assert.equal(ev.GITHUB_WORKFLOW_SHA, helper);
assert.equal(git("rev-parse", helper + "^{commit}"), helper);
assert.deepEqual(git("rev-list", "--parents", "-n", "1", helper).split(" "), [helper, BASE]);
assert.equal(git("diff-tree", "--no-commit-id", "--name-status", "-r", helper), "A\t" + SCRIPT);
assert.equal(git("rev-parse", helper + ":" + WPATH), WORKFLOW);
const helperTree = git("rev-parse", helper + "^{tree}");
const helperBlob = git("rev-parse", helper + ":" + SCRIPT);
const scriptBytes = await readFile(new URL(import.meta.url));
assert.equal(git("hash-object", fileURLToPath(import.meta.url)), helperBlob);
assert.ok(scriptBytes.equals(gitRaw("cat-file", "blob", helperBlob)));

const out = resolve(root, "shots");
await assert.rejects(lstat(out), { code: "ENOENT" }, "shots must not already exist, including as a symlink");
await mkdir(out, { mode: 0o700 });
assert.equal(await realpath(out), out);

const A = "agent:proof:a";
const B = "agent:proof:b";
const C = "agent:proof:c";
const TAIL_B = "最後甲";
const LABEL_B = "这是一条从头到尾都应该读得到的长中文会话标题，用来验证窄侧栏不会剪掉末尾的归档说明。".repeat(4) + TAIL_B;
const TAIL_C = "TailMarkerZ";
const LABEL_C = "UnbrokenEnglishTitleMustNotMoveTheNeighboringActionControls".repeat(4) + TAIL_C;
const sessions = [
  { key: A, label: "当前选中的合成会话" },
  { key: B, label: LABEL_B, hasActiveRun: true },
  { key: C, label: LABEL_C },
  ...Array.from({ length: 30 }, (_, i) => ({ key: "agent:proof:tail-" + i, label: "滚动边界样本 " + i })),
].map((row, index) => ({ ...row, updatedAt: Date.UTC(2026, 11, 14, 14, 0, 0) - index * 60000 }));

const entry = "/metre/metre-sidebar-preview-proof.html";
const origin = "https://metre-sidebar-preview.invalid";
const src = resolve(root, "apps/metre-web/src");
assert.ok(isAbsolute(ev.RUNNER_TEMP));
const tempRoot = await realpath(ev.RUNNER_TEMP);
assert.notEqual(tempRoot, root);
const work = await mkdtemp(resolve(tempRoot, "metre-sidebar-proof-"));
const dist = resolve(work, "compiled");
const home = resolve(work, "home");
const temporary = resolve(work, "tmp");
await mkdir(home, { mode: 0o700 });
await mkdir(temporary, { mode: 0o700 });
const browserEnv = { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: temporary, LANG: "C.UTF-8", TZ: "UTC" };

const virtual = "metre-sidebar-preview-hosted-fixture";
const styles = ["tokens", "app-surface", "layout-shell", "motion", "theme-accessibility"];
const virtualSource = styles.map((name) => "import " + JSON.stringify(resolve(src, "styles", name + ".css")) + ";")
  .concat(
    "import " + JSON.stringify(resolve(src, "components/metre-app.ts")) + ";",
    'document.documentElement.dataset.theme = "light";',
    'const app = document.createElement("metre-app");',
    'app.model = { connection:"connected", selectedKey:' + JSON.stringify(A) + ', sessions:' + JSON.stringify(sessions) + ' };',
    'app.addEventListener("metre-session-jump", (e) => window.fixtureProbe.jumps.push(e.detail.key));',
    'document.body.append(app); await app.updateComplete; await document.fonts.ready; window.fixtureProbe.ready = true;',
  ).join("\n");
const MIME = {
  ".js": "text/javascript", ".css": "text/css", ".woff": "font/woff", ".woff2": "font/woff2",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".ico": "image/x-icon",
};
async function compiledAssets() {
  await build({
    configFile: false,
    root: resolve(root, "apps/metre-web"),
    base: "/metre/",
    publicDir: false,
    mode: "production",
    plugins: [{
      name: virtual,
      resolveId(id) { if (id === virtual) return "\0" + virtual; },
      load(id) { if (id === "\0" + virtual) return virtualSource; },
    }],
    build: {
      outDir: dist, emptyOutDir: false, minify: false, sourcemap: false, cssCodeSplit: false, target: "es2022",
      rolldownOptions: { input: { fixture: virtual }, output: { entryFileNames: "assets/fixture.js" } },
    },
  });
  const files = await readdir(dist, { recursive: true, withFileTypes: true });
  const assets = new Map();
  const stylesheets = [];
  let bytes = 0;
  for (const file of files) {
    if (file.isDirectory()) continue;
    assert.ok(file.isFile(), "build output is not an ordinary file");
    const full = resolve(file.parentPath, file.name);
    assert.ok((await realpath(full)).startsWith(dist + sep));
    const name = "/metre/" + full.slice(dist.length + 1).split(sep).join("/");
    assert.match(name, /^\/metre\/assets\/[A-Za-z0-9][A-Za-z0-9_.-]+$/);
    const extension = extname(name);
    assert.ok(MIME[extension], "unsupported output extension");
    const body = await readFile(full);
    bytes += body.length;
    assert.ok(bytes <= 30_000_000 && assets.size < 200, "fixture build budget exceeded");
    assets.set(name, { body, contentType: MIME[extension], digest: sha(body) });
    if (extension === ".css") stylesheets.push(name);
  }
  assert.ok(assets.has("/metre/assets/fixture.js"));
  assert.equal(stylesheets.length, 1, "expected the single compiled global stylesheet");
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; font-src \'self\' data:; connect-src \'none\'; worker-src \'none\'; form-action \'none\'; base-uri \'none\'">' +
    '<link rel="icon" href="data:,"><title>Metre preview fixture</title><link rel="stylesheet" href="' + stylesheets[0] +
    '"></head><body><script type="module" src="/metre/assets/fixture.js"></script></body></html>';
  assets.set(entry, { body: Buffer.from(html), contentType: "text/html; charset=utf-8", digest: sha(html) });
  return assets;
}

function installProbe() {
  const proof = { ready: false, jumps: [], io: [], keys: [], lastPointerOption: null };
  window.fixtureProbe = proof;
  for (const name of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource", "Worker", "SharedWorker"]) {
    window[name] = function () {
      proof.io.push(name);
      throw new Error("Fixture intentionally has no external I/O: " + name);
    };
  }
  navigator.sendBeacon = () => {
    proof.io.push("sendBeacon");
    return false;
  };
  window.addEventListener("pointermove", (event) => {
    if (event.isTrusted) {
      const option = event.composedPath().find((el) => el instanceof HTMLElement && el.classList.contains("row-main"));
      proof.lastPointerOption = option?.dataset.key ?? null;
    }
  }, true);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Enter" || event.key.startsWith("Arrow")) {
      proof.keys.push({
        key: event.key, composing: event.isComposing, code: event.keyCode, trusted: event.isTrusted,
        target: event.composedPath()[0]?.className,
      });
    }
  }, true);
}

const panel = (page) => page.locator("metre-sidebar-panel");
const row = (page, key) => panel(page).locator('.row-main[data-key="' + key + '"]');
const name = (page, key) => row(page, key).locator(".name");
const more = (page, key) => panel(page).locator('.more-btn[data-key="' + key + '"]');
const strip = (page) => panel(page).locator(".row-preview[data-open]");
const menu = (page) => panel(page).locator(".context-menu");
const hamburger = (page) => page.getByTestId("topbar-nav-toggle");
const focused = (page, key) => page.waitForFunction((value) => {
  const shadow = document.querySelector("metre-app")?.shadowRoot;
  return shadow?.querySelector("metre-sidebar-panel")?.shadowRoot?.activeElement?.dataset.key === value;
}, key);

async function settle(page) {
  await page.evaluate(async () => {
    const app = document.querySelector("metre-app");
    await app.updateComplete;
    await app.shadowRoot.querySelector("metre-sidebar-panel").updateComplete;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

async function tabToRow(page, key) {
  for (let i = 0; i < 35; i++) {
    if (await row(page, key).evaluate((button) => button.getRootNode().activeElement === button)) return;
    await page.keyboard.press("Tab");
  }
  assert.fail("Tab never reached initial roving row");
}

async function verifyPreview(page, text, status = null) {
  await settle(page);
  if (!fixed) {
    assert.equal(await strip(page).count(), 0, "old product unexpectedly had a reading preview");
    return;
  }
  await strip(page).waitFor({ state: "visible" });
  assert.equal(await strip(page).locator("span").first().innerText(), text);
  assert.equal(await strip(page).locator(".row-preview-status").count(), status ? 1 : 0);
  if (status) assert.equal(await strip(page).locator(".row-preview-status").innerText(), status);
  assert.equal(await strip(page).locator("button,a").count(), 0);
  assert.equal(await strip(page).locator(".row-preview-copy").getAttribute("tabindex"), "0");
}

async function result(page) {
  return await page.evaluate(() => ({
    jumps: window.fixtureProbe.jumps, io: window.fixtureProbe.io, keys: window.fixtureProbe.keys,
    lastPointerOption: window.fixtureProbe.lastPointerOption,
  }));
}

async function readTail(page, key, marker, exit = "Shift+Tab") {
  if (!fixed) return;
  const copy = strip(page).locator(".row-preview-copy");
  const tailVisible = () => copy.evaluate((el, end) => {
    const text = [...el.querySelector(".row-preview-name").childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
    if (!text?.textContent.endsWith(end)) throw new Error("Required title marker is missing");
    const range = document.createRange();
    range.setStart(text, text.length - 1);
    range.setEnd(text, text.length);
    const glyph = range.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    return glyph.height > 0 && glyph.top >= bounds.top - 1 && glyph.bottom <= bounds.bottom + 1 &&
      glyph.left >= bounds.left - 1 && glyph.right <= bounds.right + 1;
  }, marker);
  assert.equal(await copy.evaluate((el) => el.scrollHeight > el.clientHeight + 1), true);
  assert.equal(await tailVisible(), false, "control title's last glyph must begin below the clip");
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.querySelector("metre-app").shadowRoot
    .querySelector("metre-sidebar-panel").shadowRoot.activeElement?.classList.contains("row-preview-copy"));
  assert.equal(await copy.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
  for (let i = 0; i < 16 && !(await tailVisible()); i++) {
    const previous = await copy.evaluate(el => el.scrollTop);
    await page.keyboard.press("PageDown");
    await page.waitForFunction((value) => document.querySelector("metre-app").shadowRoot
      .querySelector("metre-sidebar-panel").shadowRoot.activeElement.scrollTop > value, previous);
    await settle(page);
  }
  assert.equal(await tailVisible(), true, "ordinary keyboard scrolling must expose the last glyph");
  await page.keyboard.press(exit);
  await focused(page, key);
  await settle(page);
  assert.equal(await strip(page).count(), exit === "Escape" ? 0 : 1);
}
const box = (locator) => locator.boundingBox().then((rect) => {
  assert.ok(rect && rect.width > 0 && rect.height > 0, "expected a visible hit target");
  return rect;
});
const point = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
async function shot(page, width, phase) {
  const file = "metre-sidebar-preview-" + (fixed ? "B" : "A") + "-" + width + "-" + phase + ".png";
  const png = await page.screenshot({ path: resolve(out, file), animations: "disabled" });
  console.log(JSON.stringify({ file, sha256: createHash("sha256").update(png).digest("hex"), width: png.readUInt32BE(16), height: png.readUInt32BE(20), cssWidth: width }));
}

async function replaceFixtureTitle(page, key, label) {
  await page.evaluate(({ key: changedKey, label: next }) => {
    const app = document.querySelector("metre-app");
    app.model = { ...app.model, sessions: app.model.sessions.map((row) =>
      row.key === changedKey ? { ...row, label: next } : row) };
  }, { key, label });
  await settle(page);
}
async function waitReaderTabIndex(page, value) {
  await page.waitForFunction((index) => {
    const root = document.querySelector("metre-app").shadowRoot.querySelector("metre-sidebar-panel").shadowRoot;
    return root.querySelector(".row-preview-copy")?.tabIndex === index;
  }, value);
}
async function waitReaderFocus(page) {
  await page.waitForFunction(() => document.querySelector("metre-app").shadowRoot
    .querySelector("metre-sidebar-panel").shadowRoot.activeElement?.classList.contains("row-preview-copy"));
}
async function proveResponsiveLiveTitles(page) {
  const currentMode = () => page.locator("metre-live-layout").evaluate((el) => el.splitMode);
  await tabToRow(page, A);
  await page.keyboard.press("ArrowDown");
  await focused(page, B);
  const copy = panel(page).locator(".row-preview-copy");
  async function fitLimit(width) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    assert.equal(await currentMode(), "dock");
    let fits = 1;
    let overflows = 200;
    while (overflows - fits > 1) {
      const n = (fits + overflows) >> 1;
      await replaceFixtureTitle(page, B, "W".repeat(n));
      if (await copy.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) {
        overflows = n;
      } else {
        fits = n;
      }
    }
    return fits;
  }

  // Observe actual metrics at two widths in the same dock mode, no synthetic geometry.
  const narrowFit = await fitLimit(925);
  const wideFit = await fitLimit(1440);
  assert.ok(narrowFit < wideFit, "did not find a real same-mode wrapping boundary");
  await replaceFixtureTitle(page, B, "W".repeat(wideFit));
  await waitReaderTabIndex(page, -1);
  const wideSidebar = (await box(panel(page))).width;
  await page.setViewportSize({ width: 925, height: 900 });
  await waitReaderTabIndex(page, 0); // no model/title edit between these two sizes
  assert.equal(await currentMode(), "dock");
  assert.ok((await box(panel(page))).width < wideSidebar);
  await page.keyboard.press("Tab");
  await waitReaderFocus(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await focused(page, B);
  await waitReaderTabIndex(page, -1);
  assert.equal(await strip(page).count(), 0);
  assert.equal(await currentMode(), "dock");

  // The same logical row changes to both a fitting title and a title that hides the reader entirely.
  const shortTitle = "同一个会话的短标题";
  for (const replacement of [shortTitle, ""]) {
    await replaceFixtureTitle(page, B, LABEL_B);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowDown");
    await focused(page, B);
    await waitReaderTabIndex(page, 0);
    await page.keyboard.press("Tab");
    await waitReaderFocus(page);
    await replaceFixtureTitle(page, B, replacement);
    await focused(page, B);
    await waitReaderTabIndex(page, -1);
    assert.equal(await strip(page).count(), 0);
    assert.equal(await row(page, B).getAttribute("aria-selected"), "false");
    if (replacement) {
      assert.equal(await name(page, B).innerText(), replacement);
    } else {
      assert.equal(await name(page, B).getAttribute("title"), null);
    }
  }
  await replaceFixtureTitle(page, B, shortTitle);
  assert.deepEqual((await result(page)).jumps, []);
  assert.deepEqual((await result(page)).io, []);
  await shot(page, 1440, "resize-rename-focus-return");
  return { narrowFit, wideFit, sameModeReaderReturned: true, sameIdShortOrEmptyTitleReturned: true };
}

let browser;
try {
  const assets = await compiledAssets();
  const assetManifest = [...assets].map(([name, { digest, body }]) => [name, digest, body.length])
    .sort(([a], [b]) => a.localeCompare(b));
  browser = await chromium.launch({
    headless: true, env: browserEnv,
    args: ["--disable-background-networking", "--disable-component-update", "--no-first-run"],
  });
  console.log("METRE_SIDEBAR_PREVIEW_PIN=" + JSON.stringify({
    run: ev.GITHUB_RUN_ID, attempt: ev.GITHUB_RUN_ATTEMPT, head, tree, helper, helperTree, helperBlob,
    mode: fixed ? "B" : "A", workflowBlob: WORKFLOW, browser: browser.version(), scriptSha256: sha(scriptBytes),
    compiledAssets: assetManifest,
  }));

  for (const width of [820, 1440, 410]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 410 ? 450 : 900 }, locale: "zh-CN", reducedMotion: "reduce",
      timezoneId: "UTC", deviceScaleFactor: width === 410 ? 2 : 1, serviceWorkers: "block", acceptDownloads: false,
    });
    const blocked = [];
    const fulfilled = new Set();
    const resources = new Set(["document", "script", "stylesheet", "font", "image"]);
    await context.routeWebSocket("**/*", (socket) => {
      blocked.push("WebSocket");
      void socket.close();
    });
    context.on("serviceworker", () => blocked.push("serviceworker"));
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const asset = assets.get(url.pathname);
      if (url.origin === origin && !url.search && asset &&
          request.method() === "GET" && resources.has(request.resourceType())) {
        fulfilled.add(url.pathname);
        await route.fulfill({ status: 200, body: asset.body, contentType: asset.contentType,
          headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
      } else {
        blocked.push(request.resourceType());
        await route.abort();
      }
    });
    await context.addInitScript(installProbe);
    const pageErrors = [];
    async function openFixture() {
      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(String(error)));
      page.on("worker", () => blocked.push("worker"));
      page.on("download", (download) => {
        blocked.push("download");
        void download.cancel().catch(() => {});
      });
      page.on("popup", () => blocked.push("popup"));
      await page.clock.setFixedTime(new Date("2026-12-14T15:00:00Z"));
      await page.goto(origin + entry);
      await page.waitForFunction(() => window.fixtureProbe?.ready === true);
      await panel(page).locator(".list").waitFor({ state: "visible" });
      await page.mouse.move(width - 4, width === 410 ? 445 : 895);
      await settle(page);
      return page;
    }

    try {
      const page = await openFixture();
      const mode = await page.locator("metre-live-layout").evaluate((el) => el.splitMode);
      assert.equal(mode, width < 920 ? "overlay" : "dock");
      assert.equal(await strip(page).count(), 0, "no preview before any interaction");
      assert.equal(await row(page, A).getAttribute("aria-selected"), "true");
      assert.equal(await name(page, B).evaluate((el) => el.scrollWidth > el.clientWidth), true,
        "long name has to be actually clipped in the sidebar");
      const idleList = await box(panel(page).locator(".list"));
      const footer = panel(page).locator(".footer");
      const idleFooter = await box(footer);
      const idle = await panel(page).locator(".list").evaluate((list) => {
        const view = list.getBoundingClientRect();
        const visibleRows = [...list.querySelectorAll(".row-main")].filter((row) => {
          const rect = row.getBoundingClientRect();
          return rect.height > 0 && rect.top >= view.top - 1 && rect.bottom <= view.bottom + 1;
        }).length;
        return { height: view.height, visibleRows, contentHeight: list.scrollHeight };
      });
      await shot(page, width, "idle");
      console.log("METRE_SIDEBAR_CLOSED=" + JSON.stringify({ width, phase: fixed ? "B" : "A", ...idle,
        listTop: idleList.y, footerY: idleFooter.y, footerHeight: idleFooter.height }));
      assert.ok(idleFooter.y + idleFooter.height <= (width === 410 ? 450 : 900) + 1);
      if (width === 410) {
        assert.ok(idle.visibleRows >= 2, "410px compact layout must expose at least two complete row targets");
      } else {
        assert.ok(idleList.height >= 240 && idle.visibleRows >= 6, "idle preview reservation made the list unusable");
      }

      await tabToRow(page, A);
      await page.keyboard.press("ArrowDown");
      await focused(page, B);
      await verifyPreview(page, LABEL_B, "进行中");
      const optionAX = await row(page, B).ariaSnapshot();
      assert.ok(optionAX.includes(LABEL_B) && optionAX.includes("进行中"),
        "the full option label and existing badge are already accessible");
      assert.equal(await row(page, A).getAttribute("aria-selected"), "true");
      assert.equal(await row(page, B).getAttribute("aria-selected"), "false");
      assert.deepEqual((await result(page)).jumps, []);
      assert.deepEqual(await box(panel(page).locator(".list")), idleList);
      assert.deepEqual(await box(footer), idleFooter);
      await readTail(page, B, TAIL_B);
      // Real hit-target/actionability check without activating the buttons.
      await more(page, B).click({ trial: true });
      await hamburger(page).click({ trial: true });
      await shot(page, width, "keyboard-cn");

      await page.keyboard.press("ArrowDown");
      await focused(page, C);
      await verifyPreview(page, LABEL_C);
      await readTail(page, C, TAIL_C);
      await shot(page, width, "keyboard-en");
      if (fixed) {
        await page.keyboard.press("Tab");
        await page.waitForFunction(() => document.querySelector("metre-app").shadowRoot
          .querySelector("metre-sidebar-panel").shadowRoot.activeElement?.classList.contains("row-preview-copy"));
      }
      await page.keyboard.press("Escape");
      await settle(page);
      assert.equal(await strip(page).count(), 0);
      await focused(page, C);
      if (width === 410) {
        await page.keyboard.press("ArrowUp");
        await focused(page, B);
        await more(page, B).click();
        await menu(page).waitFor({ state: "visible" });
        await page.keyboard.press("Escape");
        await menu(page).waitFor({ state: "hidden" });
        await shot(page, width, "compact-menu-closed");
        assert.deepEqual((await result(page)).jumps, []);
        assert.deepEqual((await result(page)).io, []);
        assert.deepEqual(blocked, []);
        assert.deepEqual(pageErrors, []);
        console.log(JSON.stringify({ width, height: 450, dpr: 2, mode, bothTitleTailsViaOrdinaryKeys: fixed, noFetchSocketRequests: true }));
        continue;
      }

      await page.keyboard.press("ArrowUp");
      await focused(page, B);
      await verifyPreview(page, LABEL_B, "进行中");
      if (fixed) {
        await page.keyboard.press("Tab");
        await page.waitForFunction(() => document.querySelector("metre-app").shadowRoot
          .querySelector("metre-sidebar-panel").shadowRoot.activeElement?.classList.contains("row-preview-copy"));
        await page.keyboard.press("Tab");
        await page.waitForFunction((key) => {
          const active = document.querySelector("metre-app").shadowRoot
            .querySelector("metre-sidebar-panel").shadowRoot.activeElement;
          return active?.classList.contains("more-btn") && active.dataset.key === key;
        }, B);
        assert.equal(await strip(page).count(), 0);
      }
      await more(page, B).click();
      await menu(page).waitFor({ state: "visible" });
      assert.equal(await strip(page).count(), 0);
      await page.keyboard.press("Escape");
      await menu(page).waitFor({ state: "hidden" });
      await page.waitForFunction((key) => {
        const focused = document.querySelector("metre-app").shadowRoot
          .querySelector("metre-sidebar-panel").shadowRoot.activeElement;
        return focused?.classList.contains("more-btn") && focused.dataset.key === key;
      }, B);
      await page.keyboard.press("Shift+Tab");
      await focused(page, B);
      assert.deepEqual((await result(page)).jumps, []);
      await page.keyboard.press("Enter");
      assert.deepEqual((await result(page)).jumps, [B], "real Enter emits exactly one jump for the focused row");

      await page.keyboard.press("Control+b");
      await panel(page).waitFor({ state: "hidden" });
      await settle(page);
      assert.equal(await strip(page).count(), 0, "hidden drawer reset the stored preview");
      await hamburger(page).click();
      await panel(page).waitFor({ state: "visible" });
      await settle(page);
      assert.equal(await strip(page).count(), 0, "reopening must not restore stale content");
      await shot(page, width, "drawer-restored");

      await tabToRow(page, B);
      await page.keyboard.press("End");
      await focused(page, "agent:proof:tail-29");
      await settle(page);
      const scroll = await panel(page).locator(".list").evaluate((el) => ({
        list: el.scrollTop, page: document.scrollingElement.scrollTop,
      }));
      assert.ok(scroll.list > 0);
      assert.equal(scroll.page, 0);
      assert.deepEqual((await result(page)).jumps, [B]);

      // Genuine Chromium IME event on the existing input; do not use synthetic KeyboardEvents as proof.
      const find = panel(page).getByRole("button", { name: "搜索", exact: true }).first();
      await find.click();
      const field = panel(page).getByRole("textbox", { name: "筛选会话" });
      await field.waitFor({ state: "visible" });
      await page.waitForFunction(() => document.querySelector("metre-app").shadowRoot
        .querySelector("metre-sidebar-panel").shadowRoot.activeElement?.classList.contains("filter-input"));
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
      await page.keyboard.press("Escape");
      const afterIME = await result(page);
      assert.ok(afterIME.keys.some(({ key, composing, code, trusted, target }) =>
        key === "Escape" && (composing || code === 229) && trusted && target === "filter-input"
      ), "did not observe a genuine composing Escape on the filter");
      assert.equal(await field.evaluate((el) => el.getRootNode().activeElement === el), true);
      assert.equal(await strip(page).count(), 0);
      await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
      assert.deepEqual(afterIME.jumps, [B]);
      assert.deepEqual(afterIME.io, []);
      assert.ok(afterIME.keys.some(({ key, trusted }) => key === "Enter" && trusted));
      await page.close();

      // New browser page, no previous click/focus state. Long hover then adjacent shorter row.
      // Measure the second target before any motion toward it; click the same coordinates afterward.
      const mousePage = await openFixture();
      if (fixed) {
        assert.equal(await name(mousePage, B).getAttribute("title"), LABEL_B + " · 进行中");
        assert.equal(await name(mousePage, C).getAttribute("title"), LABEL_C);
        assert.equal(await row(mousePage, B).getAttribute("title"), null);
      }
      const cBefore = await box(name(mousePage, C));
      const target = point(cBefore);
      await name(mousePage, B).hover();
      await settle(mousePage);
      const cOnB = await box(name(mousePage, C));
      assert.deepEqual(cOnB, cBefore, "hovering B must not move the adjacent C before entering it");
      await mousePage.mouse.move(target.x, target.y);
      await settle(mousePage);
      const cOnC = await box(name(mousePage, C));
      assert.equal(cOnC.y, cBefore.y, "adjacent row must not move vertically under the mouse");
      assert.equal(cOnC.height, cBefore.height);
      assert.ok(target.x >= cOnC.x && target.x < cOnC.x + cOnC.width);
      assert.equal((await result(mousePage)).lastPointerOption, C, "trusted pointer reached the adjacent option");
      assert.equal(await strip(mousePage).count(), 0, "native hover must never change list layout");
      assert.deepEqual((await result(mousePage)).jumps, []);
      await shot(mousePage, width, "pointer-stable");
      await mousePage.mouse.click(target.x, target.y);
      await settle(mousePage);
      const final = await result(mousePage);
      assert.deepEqual(final.jumps, [C], "same physical coordinates click the intended adjacent row only");
      assert.deepEqual(final.io, []);
      await mousePage.close();
      const dynamic = fixed && width === 1440 ? await proveResponsiveLiveTitles(await openFixture()) : null;
      assert.deepEqual(blocked, []);
      assert.deepEqual(pageErrors, []);
      console.log(JSON.stringify({
        width, mode, product: head, focusedOnlyJumps: 0, enterJumps: afterIME.jumps,
        adjacentPointerJumps: final.jumps, noFetchSocketRequests: true,
        trustedIME: true, nativeTooltipAttributeOnly: fixed, listScroll: scroll.list,
        idleListHeight: idleList.height, visibleIdleRows: idle.visibleRows, idleFooterY: idleFooter.y, dynamic,
        pointerBounds: { cBefore, cOnB, cOnC }, fulfilled: [...fulfilled].sort(),
      }));
    } finally {
      await context.close();
    }
  }
} finally {
  if (browser) await browser.close();
  await rm(work, { recursive: true, force: true });
}
