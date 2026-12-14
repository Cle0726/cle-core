#!/usr/bin/env node
// Hosted visual A/B for #805 comment 7686653338. Builds the normal Metre bundle
// and mounts its ordinary disconnected shell with two inert runtime errors.
// Trusted clicks reach the same real Lit card. Only its injected adapter can
// receive the two known fixture strings; Navigator's native clipboard is absent.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-error-card-copy-owner.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = {
  sha: "66ca8193d004a8f3385069c3ea9dc795eb77ecb1",
  tree: "8ab6426f6431fb41413dc381ae814a93c9e4ebff",
};
// Rebind only this record from the reviewed candidate. Example shape:
// { sha, tree, parents: [previousCandidate, baseline.sha], files: { [card]: blob, [cardTest]: blob } }
const candidate = {
  "sha": "5430cf046a57dbb9ffde7c192fc34cda4ec8d9c3",
  "tree": "c92dbf6ffb3c97fa02da567554821795a305c41e",
  "parents": [
    "61ef9de12110f0fcca8bf80901e0280f423e9a8a",
    "66ca8193d004a8f3385069c3ea9dc795eb77ecb1"
  ],
  "files": {
    "apps/metre-web/src/components/error-boundary/metre-error-card.test.ts": "9ca8f9ae7e8553abbe78687c09b3597f55fd4583",
    "apps/metre-web/src/components/error-boundary/metre-error-card.ts": "0bcdd5e7ce95f128fdc670835b921d1c44e8c087"
  }
};
const card = "apps/metre-web/src/components/error-boundary/metre-error-card.ts";
const cardTest = "apps/metre-web/src/components/error-boundary/metre-error-card.test.ts";
const mapper = "apps/metre-web/src/components/error-boundary/error-zh-mapper.ts";
const host = "apps/metre-web/src/components/metre-app.ts";
const hex = /^[a-f0-9]{40}$/;

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.RUNNER_OS, "Linux");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(dispatch.inputs?.script, script);
assert.equal(dispatch.inputs?.mode, "bare");
const app = dispatch.inputs?.sha;
const helper = process.env.GITHUB_SHA;
assert.ok(app === baseline.sha || (candidate !== null && app === candidate.sha), "use reviewed exact app pins only");
assert.match(helper ?? "", hex);
const phase = app === baseline.sha ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const names = (a, b) => git("diff", "--name-only", "--no-renames", a, b).split("\n");
assert.equal(git("rev-parse", "HEAD"), app);
assert.equal(git("rev-parse", baseline.sha + "^{tree}"), baseline.tree);
assert.equal(git("rev-list", "--parents", "-n", "1", helper), [helper, baseline.sha].join(" "));
assert.deepEqual(names(baseline.sha, helper), [script]);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.match(candidate.sha, hex);
  assert.match(candidate.tree, hex);
  assert.equal(git("rev-parse", app + "^{tree}"), candidate.tree);
  assert.equal(candidate.parents.length, 2);
  assert.equal(candidate.parents[1], baseline.sha);
  assert.equal(git("rev-list", "--parents", "-n", "1", app), [app, ...candidate.parents].join(" "));
  const changed = names(baseline.sha, app).toSorted();
  assert.deepEqual(changed, Object.keys(candidate.files).toSorted());
  assert.ok(changed.includes(card) && changed.every((p) => p === card || p === cardTest));
  for (const [file, blob] of Object.entries(candidate.files)) {
    assert.match(blob, hex);
    assert.equal(git("ls-tree", app, "--", file), "100644 blob " + blob + "\t" + file);
  }
}
const blobs = Object.fromEntries([card, mapper, host].map((file) => {
  const blob = git("rev-parse", app + ":" + file);
  assert.equal(git("hash-object", "--no-filters", file), blob);
  return [file, blob];
}));
for (const file of [mapper, host]) assert.equal(blobs[file], git("rev-parse", baseline.sha + ":" + file));

const at = process.argv.indexOf("--out");
assert.ok(at >= 0 && process.argv[at + 1], "missing --out");
const out = path.resolve(process.argv[at + 1]);
fs.mkdirSync(out, { recursive: true });
const dist = path.join(root, "dist", "metre-web");
const childEnv = Object.fromEntries(
  ["PATH", "HOME", "RUNNER_TEMP", "TMPDIR", "LANG", "LC_ALL", "CI", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter((key) => process.env[key] !== undefined)
    .map((key) => [key, process.env[key]]),
);
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(root, "apps", "metre-web"), stdio: "inherit", env: childEnv },
);
assert.ok(fs.statSync(path.join(dist, "index.html")).isFile());
const distPhysical = fs.realpathSync(dist);
const origin = "http://127.0.0.1:48295"; // Virtual origin: no listener, every response route-fulfilled.
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "img-src 'self' data:", "connect-src 'none'",
  "base-uri 'none'", "frame-src 'none'", "object-src 'none'", "form-action 'none'",
].join("; ");
const fixture = [
  { code: 408, message: "演示甲：等待响应", category: "network-timeout", title: "网络请求超时" },
  { code: 429, message: "演示乙：暂缓处理", category: "rate-limited", title: "请求过于频繁" },
];
const copyPayloads = fixture.map(({ category, message }) => "诊断编号：" + category + "\n" + message);
const idle = "复制诊断编号";
const copied = "已复制";
const records = [];
const browser = await chromium.launch({ headless: true, env: childEnv });

