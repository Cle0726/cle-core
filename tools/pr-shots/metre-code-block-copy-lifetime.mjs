#!/usr/bin/env node
// Hosted A/B: normal timeline code-copy feedback. The only clipboard implementation is a held in-memory stub.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-code-block-copy-lifetime.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "6b8b5767449e1796cd762cb459e7edeb38dac9a1";
const candidate = "750c405c267ee5853f6f143df2142dd221a68b01";
const previousCandidate = "67158d78def1fc1fc5c0945e5570f590cabb0eb3";
const previousHelper = "c3ef05df1eb9055429e0cc268ffd72998c9f9df4";
const product = {
  "apps/metre-web/src/components/code-block/metre-code-block.test.ts": "3642de8cec023f47022aa75980cc9f1e5db3a8fb",
  "apps/metre-web/src/components/code-block/metre-code-block.ts": "a81309074ced8aad6cd0d06c98fb2546bcdbe90e",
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
assert.equal(git("rev-parse", baseline + "^{tree}"), "6a1d15d33cb05a01589fd0946573aa5d14b3393d");
assert.equal(git("rev-list", "--parents", "-n", "1", helper), [helper, previousHelper, baseline].join(" "));
assert.equal(git("diff", "--name-only", "--no-renames", baseline, helper), script);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.equal(git("rev-parse", appPin + "^{tree}"), "8f25e674289877156c29d9a1a6e090cc4e605f30");
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), [appPin, previousCandidate, baseline].join(" "));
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
const origin = "http://127.0.0.1:48295";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const fixed = phase === "candidate";
const records = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [820, 1440]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: "light",
      locale: "zh-CN", reducedMotion: "reduce", serviceWorkers: "block", permissions: [],
      acceptDownloads: false,
    });
    try {
      const blocked = [], sockets = [], errors = [], writes = [];
      await ctx.route("**/*", async (r) => {
        const req = r.request(), u = new URL(req.url());
        if (req.method() === "GET" && u.origin === origin && u.pathname.startsWith("/metre/")) {
          const f = path.resolve(dist, decodeURIComponent(u.pathname.slice(7)) || "index.html");
          const ext = path.extname(f);
          if (f.startsWith(dist + path.sep) && Object.hasOwn(mime, ext) &&
              fs.existsSync(f) && fs.statSync(f).isFile() &&
              fs.realpathSync(f).startsWith(fs.realpathSync(dist) + path.sep)) {
            await r.fulfill({ path: f, contentType: mime[ext] }); return;
          }
        }
        if (req.method() === "GET" && u.origin === origin && u.pathname === "/favicon.ico") {
          await r.fulfill({ status: 204 }); return;
        }
        blocked.push({ method: req.method(), path: u.pathname });
        await r.abort("blockedbyclient");
      });
      await ctx.routeWebSocket("**", async (ws) => {
        sockets.push("attempt"); await ws.close({ code: 1008, reason: "no gateway" });
      });
      await ctx.addInitScript(() => {
        // Replace before any application JS runs. Do not inspect or call the native clipboard.
        const p = window.__copyProof = { held: [], denied: [], clicks: [] };
        const forbidden = (kind) => () => {
          p.denied.push(kind);
          throw Error("blocked non-synthetic clipboard operation");
        };
        const adapter = Object.freeze({
          writeText(text) {
            if (typeof text !== "string" || !/^sample-[1-4]-[ab]$/.test(text)) {
              p.denied.push("unexpected write"); throw Error("non-fixture write");
            }
            return new Promise((resolve, reject) => p.held.push({ text, resolve, reject, settled: false }));
          },
          read: forbidden("read"), readText: forbidden("readText"),
        });
        p.adapter = adapter;
        Object.defineProperty(Navigator.prototype, "clipboard", { value: adapter, configurable: false });
        Object.defineProperty(Document.prototype, "execCommand", { value: forbidden("execCommand") });
      });
      const page = await ctx.newPage();
      page.on("pageerror", e => errors.push(String(e)));
      page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
      page.on("download", () => writes.push("download"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      await page.evaluate(async () => {
        const old = document.querySelector("metre-app");
        if (!old?.scenarioSnapshot) throw Error("missing stock offline bootstrap");
        old.remove(); history.replaceState(null, "", "/metre/");
        const p = window.__copyProof, key = "agent:fixture:copystate";
        const host = document.createElement("metre-app");
        host.model = { sessions: [{ key, label: "合成对话" }], selectedKey: key, connection: "disconnected" };
        document.body.append(host); await host.updateComplete;
        if (!host.shadowRoot.querySelector(".live-shell") || host.scenarioSnapshot || host.model.rpc)
          throw Error("expected ordinary disconnected shell without RPC");
        const timeline = host.shadowRoot.querySelector("metre-timeline");
        if (!timeline || timeline.sessionKey !== key) throw Error("no ordinary selected timeline");
        p.values = ["a", "a", "a", "a"];
        p.refresh = async () => {
          timeline.items = p.values.map((v, i) => {
            const seq = i + 1, kind = "command_output.delta";
            return { type: "event", threadId: key, id: "event-" + seq, sequence: seq, kind,
              envelope: { threadId: key, sequence: seq, kind, payload: { code: "sample-" + seq + "-" + v, language: "text" } } };
          });
          await timeline.updateComplete;
          const rows = Array.from(timeline.shadowRoot.querySelectorAll("metre-turn-item"));
          if (rows.length !== 4) throw Error("missing normal turn rows");
          for (const row of rows) await row.updateComplete;
          const blocks = rows.map(row => row.shadowRoot.querySelector("metre-code-block"));
          for (const b of blocks) { if (!b || b.clipboard !== p.adapter) throw Error("not mocked"); await b.updateComplete; }
          if (p.blocks && blocks.some((b, i) => b !== p.blocks[i] || rows[i] !== p.rows[i])) throw Error("row identity changed");
          p.rows = rows; p.blocks = blocks;
        };
        await p.refresh();
        const buttons = p.blocks.map(b => b.shadowRoot.querySelector("button[data-copy-state]"));
        buttons.forEach((button, i) => button.addEventListener("click", e => {
          if (!e.isTrusted || e.detail !== 1) throw Error("synthetic click");
          p.clicks.push(i);
        }, { capture: true }));
        p.buttons = buttons;
        p.settle = async (index, ok) => {
          const h = p.held[index];
          if (!h || h.settled) throw Error("invalid held write");
          h.settled = true; if (ok) h.resolve(); else h.reject(new Error("fixture write failed"));
          // Wait a fresh event-loop turn: writeText -> writeToClipboard -> copy handler -> Lit.
          await new Promise(resolve => setTimeout(resolve, 0));
          await Promise.all(p.blocks.map(b => b.updateComplete));
        };
        p.remount = () => {
          if (timeline.isConnected || !p.after?.parent) throw Error("wrong detached owner");
          p.after.parent.insertBefore(timeline, p.after.next);
          if (!timeline.isConnected || host.shadowRoot.querySelector("metre-timeline") !== timeline) throw Error("wrong reattached timeline");
          if (p.blocks.some((b, i) => !b.isConnected || b.shadowRoot.querySelector("button[data-copy-state]") !== buttons[i])) throw Error("button identity lost");
        };
        p.detach = () => {
          p.after = { parent: timeline.parentNode, next: timeline.nextSibling };
          timeline.remove();
          if (p.blocks.some(b => b.isConnected)) throw Error("not detached");
        };
      });
      const blocks = page.locator("metre-app metre-timeline metre-turn-item metre-code-block");
      assert.equal(await blocks.count(), 4);
      const click = async (i, version) => {
        if (version === "b") await page.evaluate(async (n) => {
          const p = window.__copyProof; p.values[n] = "b"; await p.refresh();
        }, i);
        const before = await page.evaluate(() => window.__copyProof.held.length);
        await blocks.nth(i).locator("button[data-copy-state]").click();
        assert.deepEqual(await page.evaluate(() => {
          const p = window.__copyProof;
          return [p.held.length, p.held.at(-1)?.text, p.clicks.at(-1), p.clicks.length];
        }), [before + 1, "sample-" + (i + 1) + "-" + version, i, before + 1]);
        return before;
      };
      const settle = (id, success) => page.evaluate(([n, ok]) => window.__copyProof.settle(n, ok), [id, success]);
      const snapshot = async (i, step, want, image = true) => {
        const labels = { idle: "复制", copied: "已复制", error: "复制失败" };
        const sample = async () => page.evaluate(n => {
          const p = window.__copyProof, b = p.blocks[n], row = p.rows[n], button = p.buttons[n];
          if (!b.isConnected || !row.isConnected || row.shadowRoot.querySelector("metre-code-block") !== b ||
              b.shadowRoot.querySelector("button[data-copy-state]") !== button || b.clipboard !== p.adapter)
            throw Error("unexpected ownership at observation");
          return [row.item.kind, b.code, button.dataset.copyState, button.textContent.trim()];
        }, i);
        const observed = await sample();
        assert.equal(observed[0], "command_output.delta");
        assert.equal(observed[2], want); assert.equal(observed[3], labels[want]);
        const record = { width, step, observed };
        if (image) {
          const basename = width + "-" + step + ".png", file = path.join(out, basename);
          await blocks.nth(i).screenshot({ path: file, animations: "disabled" });
          assert.deepEqual(await sample(), observed, "feedback expired during capture");
          record.png = basename; record.sha256 = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
        }
        records.push(record);
      };
      for (const [i, success] of [[0, true], [1, false]]) {
        const old = await click(i, "a"), latest = await click(i, "b");
        await settle(latest, success);
        const state = success ? "copied" : "error", prior = success ? "error" : "copied";
        await snapshot(i, "latest-" + state, state, false);
        await settle(old, !success);
        await snapshot(i, "after-stale-" + prior, fixed ? state : prior);
      }
      // Old promise settles while the very same timeline and its same descendants are detached.
      const detached = await click(2, "a");
      await page.evaluate(() => window.__copyProof.detach());
      await settle(detached, true);
      await page.evaluate(async () => {
        const p = window.__copyProof; p.remount(); await Promise.all(p.blocks.map(b => b.updateComplete));
      });
      await snapshot(2, "resolved-while-detached", fixed ? "idle" : "copied");
      // A fresh request after reattachment also owns its feedback if the old one settles later.
      const reconnect = await click(3, "a");
      await page.evaluate(async () => {
        const p = window.__copyProof; p.detach(); p.remount(); await Promise.all(p.blocks.map(b => b.updateComplete));
      });
      const fresh = await click(3, "b"); await settle(fresh, true);
      await snapshot(3, "new-mount-copy", "copied", false);
      await settle(reconnect, false);
      await snapshot(3, "old-mount-failure-arrives", fixed ? "copied" : "error");
      const audit = await page.evaluate(() => {
        const p = window.__copyProof;
        return { inputs: p.clicks, writes: p.held.map(h => [h.text, h.settled]), denied: p.denied };
      });
      assert.deepEqual(audit.inputs, [0,0,1,1,2,3,3]);
      assert.deepEqual(audit.writes, ["1-a","1-b","2-a","2-b","3-a","4-a","4-b"].map(s => ["sample-" + s, true]));
      assert.deepEqual([audit.denied, blocked, sockets, errors, writes], [[], [], [], [], []]);
      records.push({ width, audit, blocked, sockets, errors, downloads: writes });
    } finally { await ctx.close(); }
  }
  const receipt = {
    app: appPin, helper, helperBlob, phase, chromium: browser.version(), records,
    scope: "Hosted production timeline/command-output stub-input presentation; no native clipboard, no real user data, no gateway."
  };
  fs.writeFileSync(path.join(out, "copy-feedback-proof.json"), JSON.stringify(receipt, null, 2));
  console.log("CODE_COPY_RECEIPT=" + JSON.stringify(receipt));
} finally { await browser.close(); }
