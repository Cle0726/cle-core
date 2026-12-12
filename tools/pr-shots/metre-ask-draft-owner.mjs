#!/usr/bin/env node
// Hosted A/B: real approval modal, synthetic unanswered questions only; no gateway or actions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-ask-draft-owner.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "bd3054481dfb3f0e6bfdb6162796a7ace003523f";
const candidate = "d6c65d36646cbb329d2cfe6f917014cd3e7e4ae3";
const product = {
  "apps/metre-web/src/components/approval/metre-approval-modal.test.ts": "ebdc803994434bd84466b3f670fe414af0e7869d",
  "apps/metre-web/src/components/approval/metre-approval-modal.ts": "b638d3e186e6b422b7ae0a98c26cfe93648c28d9",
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
const scenario = "/metre/?scenario=mw-approval-queue&theme=day";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const question = "本次界面核对选哪种颜色？";
const draft = "unsent blue draft";
const firstThread = "agent:fixture:first";
const firstId = "fixture-q1";
const marks = [];
const prevented = [];

async function project(modal, threadId, requestId) {
  return modal.evaluate(async (host, args) => {
    if (host.controller !== null) throw new Error("the fixture must have no controller");
    if (!host.shadowRoot.querySelector("dialog").open) throw new Error("expected the native dialog");
    host.queue = {
      primary: {
        id: args.requestId, threadId: args.threadId, source: "user_question", state: "pending",
        createdAt: 1, expiresAt: null, resolvedAt: null, resolution: null, isDescendant: false,
        payload: { question: args.question, options: ["蓝色", "绿色"] },
      },
      queued: [],
    };
    await host.updateComplete;
    await host.shadowRoot.querySelector("metre-ask-card").updateComplete;
  }, { threadId, requestId, question });
}

async function observe(modal) {
  return modal.evaluate(async (host) => {
    const card = host.shadowRoot.querySelector("metre-ask-card");
    await card.updateComplete;
    const input = card.shadowRoot.querySelector("input.ask-card__freetext-input");
    const submit = card.shadowRoot.querySelector("button.ask-card__btn--primary");
    return {
      requestId: host.queue.primary.id, threadId: host.queue.primary.threadId,
      text: card.shadowRoot.querySelector(".ask-card__question").textContent.trim(),
      options: [...card.shadowRoot.querySelectorAll(".ask-card__option")].map((b) => b.textContent.trim()),
      draft: input.value, disabled: submit.disabled, sameInput: input === window.__askProofInput,
      focused: card.shadowRoot.activeElement === input, modal: host.shadowRoot.querySelector("dialog").matches(":modal"),
      noController: host.controller === null, ...window.__askProofEvents,
    };
  });
}

const browser = await chromium.launch({ headless: true });
try {
  for (const [test, nextThread, nextId] of [
    ["different-request", firstThread, "fixture-q2"],
    ["different-thread", "agent:fixture:second", firstId],
  ]) {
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
      const modal = page.locator("metre-app").locator("metre-approval-modal");
      await modal.locator("dialog").waitFor({ state: "visible" });
      await modal.evaluate((host) => {
        window.__askProofEvents = { answers: 0, skips: 0, clicks: 0, trustedInputs: 0 };
        for (const [name, field] of [["ask-answer", "answers"], ["ask-skip", "skips"]]) {
          host.addEventListener(name, () => { window.__askProofEvents[field]++; }, true);
        }
        host.addEventListener("click", () => { window.__askProofEvents.clicks++; }, true);
        host.addEventListener("input", (ev) => {
          if (ev.isTrusted && ev.composedPath()[0] instanceof HTMLInputElement) {
            window.__askProofEvents.trustedInputs++;
          }
        }, true);
      });
      const input = modal.locator("metre-ask-card").locator("input.ask-card__freetext-input");
      await project(modal, firstThread, firstId);
      await input.evaluate((el) => { window.__askProofInput = el; });
      await input.focus();
      await page.keyboard.type(draft);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      async function checkpoint(stage, thread, id, expectedDraft, disabled, sameInput) {
        const v = await observe(modal);
        assert.equal(v.threadId, thread);
        assert.equal(v.requestId, id);
        assert.equal(v.text, question);
        assert.deepEqual(v.options, ["蓝色", "绿色"]);
        assert.equal(v.draft, expectedDraft);
        assert.equal(v.disabled, disabled);
        assert.equal(v.sameInput, sameInput);
        if (sameInput) assert.equal(v.focused, true);
        assert.equal(v.modal, true);
        assert.equal(v.noController, true);
        assert.deepEqual([v.clicks, v.answers, v.skips], [0, 0, 0]);
        assert.equal(v.trustedInputs, draft.length);
        marks.push({ test, stage, ...v });
        await page.screenshot({ path: path.join(out, phase + "-ask-draft-" + test + "-" + stage + "-1440.png") });
      }
      await checkpoint("typed", firstThread, firstId, draft, false, true);
      await project(modal, firstThread, firstId);
      await checkpoint("replayed", firstThread, firstId, draft, false, true);
      await project(modal, nextThread, nextId);
      const isFixed = phase === "candidate";
      await checkpoint("replaced", nextThread, nextId, isFixed ? "" : draft, isFixed, !isFixed);
      assert.deepEqual(faults, []);
    } finally {
      await ctx.close();
    }
  }
  assert.equal(marks.length, 6);
  assert.deepEqual(prevented, []);
  console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase,
    chromium: browser.version(), mode: "stock scenario; loopback static app only; no controller", marks, prevented }));
} finally {
  await browser.close();
}
