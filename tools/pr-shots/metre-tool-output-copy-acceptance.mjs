#!/usr/bin/env node
// Hosted A/B only: truthfully test the real tool-result Copy button with an in-memory clipboard.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-tool-output-copy-acceptance.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const previousHelper = "1b2e53b5e8b9340994fe083fe705cd30382c1de7";
const verifiedHelper = "5d19babe146c9469a8c2456b979dd7bf487f44e9";
const previousProduct = "8969eeacf91933c4daf8875820b35006620cfd06";
const candidate = "c5402307264632f2a62567a31a936af6e7adbe28";
const productTS = "apps/metre-web/src/components/tool-cards/metre-tool-card.ts";
const product = {
  "apps/metre-web/src/components/tool-cards/metre-tool-card.test.ts": "94c5fa75876234f4ef44a91da89f383fbea3f614",
  [productTS]: "208536b668e11647b20dc8e07db6dc635fcebbcd",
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
assert.equal(git("rev-list", "--parents", "-n", "1", previousHelper), previousHelper + " " + baseline);
assert.equal(git("rev-parse", previousHelper + ":" + script), "ad07f2f7ae44078d185b9795c3a50e1dd4f156f8");
assert.equal(git("rev-list", "--parents", "-n", "1", verifiedHelper), verifiedHelper + " " + previousHelper);
assert.equal(git("rev-parse", verifiedHelper + ":" + script), "538737bfff009498e6bc89e913fb436af132810b");
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + verifiedHelper);
assert.equal(git("diff", "--name-only", "--no-renames", verifiedHelper, helper), script);
assert.equal(git("diff", "--name-only", "--no-renames", previousHelper, helper), script);
assert.equal(git("diff", "--name-only", "--no-renames", baseline, helper), script);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", previousProduct), previousProduct + " " + baseline);
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + previousProduct);
  assert.equal(git("rev-parse", previousProduct + ":" + productTS), "30981eb2f63e099634373917cef0969a3f25fa0e");
  assert.equal(git("diff", "--numstat", "--no-renames", previousProduct, appPin), "6\t2\t" + productTS);
  const before = git("show", previousProduct + ":" + productTS);
  const bracesOnly = before
    .replace("if (!this.dispatchEvent(new MetreToolCardCopyEvent(redacted))) return;",
      "if (!this.dispatchEvent(new MetreToolCardCopyEvent(redacted))) {\n      return;\n    }")
    .replace("if (attempt === this.copyAttempt) this.copyResult = result;",
      "if (attempt === this.copyAttempt) {\n      this.copyResult = result;\n    }");
  assert.ok(bracesOnly !== before && bracesOnly === git("show", appPin + ":" + productTS), "two braces-only hunks");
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
const origin = "http://127.0.0.1:48255";
const fixed = phase === "candidate";
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".woff2":"font/woff2",
  ".woff":"font/woff", ".svg":"image/svg+xml", ".png":"image/png", ".ico":"image/x-icon" };
