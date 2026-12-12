// Hosted Chromium, stock renderer. Inject only its public raw Git patch input; real pointer clicks select files.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "08e074e27b086d7a2ad83d1b62c50f5565aff1b3";
const src = "apps/metre-web/src/components/diff/";
const product = src + "metre-diff-panel.ts";
const test = src + "metre-diff-panel-file-scroll.test.ts";
const head = git("rev-parse", "HEAD");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const candidate = "fd4b6f4886c79ce71ea52fee8045a02a8fa9050e";
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
if (green) {
  assert.equal(git("rev-parse", head + "^1"), stock, "unexpected candidate parent");
  assert.deepEqual(git("diff", "--name-only", stock, head).split("\n").sort(), [product, test].sort());
  assert.equal(git("rev-parse", head + ":" + test), "e83e68eef6cc2a5c7020c994457579e5f5339a54");
}
assert.equal(git("rev-parse", head + ":" + product),
  green ? "cf4245ae5367a53cd3205efa1c947161cb2fc1e5" : "5c2bc33712a2701572f7aeb715c7e472b12c1f60");
assert.equal(git("rev-parse", head + ":" + src + "diff-parser.ts"), "be428d67817ff903261ce87cc35632c8acf0cd23");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-diff-scroll-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://diff-scroll.invalid";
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

  const page = await context.newPage();
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(origin + "/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900", {waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
  const app = page.locator("metre-app");
  assert.equal(await app.count(),1);
  // Synthetic patch text only. No local file is selected or read by the application.
  const file = (name, count) => [
    "diff --git a/" + name + " b/" + name, "--- a/" + name, "+++ b/" + name,
    "@@ -0,0 +1," + count + " @@", ...Array.from({length:count}, (_,i)=> "+" + name + " line " + (i+1)), "",
  ].join("\n");
  const initial=file("a.txt",120)+file("b.txt",120), refreshed=file("a.txt",120)+file("b.txt",121);
  // The scenario bootstrap registered the real components without ever starting the gateway.
  // Leave it without navigation or new bootstrap; no style or viewport override is injected.
  await app.evaluate(async (el, patch) => {
    if (!el.scenarioSnapshot || el.hasAttribute("data-live-dock-viewport")) throw Error("not the isolated scenario bootstrap");
    history.replaceState(null,"","/metre/");
    el.model={sessions:[],selectedKey:null,connection:"disconnected",diffText:patch};
    el.scenarioSnapshot=null;
    await el.updateComplete;
    const layout=el.shadowRoot.querySelector("metre-live-layout");
    const top=el.shadowRoot.querySelector("metre-topbar");
    if(!layout || !top) throw Error("production shell missing");
    await Promise.all([layout.updateComplete,top.updateComplete]);
    if(el.scenarioSnapshot!==null || !el.hasAttribute("data-live-dock-viewport") || layout.splitMode!=="dock" ||
        layout.workbenchOpen || el.shadowRoot.querySelector("metre-diff-panel") || el.model.rpc) throw Error("not untouched live desktop dock");
  },initial);
  const diffButton=app.locator("metre-topbar").getByRole("button",{name:"\u5dee\u5f02",exact:true});
  assert.equal(await diffButton.count(),1);
  assert.equal(await diffButton.getAttribute("aria-pressed"),"false");
  await diffButton.evaluate(el=>el.addEventListener("click",e=>window.__scrollDiffOpen=e.isTrusted,{once:true}));
  await diffButton.click();
  const panel=app.locator('metre-live-layout .workbench-slot[slot="workbench"] > metre-diff-panel');
  await panel.waitFor({state:"visible"});
  assert.equal(await diffButton.getAttribute("aria-pressed"),"true");
  await panel.evaluate(async (el, patch) => {
    const pane = el.shadowRoot.querySelector(".view-pane"), tree = el.shadowRoot.querySelector("metre-diff-tree"), view = el.shadowRoot.querySelector("metre-diff-view");
    const slot=el.parentElement, app=el.getRootNode().host, layout=slot?.parentElement;
    const dock=layout?.shadowRoot?.querySelector(".stack-workbench");
    if (!pane || !tree || !view || el.diffText!==patch || !window.__scrollDiffOpen || !dock ||
        slot?.assignedSlot?.name!=="workbench" || !app.hasAttribute("data-live-dock-viewport") || !layout.workbenchOpen)
      throw Error("missing live model-fed dock selected by genuine topbar Diff click");
    const proof=window.__scrollFileProof={pane,tree,view,dock,layout,slot,app,clicks:[],wheels:0};
    pane.addEventListener("wheel", e=>{ if(e.isTrusted && e.deltaY>0) proof.wheels++; }, {capture:true,passive:true});
    tree.shadowRoot.addEventListener("click", e=>{
      const row=e.composedPath().find(n=>n instanceof HTMLButtonElement && n.matches("button.file-row"));
      if(row) proof.clicks.push([row.title,e.isTrusted]);
    }, true);
    await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
  }, initial);
  async function state(){
    return panel.evaluate(async el=>{
      const {pane,tree,view,dock,layout,slot,app,clicks,wheels}=window.__scrollFileProof;
      await el.updateComplete; await Promise.all([view.updateComplete,tree.updateComplete]);
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      if(pane!==el.shadowRoot.querySelector(".view-pane") || tree!==el.shadowRoot.querySelector("metre-diff-tree") || view!==el.shadowRoot.querySelector("metre-diff-view")) throw Error("remounted target");
      const active=[...tree.shadowRoot.querySelectorAll('button.file-row[aria-current="true"]')].map(b=>b.title);
      const bounds=pane.getBoundingClientRect(), v=view.shadowRoot;
      const rows=[...v.querySelectorAll("tr.add")];
      const first=rows.find(r=>{const q=r.getBoundingClientRect();return q.top>=bounds.top-.5 && q.bottom<=bounds.bottom+.5;});
      const h=v.querySelector(".path-header").getBoundingClientRect();
      const metrics=n=>{const r=n.getBoundingClientRect();return {h:n.clientHeight,sh:n.scrollHeight,
        top:n.scrollTop,x:r.x,y:r.y,w:r.width,height:r.height,overflow:getComputedStyle(n).overflowY};};
      const owners={pane:metrics(pane),view:metrics(view),panel:metrics(el),slot:metrics(slot),dock:metrics(dock),
        app:metrics(app),doc:metrics(document.scrollingElement),liveDock:app.hasAttribute("data-live-dock-viewport"),
        mode:layout.splitMode,slotName:slot.assignedSlot?.name};
      return {owners,selected:active,path:v.querySelector(".path-header span")?.textContent,top:pane.scrollTop,
        height:pane.clientHeight,total:pane.scrollHeight,count:rows.length,first:first?.querySelector(".content")?.textContent,
        pathVisible:h.top>=bounds.top-.5 && h.bottom<=bounds.bottom+.5,clicks:[...clicks],wheels};
    });
  }
  let outerStart;
  const nonPaneOffsets=s=>["view","panel","slot","dock","app","doc"].map(n=>s.owners[n].top);
  const check=(s,key,count)=>{console.log("DIFF_SCROLL_GEOMETRY "+JSON.stringify({key,first:s.first,owners:s.owners}));
    assert.ok(s.owners.liveDock && s.owners.mode==="dock" && s.owners.slotName==="workbench");
    assert.equal(s.owners.pane.overflow,"auto");assert.ok(Math.abs(s.owners.app.height-900)<=1);
    if(!outerStart)outerStart=nonPaneOffsets(s);else assert.deepEqual(nonPaneOffsets(s),outerStart,"scroll moved an outer owner");
    assert.deepEqual(s.selected,[key]);assert.equal(s.path,key);assert.equal(s.count,count);
    assert.ok(s.total>s.height+800,"fixture must really scroll");assert.ok(s.first,"fully visible file line");};
  const atStart=(s,k)=>{assert.equal(s.top,0);assert.equal(s.pathVisible,true);assert.equal(s.first,k+" line 1");};
  const sameReading=(u,v)=>{assert.ok(Math.abs(u.top-v.top)<=1,`scroll changed: ${u.top} => ${v.top}`);assert.equal(u.first,v.first);};
  const snap=async(k,s)=>{const name="diff-scroll-"+(green?"candidate":"stock")+"-"+k+".png";
    const bytes=await panel.screenshot({path:path.join(out,name),animations:"disabled"});
    evidence.push({stage:k,shot:name,sha256:createHash("sha256").update(bytes).digest("hex"),...s});};
  async function wheel(pixels) {
    const prev=await state(), box=await panel.locator(".view-pane").boundingBox();assert.ok(box);
    await page.mouse.move(box.x+box.width*0.6,box.y+box.height*0.5);
    await page.mouse.wheel(0,pixels);
    await page.waitForFunction(([before,ticks])=>{const p=window.__scrollFileProof;return p.pane.scrollTop>before+150 && p.wheels>ticks;},[prev.top,prev.wheels]);
    // Wait for input-driven compositor scrolling to stop before comparing positions.
    return panel.evaluate(async el=>{
      const pane=el.shadowRoot.querySelector(".view-pane");let old=pane.scrollTop,still=0;
      for(let i=0;i<120;i++){await new Promise(r=>requestAnimationFrame(r));const now=pane.scrollTop;
        if(now===old){if(++still>=6)return;}else{old=now;still=0;}}
      throw Error("wheel never settled");
    }).then(state);
  }
  async function select(key) {
    const before=await state();
    const target=panel.locator('metre-diff-tree button.file-row[title="'+key+'"]');
    assert.equal(await target.count(),1);await target.click();
    const s=await state();assert.equal(s.clicks.length,before.clicks.length+1);assert.deepEqual(s.clicks.at(-1),[key,true]);return s;
  }
  let a=await state();check(a,"a.txt",120);atStart(a,"a.txt");
  a=await wheel(540);check(a,"a.txt",120);assert.ok(a.top>300);assert.ok(!a.pathVisible);await snap("a-read",a);
  const ar=await select("a.txt");sameReading(ar,a);
  let b=await select("b.txt");check(b,"b.txt",120);
  const switchVerdict=(s,k,prior)=>{if(green){atStart(s,k);}else{
    assert.ok(s.top>300);assert.equal(s.pathVisible,false);assert.notEqual(s.first,k+" line 1");
    assert.ok(Math.abs(s.top-prior.top)<=1,"stock kept previous file offset");}};
  switchVerdict(b,"b.txt",ar);await snap("b-after-pick",b);
  b=await wheel(510);check(b,"b.txt",120);assert.ok(!b.pathVisible);await snap("b-read",b);
  await app.evaluate(async(el,patch)=>{el.model={...el.model,diffText:patch};await el.updateComplete;},refreshed);
  const update=await state();check(update,"b.txt",121);sameReading(update,b);await snap("b-refreshed",update);
  const br=await select("b.txt");check(br,"b.txt",121);sameReading(br,update);
  a=await select("a.txt");check(a,"a.txt",120);switchVerdict(a,"a.txt",br);await snap("a-return",a);
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({product:head,stock,phase:green?"candidate":"stock",browser:browser.version(),
    patchSha:createHash("sha256").update(initial).digest("hex"),refreshSha:createHash("sha256").update(refreshed).digest("hex"),
    scope:"disconnected production desktop dock, actual topbar Diff click, synthetic app.model.diffText, real Chromium wheel and pointer; no file or service",blocked,errors,evidence}));
  await context.close();
} finally { console.log("DIFF_SCROLL_IO "+JSON.stringify({blocked,errors})); await browser.close(); }
