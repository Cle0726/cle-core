#!/usr/bin/env node
// Browser-only A/B of the real Metre shell. Static compiled fixture; no live bootstrap.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "Cle0726/cle-core";
const BRANCH = "lian/verify-metre-all-sessions-close-focus-5f2814a2";
const SCRIPT = "tools/pr-shots/metre-all-sessions-close-focus.mjs";
const WORKFLOW = ".github/workflows/pr-shots.yml";
const W_BLOB = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const A = "5f2814a2f24b8ea06822824b094042c30e46328e";
const B = "94f960688e51c983458c4b191be2c7d0eed0588b";
const INTERMEDIATE = "36f6dbb17125f162567548910f01869c931a0e6f";
const SRC = "apps/metre-web/src";
const APP = SRC + "/components/metre-app.ts";
const TEST = SRC + "/components/metre-app-all-sessions-close-focus.test.ts";
const BOARD = SRC + "/components/panes/metre-all-sessions-board.ts";
const BOARD_BLOB = "2bfcbf60f35a2398228b5808bbd8654c10bf9e33";
const PINS = new Map([
  [A, ["fb69bef14f28ca16015c053d81ad69c21205b5e3", "20ca82daf1800c0480e6fa2fa0e15887816d145b"]],
  [B, ["3972b414fa8c16ce4b4327b1ba0ed057ce2ee4ba", "b361abfbc884b9e64e0d312b275aa77feb04b9f7"]],
]);
const ORIGIN = "https://metre-all-sessions-focus.invalid";
const ENTRY = "/metre/focus.html";
const VIRTUAL = "metre-all-sessions-focus-proof-fixture";
const MIME = new Map([[".js", "text/javascript"], [".css", "text/css"], [".woff2", "font/woff2"],
  [".woff", "font/woff"], [".svg", "image/svg+xml"], [".png", "image/png"], [".webp", "image/webp"]]);
const seal = (bytes) => createHash("sha256").update(bytes).digest("hex");
const rawGit = (...args) => execFileSync("git", args);
const git = (...args) => rawGit(...args).toString("utf8").trim();

// Only these non-credential values are retained for provenance, outside the
// environment shared with compiler modules and child processes.
const pinKeys = [
  "GITHUB_ACTIONS", "GITHUB_EVENT_NAME", "GITHUB_REPOSITORY", "GITHUB_REF",
  "GITHUB_WORKFLOW_REF", "GITHUB_WORKFLOW", "GITHUB_WORKFLOW_SHA", "GITHUB_SHA",
  "GITHUB_RUN_ATTEMPT", "GITHUB_RUN_ID", "GITHUB_EVENT_PATH",
  "RUNNER_OS", "RUNNER_ARCH", "RUNNER_ENVIRONMENT", "RUNNER_TEMP", "SHOTS_SCRIPT", "SHOTS_MODE",
];
const ev = Object.freeze(Object.fromEntries(pinKeys.map((key) => [key, process.env[key]])));
// Chromium was installed by the official preceding step; only keep its
// non-credential lookup path for later, not the complete runner environment.
const browserCache = process.env.PLAYWRIGHT_BROWSERS_PATH ||
  resolve(process.env.XDG_CACHE_HOME || resolve(homedir(), ".cache"), "ms-playwright");
const runtime = { PATH: dirname(process.execPath) + ":/usr/bin:/bin", LANG: "C.UTF-8", TZ: "UTC" };
function replaceEnvironment(environment, allowed) {
  for (const key of Object.keys(environment)) delete environment[key];
  Object.assign(environment, allowed);
}
replaceEnvironment(process.env, runtime);

