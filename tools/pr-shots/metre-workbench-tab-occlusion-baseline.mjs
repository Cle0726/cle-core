#!/usr/bin/env node
// Baseline observation ONLY. No fixture RPC, no real terminal, no app state/focus override.
// Only an unsent synthetic draft is entered (or preseeded through the public setter if disabled).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";

const APP = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const SCRIPT = "tools/pr-shots/metre-workbench-tab-occlusion-baseline.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const pins = {
  "apps/metre-web/src/components/metre-app.ts": "d2bd1cd9cbe1efa9d7544342e56999293881a29d",
  "apps/metre-web/src/components/shell/metre-live-layout.ts": "fd4fa3352c3906bad915d2d42d3f643686eaba35",
  "apps/metre-web/src/components/workbench/metre-workbench-pane.ts": "b07b5f06b0b66d2f9727d67a2ce69f47154ab1ee",
  "apps/metre-web/src/components/topbar/metre-topbar.ts": "3788f33b308364d725a504d1d554b48f6e59bdae",
  "apps/metre-web/src/components/composer/metre-composer-bar.ts": "136d8e512cf8582977ba7bf4f20e079b88d4215f",
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(event.repository?.full_name, "Cle0726/cle-core");
assert.equal(event.inputs?.sha, APP);
assert.equal(event.inputs.script, SCRIPT);
const helper = process.env.GITHUB_SHA;
assert.match(helper, /^[0-9a-f]{40}$/);
assert.equal(git("rev-parse", "HEAD"), APP);
assert.equal(git("rev-list", "--parents", "-n1", helper), helper + " " + APP);
assert.equal(git("diff", "--name-status", "--no-renames", APP, helper), "A\t" + SCRIPT);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
for (const [p, id] of Object.entries(pins)) {
  assert.equal(git("rev-parse", APP + ":" + p), id);
  assert.equal(git("hash-object", "--no-filters", p), id);
}
const blob = git("rev-parse", helper + ":" + SCRIPT);
assert.equal(git("hash-object", "--no-filters", SCRIPT), blob);
const out = path.join(ROOT, "shots");
fs.mkdirSync(out, { recursive: true });
const dist = path.join(ROOT, "dist", "metre-web");
execFileSync(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build"], {
  cwd: path.join(ROOT, "apps/metre-web"), stdio: "inherit",
});
assert.ok(fs.statSync(path.join(dist, "index.html")).isFile());
const ORIGIN = "http://127.0.0.1:38183";
const SEED = "只用于观察焦点的本地草稿，不发送。";
const URL_PATH = "/metre/?theme=day&session=agent%3Amain%3Afocus-observation";
const types = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml", ".png":"image/png", ".woff2":"font/woff2", ".woff":"font/woff", ".json":"application/json" };
const sha = x => createHash("sha256").update(x).digest("hex");
const paint = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const results = [], originals = [], faults = [];
const write = (name, data) => fs.writeFileSync(path.join(out, name), JSON.stringify(data, null, 2) + "\n");