try {
  for (const width of [390, 820]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 860 }, deviceScaleFactor: 1, colorScheme: "light",
      locale: "zh-CN", reducedMotion: "reduce", serviceWorkers: "block",
      acceptDownloads: false, permissions: [],
    });
    const denied = [], sockets = [], errors = [], downloads = [], routes = [];
    try {
      await ctx.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (req.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/")) {
          const file = path.resolve(dist, decodeURIComponent(url.pathname.slice(7)) || "index.html");
          const extension = path.extname(file);
          if (file.startsWith(dist + path.sep) && Object.hasOwn(mime, extension) &&
              fs.existsSync(file) && fs.statSync(file).isFile() &&
              fs.realpathSync(file).startsWith(distPhysical + path.sep)) {
            routes.push(url.pathname);
            await route.fulfill({
              path: file,
              contentType: mime[extension],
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
      await ctx.addInitScript((expected) => {
        const proof = window.__errorCardCopyProof = {
          held: [], denied: [], clicks: [], submits: [], hostEvents: [], expected,
        };
        const deny = (kind) => () => {
          proof.denied.push(kind);
          throw Error("fixture blocked " + kind);
        };
        // Shadow the native getter without reading it or supplying an adapter on Navigator.
        Object.defineProperty(Navigator.prototype, "clipboard", {
          value: undefined, configurable: false, writable: false,
        });
        Object.defineProperty(Document.prototype, "execCommand", { value: deny("execCommand") });
        Object.defineProperty(Navigator.prototype, "sendBeacon", { value: deny("sendBeacon") });
        document.addEventListener("submit", (event) => {
          event.preventDefault();
          proof.submits.push("submit");
        }, true);
        proof.clipboard = Object.freeze({
          writeText(value) {
            if (value !== expected[proof.held.length]) return deny("unexpected copy payload")();
            return new Promise((resolve) => proof.held.push({ value, resolve, settled: false }));
          },
        });
      }, copyPayloads);
      const page = await ctx.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      page.on("download", () => downloads.push("attempt"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      await page.evaluate(async (sample) => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) throw Error("expected offline bootstrap");
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const p = window.__errorCardCopyProof;
        const shell = document.createElement("metre-app");
        const key = "agent:fixture:error-copy";
        const model = {
          sessions: [{ key, label: "合成会话" }], selectedKey: key, connection: "disconnected",
        };
        const errors = sample.map(({ code, message }) => Object.freeze({ code, message }));
        shell.model = { ...model, runtimeError: errors[0] };
        document.body.append(shell);
        await shell.updateComplete;
        const current = () => shell.shadowRoot?.querySelector(".live-error-banner metre-error-card");
        const card = current();
        if (!shell.shadowRoot?.querySelector(".live-shell") || !card ||
            shell.scenarioSnapshot || shell.model.rpc || card.clipboard !== null) {
          throw Error("expected disconnected real shell and no default clipboard");
        }
        card.clipboard = p.clipboard;
        await card.updateComplete;
        p.shell = shell;
        p.card = card;
        p.assertOwner = () => {
          if (document.querySelector("metre-app") !== shell || !card.isConnected || current() !== card ||
              card.clipboard !== p.clipboard || shell.model.rpc) throw Error("card owner changed");
        };
        for (const type of ["metre-error-retry", "metre-error-home", "metre-error-dismiss", "metre-new-session"]) {
          shell.addEventListener(type, () => p.hostEvents.push(type), { capture: true });
        }
        p.replace = async (index) => {
          shell.model = { ...model, runtimeError: errors[index] };
          await shell.updateComplete;
          await card.updateComplete;
          p.assertOwner();
          if (card.error !== errors[index]) throw Error("runtime error not replaced");
        };
        p.rememberButton = () => {
          const button = card.shadowRoot?.querySelector(".error-card__details button");
          if (!button) throw Error("missing exact diagnostic-copy button");
          p.button = button;
          button.addEventListener("click", (event) => {
            if (!event.isTrusted || event.detail !== 1) throw Error("expected trusted pointer click");
            p.clicks.push(card.error?.code);
          }, { capture: true });
        };
        p.settle = async (index) => {
          const row = p.held[index];
          if (!row || row.settled) throw Error("invalid held fixture copy");
          row.settled = true;
          row.resolve();
          // Drain the promise and Lit update before sampling the new real label.
          await new Promise((resolve) => setTimeout(resolve, 0));
          await card.updateComplete;
          p.assertOwner();
        };
      }, fixture);
      // A 390px/820px shell opens its normal sidebar drawer. Close it using the
      // same visible action a person needs before clicking on the underlying card.
      const layout = page.locator("metre-app metre-live-layout.live-shell");
      const drawer = layout.locator(".stack-sidebar");
      const toggle = layout.locator("metre-topbar").getByRole("button", { name: "切换侧边栏", exact: true });
      await layout.locator('.shell[data-split-mode="overlay"]').waitFor({ state: "visible" });
      assert.equal(await drawer.count(), 1);
      assert.ok(await drawer.isVisible(), "expected the initial open sidebar");
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      await toggle.evaluate((button) => button.addEventListener("click", (event) => {
        window.__errorCardCopyProof.drawerClick = [event.isTrusted, event.detail];
      }, { once: true, capture: true }));
      await toggle.click();
      await drawer.waitFor({ state: "hidden" });
      assert.equal(await drawer.count(), 1);
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.deepEqual(await page.evaluate(() => window.__errorCardCopyProof.drawerClick), [true, 1]);
      console.log("ERROR_CARD_DRAWER_CLOSED=" + JSON.stringify({ width, app, phase, trusted: true }));
      const rootCard = page.locator("metre-app .live-error-banner metre-error-card");
      assert.equal(await rootCard.count(), 1);
      await rootCard.getByRole("button", { name: "显示详情", exact: true }).click();
      await page.evaluate(() => window.__errorCardCopyProof.rememberButton());
      const copyButton = rootCard.locator(".error-card__details button");
      const sample = () => page.evaluate(() => {
        const p = window.__errorCardCopyProof;
        p.assertOwner();
        const shadow = p.card.shadowRoot;
        const feedback = shadow?.querySelector(".error-card__details button");
        if (feedback !== p.button) throw Error("copy button was replaced or details collapsed");
        const text = (selector) => shadow.querySelector(selector)?.textContent?.trim();
        return {
          code: p.card.error?.code, category: shadow.querySelector(".error-card")?.dataset.category,
          title: text(".error-card__title"), diagnostic: text(".error-card__diagnostic"),
          detail: text(".error-card__detail-text"), feedback: feedback.textContent.trim(),
          writes: p.held.map(({ value, settled }) => [value, settled]), clicks: p.clicks.slice(),
        };
      });
      const snapshot = async (step, index, label, writes, clicks, png = true) => {
        const { code, category, title, message } = fixture[index];
        const observed = await sample();
        assert.deepEqual(observed, {
          code, category, title, diagnostic: "诊断编号：" + category, detail: message,
          feedback: label, writes, clicks,
        }, width + "-" + phase + "-" + step);
        const record = { width, step, observed };
        if (png) {
          const basename = width + "-" + phase + "-" + step + ".png";
          const file = path.join(out, basename);
          await rootCard.screenshot({ path: file, animations: "disabled" });
          assert.deepEqual(await sample(), observed, "state changed during capture");
          record.png = basename;
          record.sha256 = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
        }
        records.push(record);
      };
      await snapshot("a-initial", 0, idle, [], [], false);
      await copyButton.click();
      await snapshot("a-held", 0, idle, [[copyPayloads[0], false]], [408]);
      await page.evaluate(() => window.__errorCardCopyProof.replace(1));
      await snapshot("b-before-a-settles", 1, idle, [[copyPayloads[0], false]], [408]);
      await page.evaluate(() => window.__errorCardCopyProof.settle(0));
      await snapshot("b-after-a-settles", 1, phase === "baseline" ? copied : idle, [[copyPayloads[0], true]], [408]);
      await copyButton.click();
      const queued = await sample();
      assert.deepEqual(queued.writes, [[copyPayloads[0], true], [copyPayloads[1], false]]);
      assert.deepEqual(queued.clicks, [408, 429]);
      await page.evaluate(() => window.__errorCardCopyProof.settle(1));
      await snapshot("b-own-copy-resolves", 1, copied, [[copyPayloads[0], true], [copyPayloads[1], true]], [408, 429]);
      const audit = await page.evaluate(() => {
        const { denied, submits, hostEvents } = window.__errorCardCopyProof;
        return { denied, submits, hostEvents };
      });
      assert.deepEqual([audit.denied, audit.submits, audit.hostEvents, denied, sockets, errors, downloads],
        [[], [], [], [], [], [], []]);
      assert.ok(routes.includes("/metre/") && routes.some((url) => url.endsWith(".js")));
      records.push({ width, audit, denied, sockets, errors, downloads, staticRoutes: routes.toSorted() });
    } finally {
      await ctx.close();
    }
  }
  const receipt = {
    app, blobs, helper, helperBlob, phase, chromium: browser.version(), records,
    scope: "Ordinary Metre error card in its disconnected shell, hosted Chromium, two simulated inputs; zero real clipboard, gateway, submit, or user data.",
  };
  fs.writeFileSync(path.join(out, "error-card-copy-proof.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("ERROR_CARD_COPY_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