assert.equal(process.platform, "linux");
assert.equal(ev.GITHUB_ACTIONS, "true");
assert.equal(ev.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(ev.GITHUB_REPOSITORY, REPO);
assert.equal(ev.GITHUB_REF, "refs/heads/" + BRANCH);
assert.equal(ev.GITHUB_WORKFLOW_REF, REPO + "/" + WORKFLOW + "@refs/heads/" + BRANCH);
assert.equal(ev.GITHUB_WORKFLOW, "PR shots");
assert.equal(ev.RUNNER_OS, "Linux");
assert.equal(ev.RUNNER_ARCH, "X64");
assert.equal(ev.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(ev.SHOTS_SCRIPT, SCRIPT);
assert.equal(ev.SHOTS_MODE, "bare");
assert.equal(ev.GITHUB_RUN_ATTEMPT, "1");
assert.match(ev.GITHUB_RUN_ID ?? "", /^[1-9]\d*$/);
assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);

const root = await realpath(process.cwd());
const self = fileURLToPath(import.meta.url);
assert.equal(await realpath(git("rev-parse", "--show-toplevel")), root);
assert.equal(await realpath(self), resolve(root, SCRIPT));
const head = git("rev-parse", "HEAD");
const tree = git("rev-parse", "HEAD^{tree}");
const appBlob = git("rev-parse", "HEAD:" + APP);
const fixed = head === B;
assert.deepEqual([tree, appBlob], PINS.get(head), "unreviewed product head, tree or host");
assert.equal(git("rev-parse", "HEAD:" + BOARD), BOARD_BLOB);
assert.equal(git("rev-parse", "HEAD:" + WORKFLOW), W_BLOB);
assert.equal(git("status", "--porcelain", "--", "apps/metre-web"), "");
assert.deepEqual(git("diff", "--name-only", A, head).split("\n").filter(Boolean).sort(),
  fixed ? [TEST, APP].sort() : []);
if (fixed) {
  assert.equal(git("rev-parse", "HEAD^"), INTERMEDIATE);
  assert.equal(git("rev-parse", "HEAD^^"), A);
  assert.equal(git("rev-parse", "HEAD:" + TEST), "ee67b4b31a931ecfdab66d14472d437ae28afa1f");
}
const event = JSON.parse(await readFile(ev.GITHUB_EVENT_PATH, "utf8"));
assert.equal(event.repository.full_name, REPO);
assert.ok(event.ref === BRANCH || event.ref === "refs/heads/" + BRANCH);
assert.deepEqual(event.inputs, { sha: head, script: SCRIPT, mode: "bare", runs_on: '"ubuntu-latest"' });

const helper = ev.GITHUB_WORKFLOW_SHA;
assert.match(helper ?? "", /^[a-f\d]{40}$/);
assert.equal(ev.GITHUB_SHA, helper);
assert.deepEqual(git("rev-list", "--parents", "-n", "1", helper).split(" "), [helper, A]);
assert.equal(git("diff-tree", "--no-commit-id", "--name-status", "-r", helper), "A\t" + SCRIPT);
assert.equal(git("rev-parse", helper + ":" + WORKFLOW), W_BLOB);
const helperTree = git("rev-parse", helper + "^{tree}");
const helperBlob = git("rev-parse", helper + ":" + SCRIPT);
const scriptBytes = await readFile(self);
assert.ok(scriptBytes.equals(rawGit("cat-file", "blob", helperBlob)));

assert.ok(isAbsolute(ev.RUNNER_TEMP));
const tempRoot = await realpath(ev.RUNNER_TEMP);
assert.notEqual(tempRoot, root);
const work = await mkdtemp(resolve(tempRoot, "metre-all-sessions-focus-"));
const dist = resolve(work, "dist");
const home = resolve(work, "home");
const temp = resolve(work, "temp");
await mkdir(home, { mode: 0o700 });
await mkdir(temp, { mode: 0o700 });
const isolated = { ...runtime, HOME: home, TMPDIR: temp };
replaceEnvironment(process.env, isolated);
const out = resolve(root, "shots");
await assert.rejects(lstat(out), { code: "ENOENT" });
const synthetic = { key: "agent:metre:all-sessions-proof", label: "键盘回焦 · 合成会话", updatedAt: 1 };
const fixture = ["tokens", "app-surface", "layout-shell", "motion", "theme-accessibility"]
  .map((name) => "import " + JSON.stringify(resolve(root, SRC, "styles", name + ".css")) + ";")
  .concat(
    "import " + JSON.stringify(resolve(root, APP)) + ";",
    'document.documentElement.dataset.theme = "light";',
    'const app = document.createElement("metre-app");',
    'const session = ' + JSON.stringify(synthetic) + ';',
    'app.model = { connection: "connected", selectedKey: session.key, sessions: [session] };',
    'document.body.append(app); await app.updateComplete; await document.fonts.ready;',
    'window.focusProbe.ready = true;',
  ).join("\n");

async function compile() {
  // No runner tokens, proxy credentials, npm config, or NODE_OPTIONS are
  // inherited by Vite, its plugins, or the build tool it spawns.
  const { build } = await import("vite");
  await build({
    configFile: false, root: resolve(root, "apps/metre-web"), base: "/metre/",
    envDir: false, publicDir: false, mode: "production",
    plugins: [{
      name: VIRTUAL,
      resolveId(id) { if (id === VIRTUAL) return "\0" + VIRTUAL; },
      load(id) { if (id === "\0" + VIRTUAL) return fixture; },
    }],
    build: {
      outDir: dist, emptyOutDir: false, minify: false, sourcemap: false, cssCodeSplit: false,
      target: "es2022",
      rolldownOptions: { input: { fixture: VIRTUAL }, output: { entryFileNames: "assets/fixture.js" } },
    },
  });
  const assets = new Map();
  const css = [];
  let total = 0;
  for (const file of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (file.isDirectory()) continue;
    assert.ok(file.isFile());
    const full = resolve(file.parentPath, file.name);
    assert.ok((await realpath(full)).startsWith(dist + sep));
    const name = "/metre/" + full.slice(dist.length + 1).split(sep).join("/");
    assert.match(name, /^\/metre\/assets\/[A-Za-z0-9][A-Za-z0-9_.-]+$/);
    const extension = extname(name);
    assert.ok(MIME.has(extension));
    const size = (await lstat(full)).size;
    total += size;
    assert.ok(total <= 24_000_000 && assets.size < 180);
    assets.set(name, { body: await readFile(full), type: MIME.get(extension) });
    if (extension === ".css") css.push(name);
  }
  assert.ok(assets.has("/metre/assets/fixture.js"));
  assert.equal(css.length, 1);
  const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; font-src 'self' data:; connect-src 'none'; worker-src 'none'; " +
    "form-action 'none'; base-uri 'none'";
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '<link rel="icon" href="data:,"><title>全部会话 · 键盘回焦</title>' +
    '<link rel="stylesheet" href="' + css[0] + '"></head>' +
    '<body><script type="module" src="/metre/assets/fixture.js"></script></body></html>';
  assets.set(ENTRY, { body: Buffer.from(html), type: "text/html; charset=utf-8" });
  return assets;
}

function installProbe() {
  const probe = { ready: false, io: [], keys: [], clicks: [], intents: [], closes: 0 };
  window.focusProbe = probe;
  for (const api of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource", "Worker", "SharedWorker"]) {
    window[api] = function () {
      probe.io.push(api);
      throw new Error("No application I/O allowed in this fixture");
    };
  }
  navigator.sendBeacon = () => { probe.io.push("sendBeacon"); return false; };
  const targetName = (event) => {
    const origin = event.composedPath()[0];
    if (origin?.matches?.(".sidebar-footer-all-sessions")) return "footer";
    if (origin?.matches?.('button[aria-label="收起全部会话"]') &&
        origin.getRootNode().host?.localName === "metre-all-sessions-board") return "close";
    return "other";
  };
  window.addEventListener("keydown", (event) => {
    probe.keys.push({ key: event.key, trusted: event.isTrusted, target: targetName(event) });
  }, true);
  window.addEventListener("click", (event) => {
    probe.clicks.push({ detail: event.detail, trusted: event.isTrusted, target: targetName(event) });
  }, true);
  window.addEventListener("workbench-close", (event) => {
    if (event.composedPath()[0]?.localName === "metre-all-sessions-board") probe.closes += 1;
  }, true);
  for (const eventName of ["metre-session-jump", "metre-send-message", "metre-new-session",
    "metre-all-sessions-select", "metre-all-sessions-expand-usage"]) {
    window.addEventListener(eventName, () => probe.intents.push(eventName), true);
  }
}

async function settle(page) {
  await page.evaluate(async () => {
    const app = document.querySelector("metre-app");
    await app.updateComplete;
    await app.shadowRoot.querySelector("metre-live-layout").updateComplete;
    await app.shadowRoot.querySelector("metre-all-sessions-board")?.updateComplete;
    await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
  });
}

const focused = (button) => button.evaluate((el) => el.getRootNode().activeElement === el);
async function tabTo(page, target) {
  for (let count = 1; count <= 64; count += 1) {
    await page.keyboard.press("Tab");
    if (await focused(target)) return count;
  }
  assert.fail("ordinary Tab did not reach the visible target");
}

function visibility(original) {
  const app = document.querySelector("metre-app");
  const layout = app.shadowRoot.querySelector("metre-live-layout");
  const wrap = layout.shadowRoot.querySelector(".stack-sidebar");
  const { x, y, width, height } = original.getBoundingClientRect();
  return {
    same: original.isConnected && original === app.shadowRoot.querySelector(".sidebar-footer-all-sessions"),
    sidebarDisplay: getComputedStyle(wrap).display,
    sidebarOpen: layout.hasAttribute("sidebar-open"),
    workbenchOpen: layout.hasAttribute("workbench-open"),
    mode: layout.splitMode,
    cssNarrow: matchMedia("(max-width: 919px)").matches,
    box: [x, y, width, height],
    visible: original.checkVisibility({ checkVisibilityCSS: true }) && width > 0 && height > 0 &&
      x >= 0 && y >= 0 && x + width <= innerWidth + 1 && y + height <= innerHeight + 1,
    focused: app.shadowRoot.activeElement === original,
  };
}

let browser;
const images = [];
try {
  const assets = await compile();
  assert.ok(isAbsolute(browserCache), "expected an installed browser cache path");
  const installedBrowsers = await realpath(browserCache);
  replaceEnvironment(process.env, { ...isolated, PLAYWRIGHT_BROWSERS_PATH: installedBrowsers });
  const { chromium } = await import("playwright");
  browser = await chromium.launch({ headless: true,
    env: isolated,
    args: ["--disable-background-networking", "--disable-component-update", "--no-first-run"],
  });
  console.log("METRE_ALL_SESSIONS_SOURCE=" + JSON.stringify({
    head, tree, appBlob, boardBlob: BOARD_BLOB, helper, helperTree, helperBlob, workflowBlob: W_BLOB,
    run: ev.GITHUB_RUN_ID, attempt: ev.GITHUB_RUN_ATTEMPT, browser: browser.version(), scriptSha256: seal(scriptBytes),
    assets: [...assets].map(([name, asset]) => ({ name, length: asset.body.length, sha256: seal(asset.body) })),
  }));
  for (const width of [820, 1440]) {
    const height = 900;
    const narrow = width === 820;
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, locale: "zh-CN", timezoneId: "UTC",
      reducedMotion: "reduce", serviceWorkers: "block", acceptDownloads: false,
    });
    try {
      const blocked = [];
      const responseKinds = new Set(["document", "script", "stylesheet", "font", "image"]);
      await context.routeWebSocket("**/*", (socket) => { blocked.push("ws"); void socket.close(); });
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const asset = assets.get(url.pathname);
        if (url.origin !== ORIGIN || url.search || !asset || request.method() !== "GET" ||
            !responseKinds.has(request.resourceType())) {
          blocked.push(request.resourceType());
          await route.abort();
          return;
        }
        await route.fulfill({ status: 200, contentType: asset.type, body: asset.body,
          headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
      });
      context.on("serviceworker", () => blocked.push("serviceworker"));
      await context.addInitScript(installProbe);
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(String(error)));
      page.on("worker", () => blocked.push("worker"));
      page.on("popup", () => blocked.push("popup"));
      page.on("download", (download) => { blocked.push("download"); void download.cancel().catch(() => {}); });
      await page.clock.setFixedTime(new Date("2026-12-14T09:00:00Z"));
      await page.goto(ORIGIN + ENTRY);
      await page.waitForFunction(() => window.focusProbe?.ready === true);
      await settle(page);
      const opener = page.locator(".sidebar-footer-all-sessions");
      const panel = page.locator("metre-all-sessions-board");
      const closer = panel.getByRole("button", { name: "收起全部会话", exact: true });
      const handle = await opener.elementHandle();
      assert.ok(handle);
      const take = async (phase) => {
        const file = ["metre-sessions-close", fixed ? "B" : "A", width, phase].join("-") + ".png";
        const png = await page.screenshot({ animations: "disabled", caret: "hide" });
        assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        assert.ok(png.length < 5_000_000);
        assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
        images.push({ file, png, width, height });
      };
      const openTabs = await tabTo(page, opener);
      const before = await handle.evaluate(visibility);
      assert.ok(before.same && before.sidebarOpen && before.visible && before.focused);
      assert.equal(before.cssNarrow, narrow);
      assert.equal(before.mode, narrow ? "overlay" : "dock");
      assert.equal(before.workbenchOpen, false);
      assert.equal(await opener.getAttribute("aria-pressed"), "false");
      await take("footer-focused");
      await page.keyboard.press("Enter");
      await closer.waitFor({ state: "visible" });
      await settle(page);
      assert.equal(await opener.getAttribute("aria-pressed"), "true");
      assert.equal(await panel.locator(".row-title").innerText(), synthetic.label);
      const during = await handle.evaluate(visibility);
      assert.ok(during.same && during.sidebarOpen && during.workbenchOpen);
      assert.equal(during.sidebarDisplay === "none", narrow);
      assert.equal(during.visible, !narrow);
      if (narrow) assert.deepEqual(during.box, [0, 0, 0, 0]);
      const closeTabs = await tabTo(page, closer);
      assert.equal(await focused(closer), true);
      await take("close-focused");
      await page.keyboard.press(narrow ? "Space" : "Enter");
      await panel.waitFor({ state: "detached" });
      await settle(page);
      assert.equal(await opener.getAttribute("aria-pressed"), "false");
      const after = await handle.evaluate(visibility);
      assert.ok(after.same && after.sidebarOpen && !after.workbenchOpen && after.visible);
      assert.notEqual(after.sidebarDisplay, "none");
      assert.equal(after.focused, fixed, "only B may restore focus to the same visible footer");
      const probe = await page.evaluate(() => window.focusProbe);
      assert.ok(probe.keys.every(({ trusted }) => trusted));
      assert.equal(probe.keys.filter(({ key }) => key === "Tab").length, openTabs + closeTabs);
      assert.deepEqual(probe.keys.filter(({ target, key }) => target !== "other" && key !== "Tab"), [
        { key: "Enter", trusted: true, target: "footer" },
        { key: narrow ? " " : "Enter", trusted: true, target: "close" },
      ]);
      assert.deepEqual(probe.clicks, [
        { detail: 0, trusted: true, target: "footer" },
        { detail: 0, trusted: true, target: "close" },
      ]);
      assert.equal(probe.closes, 1);
      assert.deepEqual([probe.io, probe.intents, blocked, pageErrors], [[], [], [], []]);
      await take("closed");
      console.log("METRE_ALL_SESSIONS_KEYS=" + JSON.stringify({
        width, height, before, during, after, openTabs, closeTabs, keys: probe.keys,
        clicks: probe.clicks, closes: 1, applicationIO: 0, sessionIntents: 0, blocked: 0, pageErrors: 0,
      }));
    } finally {
      await context.close();
    }
  }
  assert.equal(images.length, 6);
  await mkdir(out, { mode: 0o700 });
  assert.equal(await realpath(out), out);
  for (const { file, png, width, height } of images) {
    await writeFile(resolve(out, file), png, { flag: "wx" });
    console.log("METRE_ALL_SESSIONS_PNG=" + JSON.stringify({ file, width, height, sha256: seal(png) }));
  }
} finally {
  if (browser) await browser.close();
  await rm(work, { recursive: true, force: true });
}