// Runs in the document; follows assigned slots AND open shadow boundaries.
// Unknown hit-test retargeting cannot turn into an occlusion verdict.
function measure() {
  const app = document.querySelector("metre-app"), a = app.shadowRoot;
  const layout = a.querySelector("metre-live-layout"), l = layout.shadowRoot;
  const drawer = l.querySelector(".stack-workbench"), stage = l.querySelector(".stack-stage");
  const comp = l.querySelector(".row-composer"), bar = a.querySelector("metre-composer-bar");
  const input = bar.shadowRoot.querySelector("textarea"), pane = a.querySelector("metre-workbench-pane");
  const top = a.querySelector("metre-topbar");
  const parent = e => e?.assignedSlot || e?.parentElement || e?.getRootNode()?.host || null;
  const includes = (node, target) => {
    if (!node || !target) return false;
    for (let n = node; n; n = parent(n)) if (n === target) return true;
    return false;
  };
  const rect = e => {
    if (!e) return null;
    const { left, right, top, bottom, width, height } = e.getBoundingClientRect();
    return { left, right, top, bottom, width, height };
  };
  const name = e => e?.getAttribute("aria-label") || e?.getAttribute("title") || (e?.innerText || "").trim().slice(0,65);
  const qualified = e => {
    if (!e) return null;
    let parts = [];
    for (let n=e; n && n!==document.body; n=parent(n)) {
      const peers = n.parentElement?.children || n.getRootNode()?.children || [];
      parts.push(n.localName + ":" + Array.from(peers).indexOf(n));
      if (n === app) break;
    }
    return parts.reverse().join("/");
  };
  const provenance = e => includes(e, drawer) ? "drawer" : includes(e, stage) ? "stage" : includes(e, comp) ? "composer" : includes(e,top) ? "topbar" : "other";
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  const r = rect(focused), dr = rect(drawer);
  const inRect = (i,o) => i && o && i.width>0 && i.height>0 && i.left>=o.left && i.right<=o.right && i.top>=o.top && i.bottom<=o.bottom;
  const viewport = { left:0, top:0, right:innerWidth, bottom:innerHeight };
  const samples = [];
  if (r && r.width > 0 && r.height > 0) {
    for (const fx of [0.10,0.50,0.90]) for (const fy of [0.10,0.50,0.90]) {
      const x = r.left+r.width*fx, y = r.top+r.height*fy;
      let hit = document.elementFromPoint(x,y);
      for (let n=0; n<24 && hit?.shadowRoot; n++) {
        const finer = hit.shadowRoot.elementFromPoint(x,y);
        if (!finer || finer === hit) break;
        hit = finer;
      }
      samples.push({ x, y, tag:hit?.localName || null, label:name(hit), path:qualified(hit),
        owner:provenance(hit), onTarget:includes(hit,focused) });
    }
  }
  const area = provenance(focused);
  const entry = { area, path:qualified(focused), tag:focused?.localName || null, label:name(focused),
    role:focused?.getAttribute("role"), rect:r, samples, drawerRect:dr,
    open:layout.workbenchOpen, mode:layout.splitMode, route:location.pathname+location.search,
    activeTabCount:pane?.tabs?.length ?? null, session:app.model.selectedKey,
    draft:input.value, disabled:input.disabled, connection:app.model.connection,
    viewport:[innerWidth,innerHeight], scroll:[scrollX,scrollY],
    trustedTabCount:window.__workbenchObservation?.keys.filter(k=>k.trusted&&k.key==="Tab").length || 0,
    retained:window.__workbenchObservation?.bar===bar && window.__workbenchObservation?.input===input,
    nativeOpener:focused===window.__workbenchObservation?.opener,
    nativeReturn:!!pane && focused===pane.shadowRoot.querySelector(".back-to-chat"),
    isBackground:area==="stage" || area==="composer", insideViewport:inRect(r,viewport), insideDrawer:inRect(r,dr),
  };
  entry.drawerHitAll9=entry.isBackground && entry.insideViewport && entry.insideDrawer &&
    samples.length===9 && samples.every(h=>h.owner==="drawer" && !h.onTarget);
  entry.ownCenterVisible=entry.isBackground && entry.insideViewport && samples.length===9 && samples[4].onTarget;
  return entry;
}

