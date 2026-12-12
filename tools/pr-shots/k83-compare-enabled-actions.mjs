// Hosted-only witness: real built Metre scenario and trusted Chromium key presses.
// The only injected state is a synthetic CompareModel on the stock mounted element.
// Outside focus sentinels bracket the component; its controls/handlers are never edited.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "d0a7e3614783941d6172e267584214e6711c138e";
const candidate = "244883f4d4f9088189b458d82070fd88d29019b9";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/compare/metre-compare.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "f5132a7180e141b1ee18b41524a681e0e4723d6e" : "4ed902826f71aa79fc0e156252d15b14de60acc0");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-roving-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://compare-fixture.invalid";
const blocked = [];
const errors = [];
const evidence = [];
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml",
  ".woff2":"font/woff2", ".woff":"font/woff", ".png":"image/png", ".ico":"image/x-icon", ".json":"application/json" };
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: {width: 1440, height: 900},
    reducedMotion: "reduce", colorScheme: "light", serviceWorkers: "block" });
  // Fulfill static reads in-process; not even a localhost server is opened.
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET" && url.origin === origin && url.pathname === "/favicon.ico") {
      await route.fulfill({status: 204, body: ""});
      return;
    }
    const rel = url.pathname === "/metre/" ? "index.html" : decodeURIComponent(url.pathname.slice(7));
    const asset = path.resolve(dist, rel);
    if (req.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/") &&
        asset.startsWith(dist + path.sep) && statSync(asset, {throwIfNoEntry: false})?.isFile()) {
      await route.fulfill({status: 200, contentType: mime[path.extname(asset)] ?? "application/octet-stream",
        body: readFileSync(asset)});
      return;
    }
    blocked.push([req.method(), url.origin, url.pathname]);
    await route.abort();
  });
  await context.routeWebSocket(/.*/, (route) => {
    blocked.push(["websocket", route.url()]);
    return route.close({code: 1000, reason: "fixture is static"});
  });
  for (const [label, states] of [
    ["a-failed", ["error", "complete"]], ["b-failed", ["complete", "error"]],
    ["both-failed", ["error", "error"]], ["both-good", ["complete", "complete"]],
  ]) {
    const page = await context.newPage();
    page.on("pageerror", (err) => errors.push(String(err)));
    await page.goto(origin+"/metre/?scenario=mw-side-by-side&theme=day&viewport=1440x900",
      {waitUntil:"domcontentloaded"});
    await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
    const compare = page.locator("metre-compare");
    assert.equal(await compare.count(), 1);
    await compare.waitFor({state:"visible"});
    await compare.evaluate(async (el, terminal) => {
      const parent = el.parentElement;
      const sentinel = (side) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "Fixture boundary " + side;
        b.dataset.fixtureBoundary = side;
        b.style.cssText = "position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;";
        return b;
      };
      const before = sentinel("before"), after = sentinel("after");
      el.before(before); el.after(after);
      const log = {keys:[], decisions:[]};
      window.__rovingProof = {el, parent, before, after, log};
      el.shadowRoot.addEventListener("keydown", (e) =>
        log.keys.push({key:e.key, trusted:e.isTrusted, prevented:e.defaultPrevented}));
      el.addEventListener("compare-resolved", (e) => log.decisions.push(e.detail.resolution));
      const withStates = (states) => ({resolution:null, sides: states.map((status,i) => ({
        id:i ? "b" : "a", label:i ? "B" : "A", status,
        text: status === "complete" ? "Completed fixture answer" : "",
        ...(status === "error" ? {errorMessage:"Fixture failure"} : {}),
      }))});
      el.model = withStates(["streaming","streaming"]);
      await el.updateComplete;
      const buttons = [...el.shadowRoot.querySelectorAll(".action-bar button")];
      if (buttons.length !== 3 || buttons.some(b=>!b.disabled)) throw Error("not pending");
      before.focus();
      el.model = withStates(terminal);
      await el.updateComplete;
      if (el.parentElement !== parent || before.getRootNode().activeElement !== before ||
          !buttons.every((b,i)=>el.shadowRoot.querySelectorAll(".action-bar button")[i] === b)) {
        throw Error("unexpected rerender or focus theft during transition");
      }
    }, states);
    const inspect = () => compare.evaluate(async (mounted) => {
      const {el, before, after, parent, log} = window.__rovingProof;
      if (mounted !== el || el.parentElement !== parent) throw Error("fixture replaced");
      await el.updateComplete;
      const treeFocus = el.getRootNode().activeElement;
      const buttons = [...el.shadowRoot.querySelectorAll(".action-bar button")];
      return {active: treeFocus===before ? "before" : treeFocus===after ? "after" :
            treeFocus === el ? el.shadowRoot.activeElement?.dataset.focusTarget ?? null : null,
        tab: buttons.filter(b=>b.tabIndex===0).map(b=>b.dataset.focusTarget),
        enabled: buttons.filter(b=>!b.disabled).map(b=>b.dataset.focusTarget),
        resolution: el.model.resolution, decisions: [...log.decisions], keys:[...log.keys]};
    });
    const observe = async (stage, active, tab) => {
      const result = await inspect();
      assert.equal(result.active, active, label+" "+stage+" focus");
      assert.deepEqual(result.tab, [tab], label+" "+stage+" tab stop");
      assert.equal(result.resolution, null);
      assert.deepEqual(result.decisions, []);
      evidence.push({label,stage,...result});
    };
    const key = async (k, expectedFocus, expectedTab, handled=true) => {
      const previous = (await inspect()).keys.length;
      await page.keyboard.press(k);
      await observe(k,expectedFocus,expectedTab);
      const keys=(await inspect()).keys;
      assert.equal(keys.length,previous+1);
      assert.deepEqual(keys.at(-1),{key:k, trusted:true, prevented:handled});
    };
    const first = label === "a-failed" ? "b" : label === "both-failed" ? "discard-both":"a";
    const entry = green ? first : "a";
    assert.deepEqual((await inspect()).enabled, ["a","b","discard-both"].filter((_,i)=>i===2||states[i]==="complete"));
    await observe("settled","before",entry);
    await page.keyboard.press("Tab");
    const stranded = !green && states[0] === "error";
    await observe("native-tab",stranded ? "after" : first,entry);
    await page.screenshot({path:path.join(out,label+"-entry.png"),animations:"disabled"});
    if (stranded) {
      await page.keyboard.press("Shift+Tab");
      await observe("reverse-tab-skipped","before","a");
    } else if (label === "both-good") {
      await key("ArrowRight","b","b"); await key("ArrowRight","discard-both","discard-both");
      await key("ArrowRight","a","a"); await key("ArrowLeft","discard-both","discard-both");
    } else if (!green) { // A available, B disabled: native focus stays A; stale tab stop moves to disabled B.
      await key("ArrowRight","a","b");
      await key("End","a","b",false);
    } else {
      await key("ArrowLeft","discard-both","discard-both"); await key("ArrowRight",first,first);
      await key("End","discard-both","discard-both"); await key("Home",first,first);
      await page.keyboard.press("Tab");
      await observe("forward-exit","after",first);
      await page.keyboard.press("Shift+Tab");
      await observe("return",first,first);
    }
    await page.screenshot({path:path.join(out,label+"-navigation.png"),animations:"disabled"});
    if (label === "both-good") {
      await page.keyboard.press("Enter"); // intentional single decision on a static fixture, never an RPC
      const result=await inspect();
      assert.deepEqual(result.decisions,[{kind:"discard-both"}]);
      assert.deepEqual(result.resolution,{kind:"discard-both"});
      assert.deepEqual(result.enabled,[]);
      evidence.push({label,stage:"intentional-enter",...result});
    }
    await page.close();
  }
  assert.deepEqual(blocked,[], "static fixture attempted non-asset network");
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({head,scope:"Chromium keyboard in the built app scenario; injected terminal models; no live provider",
    browser:browser.version(),blocked,errors,evidence}));
  await context.close();
} finally {
  await browser.close();
}