const marks = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [390, 820]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1,
      locale: "zh-CN", colorScheme: "light", reducedMotion: "reduce", permissions: [], serviceWorkers: "block" });
    try {
      let forbiddenRequests = 0, sockets = 0, errors = 0, nativeFallback = 0;
      await context.route("**/*", async (route) => {
        const request = route.request(), url = new URL(request.url());
        if (request.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/")) {
          const rel = decodeURIComponent(url.pathname.slice(7)) || "index.html";
          const f = path.resolve(dist, rel), type = mime[path.extname(f)];
          if (f.startsWith(dist + path.sep) && type && fs.existsSync(f) && fs.statSync(f).isFile()) {
            await route.fulfill({ path: f, contentType: type, headers: {
              "Permissions-Policy": "clipboard-read=(), clipboard-write=()" } });
            return;
          }
        }
        if (request.method() === "GET" && url.origin === origin && url.pathname === "/favicon.ico") {
          await route.fulfill({ status: 204 }); return;
        }
        ++forbiddenRequests;
        await route.abort("blockedbyclient");
      });
      await context.routeWebSocket("**", async (ws) => {
        ++sockets; await ws.close({ code: 1008, reason: "fixture accepts no sockets" });
      });
      await context.addInitScript(() => {
        const probe = window.__copyProbe = {
          attempts: [], committed: 0, events: [], trustedClicks: [], focused: 0, hovered: 0, hostFocus: 0, hostHover: 0, fallback: 0,
          mode: "success", matches: () => false, displayed: () => false
        };
        const fake = Object.freeze({
          async writeText(value) {
            probe.attempts.push(probe.matches(value));
            if (probe.mode === "denied") throw new DOMException("Synthetic denial", "NotAllowedError");
            ++probe.committed;
          },
        });
        // Page code sees no native clipboard, and the response additionally denies clipboard permissions.
        Object.defineProperty(navigator, "clipboard", { configurable: false, writable: false, value: fake });
        const original = Document.prototype.execCommand;
        if (typeof original === "function") {
          Document.prototype.execCommand = function(cmd, ...args) {
            if (/^(copy|cut|paste)$/i.test(cmd)) { ++probe.fallback; return false; }
            return original.call(this, cmd, ...args);
          };
        }
      });
      const page = await context.newPage();
      page.on("pageerror", () => { ++errors; });
      page.on("console", (m) => { if (m.type() === "error") ++errors; });
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready === true);
      await page.evaluate(async () => {
        // Only the production turn and nested production card are mounted, without a live app, RPC or tool.
        await customElements.whenDefined("metre-turn-item");
        const p = window.__copyProbe, prev = document.querySelector("metre-app");
        if (!prev || !customElements.get("metre-tool-card")) throw new Error("production elements not registered");
        const lines = Array.from({length:499}, (_, i) => "合成输出 第 " + (i + 1) + " 行");
        // The marker is in retained line 500, below the pre's visible area. Nothing raw ever leaves this page.
        const marker = ["api", "key"].join("_") + "=" + ["FIXTURE", "ONLY", "SAMPLE"].join("");
        const shown = [...lines, marker].join("\n");
        const sanitized = [...lines, "[已脱敏]"].join("\n");
        p.matches = value => value === sanitized;
        p.displayed = value => value === shown;
        const main = document.createElement("main");
        main.style.cssText = "position:fixed;inset:0;box-sizing:border-box;padding:16px;overflow:auto;background:var(--metre-bg);color:var(--metre-text)";
        const turn = document.createElement("metre-turn-item");
        const payload = { toolName: "读取示例", status: "completed", stdout: shown + "\n未显示的尾行", stderr: "未选用的输出" };
        turn.item = { type:"event", id:"ev-1", sequence:1, threadId:"sample", kind:"tool_call",
          envelope:{ kind:"tool_call", threadId:"sample", sequence:1, payload } };
        main.append(turn); prev.replaceWith(main);
        await turn.updateComplete;
        const card = turn.shadowRoot.querySelector("metre-tool-card");
        if (!card || card.id !== "ev-1") throw new Error("real turn failed to mount the target card");
        await card.updateComplete;
        const copyTarget = e => e.composedPath()[0]?.matches?.("button.copy");
        const root = card.shadowRoot;
        // A move between controls in one shadow can be trimmed at its host: observe the real target inside.
        // Keep passive host witnesses to measure precisely why the earlier helper disagreed.
        card.addEventListener("focusin", e => { if (copyTarget(e) && e.isTrusted) ++p.hostFocus; }, true);
        card.addEventListener("pointerover", e => { if (copyTarget(e) && e.isTrusted) ++p.hostHover; }, true);
        root.addEventListener("click", e => { if (copyTarget(e)) p.trustedClicks.push(e.isTrusted && e.detail === 1); }, true);
        root.addEventListener("focusin", e => { if (copyTarget(e) && e.isTrusted) ++p.focused; }, true);
        root.addEventListener("pointerover", e => { if (copyTarget(e) && e.isTrusted) ++p.hovered; }, true);
        card.addEventListener("metre-tool-card-copy", e => {
          if (p.mode === "opt-out") e.preventDefault();
          p.events.push({ matched: p.matches(e.text), prevented: e.defaultPrevented });
        });
        if (Object.getPrototypeOf(navigator.clipboard) !== Object.prototype || document.querySelector("metre-app"))
          throw new Error("not an isolated production control with fake clipboard");
      });
      const card = page.locator("main metre-turn-item").locator("metre-tool-card");
      const header = card.locator("button.header"), copy = card.getByRole("button", { name:"复制输出", exact:true });
      async function snap(step) {
        await card.evaluate(async el => { await el.updateComplete; await new Promise(requestAnimationFrame); });
        const mark = await card.evaluate(el => {
          const root = el.shadowRoot, pre = root.querySelector("pre"), button = root.querySelector(".copy");
          const status = root.querySelector('[role="status"]'), p = window.__copyProbe;
          const fits = node => { const b = node.getBoundingClientRect();
            return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; };
          if (pre && (!p.displayed(pre.textContent) || pre.scrollTop !== 0 || pre.scrollHeight < pre.clientHeight * 10))
            throw new Error("synthetic visible/cropped output mismatch");
          const text = status?.textContent ?? "";
          if (!["","已复制","复制失败"].includes(text)) throw new Error("unrecognized feedback");
          return { attempts:[...p.attempts], committed:p.committed, events:[...p.events],
            clicks:[...p.trustedClicks], focused:p.focused, hovered:p.hovered, hostFocus:p.hostFocus, hostHover:p.hostHover,
            fallback:p.fallback, status:text, expanded:root.querySelector(".header").getAttribute("aria-expanded"),
            fits:fits(el) && (!button || fits(button)) && (!text || fits(status)),
            focusedCopy:!!button && root.activeElement === button, viewport:innerWidth };
        });
        assert.equal(mark.viewport,width);
        assert.equal(mark.fits,true);
        assert.equal(mark.fallback,0);
        assert.ok(mark.attempts.every(Boolean));
        assert.ok(mark.events.every(e=>e.matched));
        assert.ok(mark.clicks.every(Boolean));
        const name = width + "-tool-copy-" + step + ".png";
        const png = await page.screenshot({ path:path.join(out, name), animations:"disabled" });
        const sha256 = createHash("sha256").update(png).digest("hex");
        const record = {width,step,...mark,name,bytes:png.length,sha256};
        marks.push(record);
        // Emit each sanitized checkpoint before any subsequent assertion can stop the capture.
        console.log(JSON.stringify({app:appPin,helper,helperBlob,phase,checkpoint:record}));
        return mark;
      }
      const start = await snap("closed");
      assert.equal(start.expanded,"false");
      assert.equal(await copy.count(),0);
      assert.deepEqual([start.attempts.length,start.committed,start.events.length,start.clicks.length],[0,0,0,0]);
      await header.click();
      await copy.hover();
      // In Chromium the overflowed pre can itself be a Tab stop.
      for (let i=0;i<3 && !await copy.evaluate(b => b.getRootNode().activeElement === b);i++)
        await page.keyboard.press("Tab");
      const before = await snap("focused");
      assert.equal(before.focusedCopy,true,"Tab must focus the actual Copy control");
      assert.ok(before.hovered > 0,"trusted pointerover must reach Copy inside its shadow");
      assert.ok(before.focused > 0,"trusted focusin must reach Copy inside its shadow");
      assert.deepEqual([before.attempts.length,before.committed,before.events.length,before.clicks.length],[0,0,0,0]);
      await copy.click();
      const ok = await snap("copied");
      assert.deepEqual([ok.attempts.length,ok.committed,ok.events.length,ok.clicks.length,ok.status],
        [fixed?1:0,fixed?1:0,1,1,fixed?"已复制":""]);
      assert.equal(ok.events[0].prevented,false);
      await page.evaluate(() => { window.__copyProbe.mode="opt-out"; });
      await copy.click();
      const cancel = await snap("opt-out");
      assert.deepEqual([cancel.attempts.length,cancel.committed,cancel.events.length,cancel.clicks.length,cancel.status],
        [fixed?1:0,fixed?1:0,2,2,""]);
      assert.equal(cancel.events[1].prevented,fixed);
      await page.evaluate(() => { window.__copyProbe.mode="denied"; });
      await copy.click();
      const denied = await snap("denied");
      assert.deepEqual([denied.attempts.length,denied.committed,denied.events.length,denied.clicks.length,denied.status],
        [fixed?2:0,fixed?1:0,3,3,fixed?"复制失败":""]);
      await header.click();
      const end = await snap("closed-again");
      assert.equal(end.expanded,"false");
      assert.deepEqual(end.attempts,denied.attempts);
      assert.deepEqual(end.events,denied.events);
      assert.equal(end.committed,denied.committed);
      nativeFallback=end.fallback;
      assert.deepEqual([forbiddenRequests,sockets,errors,nativeFallback],[0,0,0,0]);
    } finally { await context.close(); }
  }
  console.log(JSON.stringify({app:appPin,helper,helperBlob,phase,chromium:browser.version(),marks,
    scope:"Disconnected production turn/card, synthetic payload, in-memory clipboard; no live gateway, tool or OS clipboard."}));
} finally { await browser.close(); }