async function observe(browser, width) {
  const ctx=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1, colorScheme:"light",
    reducedMotion:"reduce",locale:"zh-CN",serviceWorkers:"block",acceptDownloads:false});
  const rec={width,http:[],sockets:[],invalid:[],errors:[],forward:[],reverse:[],completed:false};
  results.push(rec);
  let seenSocket; const firstSocket=new Promise(r=>{seenSocket=r;});
  try {
    // No server is opened. No route ever continues/forwards. No fake transport handshake.
    await ctx.route("**/*",async route=>{
      const req=route.request(), u=new URL(req.url());
      rec.http.push([req.method(),u.pathname]);
      if(req.method()!=="GET" || u.origin!==ORIGIN || !u.pathname.startsWith("/metre/")){
        rec.invalid.push("blocked HTTP "+req.method()+" "+u.origin+u.pathname);return route.abort();
      }
      if(u.pathname==="/metre/control-ui-config.json") return route.fulfill({json:{metreWebEnabled:true,basePath:"/metre"}});
      const relative=decodeURIComponent(u.pathname.slice(7))||"index.html";
      const f=path.resolve(dist,relative);
      if(!f.startsWith(dist+path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()){
        rec.invalid.push("blocked static path "+u.pathname); return route.abort();
      }
      return route.fulfill({contentType:types[path.extname(f)]||"application/octet-stream",body:fs.readFileSync(f)});
    });
    await ctx.routeWebSocket("**",ws=>{
      rec.sockets.push(ws.url());seenSocket();
      if(ws.url()!==ORIGIN.replace("http:","ws:")+"/")rec.invalid.push("unexpected socket path");
      ws.onMessage(()=>rec.invalid.push("unexpected outgoing WebSocket frame"));
      ws.close({code:1000,reason:"offline baseline; no server"});
    });
    const page=await ctx.newPage();page.setDefaultTimeout(12000);
    page.on("pageerror",e=>rec.errors.push(e.message));
    page.on("download",()=>rec.invalid.push("unexpected download"));
    page.on("popup",()=>rec.invalid.push("unexpected other page"));
    await page.goto(ORIGIN+URL_PATH);
    const opener=page.locator("metre-topbar").getByRole("button",{name:"工作台",exact:true});
    await opener.waitFor();
    await page.waitForFunction(()=>window.Pinkie?.metreWeb?.ready &&
      ["disconnected","reconnecting","connecting"].includes(document.querySelector("metre-app")?.model?.connection) &&
      !!document.querySelector("metre-app")?.shadowRoot?.querySelector("metre-composer-bar")?.shadowRoot?.querySelector("textarea"));
    await Promise.race([firstSocket, new Promise((_,rej)=>{const t=setTimeout(()=>rej(new Error("no intercepted WS")),10000);t.unref();})]);
    assert.ok(rec.sockets.length>0,"must witness withheld socket");
    const field=page.locator("metre-composer-bar textarea");
    rec.draftMethod=(await field.isDisabled())?"public-local-setter":"visible-textarea-fill";
    if(rec.draftMethod==="visible-textarea-fill"){await field.fill(SEED);}
    else{await page.evaluate(seed=>document.querySelector("metre-app").setComposerDraft(seed),SEED);}
    await opener.evaluate((button)=>{
      const app=document.querySelector("metre-app"),bar=app.shadowRoot.querySelector("metre-composer-bar");
      const input=bar.shadowRoot.querySelector("textarea");
      window.__workbenchObservation={bar,input,opener:button,clicks:[],keys:[],intents:[]};
      const ob=window.__workbenchObservation;
      document.addEventListener("click",e=>ob.clicks.push({trusted:e.isTrusted,opener:e.composedPath().includes(button)}),true);
      document.addEventListener("keydown",e=>ob.keys.push({key:e.key,shift:e.shiftKey,trusted:e.isTrusted}),true);
      for(const type of ["submit","metre-composer-submit","metre-composer-abort","metre-send-message","workbench-tab-select","workbench-tab-close","workbench-close"]){
        document.addEventListener(type,()=>ob.intents.push(type),true);
      }
    });
    await page.evaluate(()=>document.fonts.ready.then(()=>undefined));await paint(page);
    const snap=async suffix=>{
      const name="workbench-focus-"+width+"-"+suffix+".png";
      const bytes=await page.screenshot({path:path.join(out,name)});
      const original={name,sha256:sha(bytes)};originals.push(original);return original;
    };
    const check=s=>{
      assert.deepEqual(s.viewport,[width,900]);assert.equal(s.route,URL_PATH);assert.equal(s.session,"agent:main:focus-observation");
      assert.equal(s.draft,SEED);assert.ok(s.retained);
      assert.ok(["disconnected","reconnecting","connecting"].includes(s.connection));
      assert.equal(s.mode,"overlay");
    };
    rec.before=await page.evaluate(measure);check(rec.before);assert.equal(rec.before.open,false);
    await snap("closed");
    await opener.click();await page.locator("metre-workbench-pane").getByRole("button",{name:"返回对话",exact:true}).waitFor();
    await paint(page);rec.opened=await page.evaluate(measure);check(rec.opened);
    assert.ok(rec.opened.open && rec.opened.nativeOpener);assert.equal(rec.opened.activeTabCount,0);
    assert.equal(await opener.getAttribute("aria-pressed"),"true");await snap("opened");
    for (const [direction, press] of [["forward","Tab"],["reverse","Shift+Tab"]]) {
      const trace=rec[direction];
      let returned=false;let lastTabs=(await page.evaluate(measure)).trustedTabCount;
      for (let i=0;i<90;i++) {
        await page.keyboard.press(press);await paint(page);
        const s=await page.evaluate(measure);check(s);assert.ok(s.open);trace.push(s);
        s.trustedStep=s.trustedTabCount===lastTabs+1;lastTabs=s.trustedTabCount;
        // Only record a product/control pair when the *same* named semantic node was traversed.
        const possible=width===390 ? s.drawerHitAll9 : s.ownCenterVisible && results[0][direction].some(p=>
          p.original && p.stable && p.path===s.path && p.label===s.label && p.area===s.area && p.role===s.role && p.tag===s.tag);
        if(possible && s.trustedStep && s.label && s.path){
          s.original=await snap(direction+"-target-"+(i+1));
          const v=await page.evaluate(measure);check(v);s.stable=v.path===s.path && v.label===s.label &&
            JSON.stringify([v.rect,v.drawerRect,v.scroll])===JSON.stringify([s.rect,s.drawerRect,s.scroll]) &&
            (width===390?v.drawerHitAll9:v.ownCenterVisible);
        }
        if(s.nativeReturn&&!returned){await snap(direction+"-return-"+(i+1));returned=true;}
        if(s.nativeOpener)break;
      }
      assert.ok(trace.at(-1)?.nativeOpener && returned,"real traversal did not cycle via Return and opener");
    }
    rec.interactions=await page.evaluate(()=>{const {clicks,keys,intents}=window.__workbenchObservation;return {clicks,keys,intents};});
    assert.deepEqual(rec.interactions.clicks,[{trusted:true,opener:true}]);
    assert.deepEqual(rec.interactions.intents,[]);
    assert.ok([...rec.forward,...rec.reverse].some(s=>s.trustedStep && s.nativeReturn));
    assert.ok(rec.interactions.keys.every(k=>k.trusted && ["Tab","Shift"].includes(k.key)));
    assert.deepEqual(rec.errors,[]);assert.deepEqual(rec.invalid,[]);rec.completed=true;
  } finally {await ctx.close();}
}

let browser;let version=null,verdict="INCOMPLETE",pairs=[];
try {
  browser=await chromium.launch({headless:true});version=browser.version();
  for(const w of [390,820]) await observe(browser,w);
  const [phone,tablet]=results;
  for(const d of ["forward","reverse"]) {
    phone[d].forEach((s,pi)=>{
      if(!s.drawerHitAll9 || !s.path || !s.label || !s.trustedStep || !s.original || !s.stable)return;
      const ti=tablet[d].findIndex(t=>t.trustedStep && t.stable && t.original && t.ownCenterVisible && t.path===s.path &&
        t.area===s.area && t.tag===s.tag && t.role===s.role && t.label===s.label);
      if(ti>=0)pairs.push({direction:d,phoneStep:pi+1,tabletStep:ti+1,path:s.path,label:s.label,phoneOriginal:s.original,tabletOriginal:tablet[d][ti].original});
    });
  }
  verdict=pairs.length?"MATCHED_FOCUS_OCCLUSION_DISCONNECTED_CHROMIUM":"NO_MATCHED_EVIDENCE_STOP";
} catch(e) {faults.push(String(e?.stack||e));process.exitCode=1;}
finally {
  await browser?.close();
  write("workbench-tab-occlusion-receipt.json",{schema:1,app:APP,helper,blob,pins,browser:version,
    run:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,
    draftSource:"see per-width draftMethod; no submission",sockets:"intercept + immediate close, no server",
    verdict,pairs,originals,faults,results});
  // Existing workflow uploads *.png only. Keep the full receipt in chunked integrity-bound job logs.
  const raw=fs.readFileSync(path.join(out,"workbench-tab-occlusion-receipt.json"));
  const compressed=gzipSync(raw).toString("base64"), parts=compressed.match(/.{1,3000}/g)||[];
  console.log("FOCUS_RECEIPT_HEADER "+JSON.stringify({sha256:sha(raw),chunks:parts.length,rawBytes:raw.length}));
  parts.forEach((chunk,i)=>console.log("FOCUS_RECEIPT_PART "+(i+1)+"/"+parts.length+" "+chunk));
  console.log(JSON.stringify({app:APP,helper,verdict,pairs,originals,faults}));
}
