#!/usr/bin/env node
// Pinned two-arm hosted observation. No fixture RPC, no real terminal, no app state/focus override.
// Only an unsent synthetic draft is entered (or preseeded through the public setter if disabled).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";

const OLD = "acc9fc7ed986199acbda60ef417edb00c94e9c85", NEW="0d28658637a261d5d444b0372868996770f7eb96";
const SCRIPT = "tools/pr-shots/metre-workbench-drawer-focus-arms.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const pins = {
  "apps/metre-web/src/components/metre-app.ts": "d2bd1cd9cbe1efa9d7544342e56999293881a29d",

  "apps/metre-web/src/components/workbench/metre-workbench-pane.ts": "b07b5f06b0b66d2f9727d67a2ce69f47154ab1ee",
  "apps/metre-web/src/components/panes/metre-all-sessions-board.ts": "e02fabf77ef61ac930059dc3167d12649984bb1a",
  "apps/metre-web/src/components/ensemble/metre-ensemble-board.ts": "95318d59655102c4eb2eedce04cdc2cc345cecae",
  "apps/metre-web/src/components/diff/metre-diff-panel.ts": "cf4245ae5367a53cd3205efa1c947161cb2fc1e5",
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
const APP=event.inputs?.sha; assert.ok(APP===OLD || APP===NEW); const candidate=APP===NEW;
const layoutPath="apps/metre-web/src/components/shell/metre-live-layout.ts",testPath=layoutPath.replace(/\.ts$/,".test.ts");
Object.assign(pins,{[layoutPath]:candidate?"69b3f7aeca5b08f884e0af266e62a9af54d055da":"fd4fa3352c3906bad915d2d42d3f643686eaba35",[testPath]:candidate?"5f7ff6739f1683f1ceb87308db6d497e88993954":"dad962c3a17814c7505c6301beb78b071132c214"});
assert.equal(event.inputs.script, SCRIPT);
const helper = process.env.GITHUB_SHA;
assert.match(helper, /^[0-9a-f]{40}$/);
assert.equal(git("rev-parse", "HEAD"), APP);
assert.equal(git("rev-list", "--parents", "-n1", helper), helper + " " + OLD);
assert.equal(git("diff", "--name-status", "--no-renames", OLD, helper), "A\t" + SCRIPT);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
for (const [p, id] of Object.entries(pins)) {
  assert.equal(git("rev-parse", APP + ":" + p), id);
  assert.equal(git("hash-object", "--no-filters", p), id);
}
if(candidate){assert.equal(git("rev-list","--parents","-n1",NEW),NEW+" "+OLD);assert.deepEqual(git("diff","--name-only","--no-renames",OLD,NEW).split("\n").sort(),[layoutPath,testPath].sort());}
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
const results = [], originals = [], faults = [], contracts=[];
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
  const flat = name=>l.querySelector('slot[name="'+name+'"]');
  const wb = a.querySelector(".workbench-slot")?.firstElementChild;
  const wbr=rect(wb), ds=getComputedStyle(drawer);
  let drawerSelfHit=null;
  if(layout.workbenchOpen && dr.width>0 && dr.height>0){
    const x=Math.min(innerWidth-1,(dr.left+dr.right)/2), y=Math.min(innerHeight-1,(dr.top+dr.bottom)/2);
    let n=document.elementFromPoint(x,y);
    for(let i=0;i<24&&n?.shadowRoot;i++){const k=n.shadowRoot.elementFromPoint(x,y);if(!k||k===n)break;n=k;}
    drawerSelfHit={x,y,tag:n?.localName,owner:provenance(n)};
  }
  const entry = { drawerSelfHit, inertBySlot:Object.fromEntries(["stage","composer","topbar","workbench","overlay","sidebar"].map(n=>[n,!!flat(n)?.closest("[inert]")])),
    paneName:wb?.localName ?? null, paneRect:wbr, drawerVisible:!drawer.hidden && ds.display!=="none" && dr.width>0 && dr.height>0,
    mountedPaneSame:!!wb && wb===window.__workbenchObservation?.pane,
    grip:!!l.querySelector(".workbench-grip"), area, path:qualified(focused), tag:focused?.localName || null, label:name(focused),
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


const ROUTES={
  wb:{label:"工作台",tag:"metre-workbench-pane"},diff:{label:"差异",tag:"metre-diff-panel"},
  score:{label:"总谱",tag:"metre-ensemble-board"},sessions:{label:"全部会话",tag:"metre-all-sessions-board"}
};
const oldForward=[[8,"消息输入框"],[9,"暂存：把输入框里写的先收起来"],[10,"发送"],[12,"Virtuoso"],[13,"内置引擎"],[15,"更多"]];
const oldReverse=[[6,"更多"],[8,"内置引擎"],[9,"Virtuoso"],[11,"发送"],[12,"暂存：把输入框里写的先收起来"],[13,"消息输入框"]];
const samePath=(s,p)=>s.path===p.path && s.label===p.label && s.tag===p.tag && s.area===p.area && s.role===p.role;
function localState(s,width,open,name) {
  assert.deepEqual(s.viewport,[width,900]);
  assert.equal(s.route,URL_PATH);assert.equal(s.session,"agent:main:focus-observation");
  assert.equal(s.draft,SEED);assert.ok(s.retained);
  assert.ok(["disconnected","connecting","reconnecting"].includes(s.connection));
  assert.equal(s.mode,width<920?"overlay":"dock");assert.equal(s.open,open);
  assert.equal(s.drawerVisible,open);assert.equal(s.paneName,open?name:null);
  assert.equal(s.grip,open&&width>=920);
  for(const [slot,inert] of Object.entries(s.inertBySlot))assert.equal(inert,
    candidate && width<600 && open && ["stage","composer"].includes(slot),"inert on "+slot);
  if(open){assert.ok(s.mountedPaneSame && s.paneRect?.width>0 && s.paneRect?.height>0);assert.equal(s.drawerSelfHit?.owner,"drawer","right pane must be rendered and topmost at its own center");}
}
async function nextTab(page,reverse=false) {
  const prev=(await page.evaluate(measure)).trustedTabCount;
  await page.keyboard.press(reverse?"Shift+Tab":"Tab");await paint(page);
  const s=await page.evaluate(measure);s.trustedStep=s.trustedTabCount===prev+1;return s;
}
const isFocused=loc=>loc.evaluate(n=>n.matches(":focus"));
async function tabUntil(page,loc,limit=90) {
  if(await isFocused(loc))return 0;
  for(let i=1;i<=limit;i++){const s=await nextTab(page);if(await isFocused(loc)){
    assert.ok(s.trustedStep,"target must be reached by real Tab");return i;}}
  throw Error("could not naturally tab to "+(await loc.textContent()));
}
async function observe(browser,route,caseId) {
  const {label,tag}=ROUTES[route];
  const ctx=await browser.newContext({viewport:{width:390,height:900},deviceScaleFactor:1,colorScheme:"light",
    reducedMotion:"reduce",locale:"zh-CN",serviceWorkers:"block",acceptDownloads:false});
  const rec={route,caseId,http:[],sockets:[],invalid:[],errors:[],widths:[],completed:false};results.push(rec);
  let seenSocket;const first=new Promise(r=>{seenSocket=r;});
  try {
    await ctx.route("**/*",async r=>{
      const req=r.request(),u=new URL(req.url());rec.http.push([req.method(),u.pathname]);
      if(req.method()!=="GET"||u.origin!==ORIGIN||!u.pathname.startsWith("/metre/")){
        rec.invalid.push("blocked HTTP "+req.method()+" "+u.origin+u.pathname);return r.abort();}
      if(u.pathname==="/metre/control-ui-config.json")return r.fulfill({json:{metreWebEnabled:true,basePath:"/metre"}});
      const f=path.resolve(dist,decodeURIComponent(u.pathname.slice(7))||"index.html");
      if(!f.startsWith(dist+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
        rec.invalid.push("blocked path "+u.pathname);return r.abort();}
      return r.fulfill({contentType:types[path.extname(f)]||"application/octet-stream",body:fs.readFileSync(f)});
    });
    await ctx.routeWebSocket("**",ws=>{rec.sockets.push(ws.url());seenSocket();
      if(ws.url()!==ORIGIN.replace("http:","ws:")+"/")rec.invalid.push("unexpected socket URL");
      ws.onMessage(()=>rec.invalid.push("unexpected outbound frame"));ws.close({code:1000,reason:"offline, no connection"});});
    const page=await ctx.newPage();page.setDefaultTimeout(12000);
    page.on("pageerror",e=>rec.errors.push(e.message));page.on("download",()=>rec.invalid.push("download"));
    page.on("popup",()=>rec.invalid.push("popup"));
    await page.goto(ORIGIN+URL_PATH);
    await page.waitForFunction(()=>window.Pinkie?.metreWeb?.ready && !!document.querySelector("metre-app")?.shadowRoot?.querySelector("metre-composer-bar")?.shadowRoot?.querySelector("textarea"));
    await Promise.race([first,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error("no intercepted socket")),10000);t.unref();})]);
    const top=page.locator("metre-topbar"),sb=top.getByRole("button",{name:"切换侧边栏",exact:true});
    const opener=route==="sessions"?page.locator("button.sidebar-footer-all-sessions"):top.getByRole("button",{name:label,exact:true});
    const focusAnchor=route==="sessions"?sb:opener;const returnBtn=page.locator("metre-workbench-pane").getByRole("button",{name:"返回对话",exact:true});
    const field=page.locator("metre-composer-bar textarea");
    // Same condition as exact prior baseline. No fake RPC/history or focus.
    assert.equal(await field.isDisabled(),false);await field.fill(SEED);
    await opener.evaluate(button=>{
      const a=document.querySelector("metre-app").shadowRoot,bar=a.querySelector("metre-composer-bar");
      const ob=window.__workbenchObservation={bar,input:bar.shadowRoot.querySelector("textarea"),opener:button,pane:null,
        clicks:[],keys:[],intents:[]};
      document.addEventListener("click",e=>{const path=e.composedPath();const n=path.find(x=>x instanceof HTMLButtonElement);
        ob.clicks.push({trusted:e.isTrusted,label:n?.getAttribute("aria-label")||n?.textContent?.trim()||null,
          opener:path.includes(button),detail:e.detail});},true);
      document.addEventListener("keydown",e=>ob.keys.push({key:e.key,shift:e.shiftKey,trusted:e.isTrusted}),true);
      for(const type of ["submit","metre-composer-submit","metre-composer-abort","metre-send-message","workbench-tab-select","workbench-tab-close"]){
        document.addEventListener(type,()=>ob.intents.push(type),true);}
    });
    await page.evaluate(()=>document.fonts.ready.then(()=>undefined));await paint(page);
    const snap=async suffix=>{const name=[candidate?"candidate":"baseline",caseId,suffix].join("-")+".png";
      const orig={name,sha256:sha(await page.screenshot({path:path.join(out,name)}))};originals.push(orig);return orig;};
    rec.initial=await page.evaluate(measure);localState(rec.initial,390,false,tag);
    if(route==="sessions" && await sb.getAttribute("aria-expanded")==="false")await sb.click();
    await opener.click();await page.locator(tag).waitFor();
    await page.evaluate(tag=>{window.__workbenchObservation.pane=document.querySelector("metre-app").shadowRoot.querySelector(tag);},tag);
    await paint(page);
    const opened=await page.evaluate(measure);localState(opened,390,true,tag);rec.opened=opened;
    if(route==="wb"){assert.equal(opened.activeTabCount,0);assert.ok(opened.nativeOpener);}
    rec.openedPNG=await snap("opened-390");

    if(caseId==="historic803"){
      // Reproduce the existing strict #803 contract, never substitute an attempted focus.
      // The browser's two focus() and blur() outcomes are measured, not stipulated.
      rec.stepsToReturn=await tabUntil(page,returnBtn);
      await page.evaluate(()=>{
        const app=document.querySelector("metre-app"),root=app.shadowRoot;
        const {pane,input}=window.__workbenchObservation,back=pane.shadowRoot.querySelector(".back-to-chat"),
          slot=root.querySelector(".workbench-slot"),probe={pulses:[],called:false};
        window.__historic803=probe;
        const deep=()=>{let n=document.activeElement;while(n?.shadowRoot?.activeElement)n=n.shadowRoot.activeElement;return n;};
        for(const [boundary,n] of [[root,"app-root"],[document,"document"]]){
          boundary.addEventListener("focusin",e=>{if(e.composedPath()[0]===input)probe.pulses.push(n);},true);
        }
        app.addEventListener("workbench-close",e=>{
          if(e.composedPath()[0]!==pane||!e.composedPath().includes(slot)||deep()!==back){probe.badOrigin=true;return;}
          probe.called=true;input.focus({preventScroll:true});probe.reallyFocused=deep()===input;
          input.blur();probe.blurredToBody=deep()===document.body;
        },{once:true});
      });
      await page.keyboard.press("Enter");await page.locator(tag).waitFor({state:"detached"});await paint(page);
      rec.after=await page.evaluate(measure);localState(rec.after,390,false,tag);
      const probe=await page.evaluate(()=>{const o=window.__historic803;let n=document.activeElement;
        while(n?.shadowRoot?.activeElement)n=n.shadowRoot.activeElement;
        return {...o,finalVacant:!n||n===document.body||n===document.documentElement,
          finalOpener:n===window.__workbenchObservation.opener};});
      rec.historic803=probe;rec.afterPNG=await snap("after-historic803");
      assert.ok(probe.called&&!probe.badOrigin,"historical intent not observed at its actual slot");
      const pass=probe.reallyFocused===true&&probe.blurredToBody===true&&probe.finalVacant===true&&
        probe.finalOpener===false&&JSON.stringify(probe.pulses)===JSON.stringify(["app-root"]);
      contracts.push({name:"803 synchronous same-app input focus+blur; no opener focus theft",pass,probe});
    } else {
      const spans=route==="wb"?[390,820,1280,390]:[390];
      for(let n=0;n<spans.length;n++){
        const width=spans[n];
        if(n){await page.setViewportSize({width,height:900});await paint(page);}
        const before=await page.evaluate(measure);localState(before,width,true,tag);
        await tabUntil(page,focusAnchor);
        const sr={width,ordinal:n,before,forward:[],reverse:[]};rec.widths.push(sr);
        for(const direction of ["forward","reverse"]){
          const rev=direction==="reverse",trace=sr[direction];
          for(let i=1;i<=100;i++){
            const s=await nextTab(page,rev);localState(s,width,true,tag);trace.push(s);
            if(route==="wb" && s.trustedStep && (((n<=1 && oldForward.some(([,name])=>name===s.label)) || (n===2 && ["消息输入框","发送"].includes(s.label))) || s.nativeReturn)){
              s.original=await snap([width,n,direction,i].join("-"));const v=await page.evaluate(measure);localState(v,width,true,tag);
              assert.ok(samePath(s,v)&&v.nativeReturn===s.nativeReturn&&v.ownCenterVisible===s.ownCenterVisible&&v.drawerHitAll9===s.drawerHitAll9&&
                JSON.stringify([s.rect,s.drawerRect,s.scroll])===JSON.stringify([v.rect,v.drawerRect,v.scroll]),"focus geometry changed during original");
            }
            if(await isFocused(focusAnchor))break;
          }
          assert.ok(await isFocused(focusAnchor),"traversal failed to return to anchor");
          assert.ok(trace.some(s=>s.trustedStep),"no trusted traversal");
          const bg=trace.filter(s=>s.isBackground);
          if(width===390 && candidate)assert.deepEqual(bg.map(s=>s.label),[],"inert mobile background still in Tab chain");
          if(route==="wb"){
            assert.ok(trace.some(s=>s.nativeReturn&&s.trustedStep),"Return must remain keyboard reachable");
            const reference=rev?oldReverse:oldForward;
            if(width===390&&!candidate || width===820){
              reference.forEach(([step,name])=>{const s=trace[step-1];
                assert.ok(s&&s.label===name&&s.isBackground&&s.trustedStep,"baseline target/order "+name+" "+step);
                if(width===390)assert.ok(s.drawerHitAll9,"preserve old 9-point coverage with full bounds");
                else assert.ok(s.ownCenterVisible,"tablet control must really be in view");
                if(n<=1)assert.ok(s.original);
              });
            }
            if(width===1280)for(const name of ["消息输入框","发送"])assert.ok(trace.some(s=>s.trustedStep&&s.label===name&&s.ownCenterVisible&&s.original),"visible focusable dock control "+name);
          }
        }
      }
      if(route==="wb" && !candidate){
        for(const d of ["forward","reverse"])for(const [step] of (d==="forward"?oldForward:oldReverse)){
          const phone=rec.widths[0][d][step-1],tablet=rec.widths[1][d][step-1];
          assert.ok(samePath(phone,tablet)&&phone.original&&tablet.original,"strict original two-width identity and images");
        }
      }
      const closer=route==="wb"?returnBtn:route==="sessions"?sb:opener;
      rec.stepsToClose=await tabUntil(page,closer);await page.keyboard.press("Enter");
      await page.locator(tag).waitFor({state:"detached"});await paint(page);
      rec.after=await page.evaluate(measure);localState(rec.after,390,false,tag);
      assert.ok(await isFocused(route==="sessions"?sb:opener),"restore or retain the genuine intended navigation owner");
      if(route==="sessions")assert.equal(await sb.getAttribute("aria-expanded"),"true","hamburger restores sidebar");
      rec.afterPNG=await snap("closed-390");
      // Closed/narrow re-entry by Tab only. Do not activate the background control.
      rec.restoredSteps=await tabUntil(page,field);
      assert.ok(await isFocused(field));assert.equal(await field.inputValue(),SEED);
    }
    rec.interactions=await page.evaluate(()=>{const {clicks,keys,intents}=window.__workbenchObservation;return {clicks,keys,intents};});
    assert.deepEqual(rec.interactions.intents,[]);
    const labels=rec.interactions.clicks.map(c=>c.label);
    const optionalPrefix=route==="sessions" && labels[0]==="切换侧边栏" ? ["切换侧边栏"]:[];
    assert.deepEqual(labels,[...optionalPrefix,label,route==="wb"?"返回对话":route==="sessions"?"切换侧边栏":label]);
    assert.ok(rec.interactions.clicks.every(c=>c.trusted));
    assert.ok(rec.interactions.clicks.at(-1).detail===0 && rec.interactions.keys.some(k=>k.key==="Enter"&&k.trusted));
    assert.ok(rec.interactions.keys.every(k=>k.trusted&&["Tab","Shift","Enter"].includes(k.key)));
    assert.deepEqual(rec.invalid,[]);assert.deepEqual(rec.errors,[]);rec.completed=true;
  }finally{await ctx.close();}
}

let browser,version=null,verdict="INCOMPLETE";
try{
  browser=await chromium.launch({headless:true});version=browser.version();
  for(const [route,id] of [["wb","normal-workbench"],["diff","normal-diff"],["score","normal-score"],["sessions","normal-sessions"],["wb","historic803"]]){
    try{await observe(browser,route,id);}catch(e){faults.push({case:id,error:String(e?.stack||e)});}
  }
  const mainPass=results.filter(r=>r.caseId!=="historic803").length===4 &&
    results.filter(r=>r.caseId!=="historic803").every(r=>r.completed);
  const strictPass=contracts.length===1&&contracts.every(x=>x.pass);
  verdict=!mainPass?"INCOMPLETE_OR_DRAWER_CONTRACT_FAILED":!strictPass?"DRAWER_OBSERVED_BUT_803_BLOCKED":candidate?"CANDIDATE_AND_803_PASS":"BASELINE_REPRODUCED_AND_803_PASS";
  if(faults.length || !strictPass || !mainPass)process.exitCode=1;
}catch(e){faults.push({case:"runner",error:String(e?.stack||e)});process.exitCode=1;}
finally{
  await browser?.close();
  write("workbench-drawer-focus-arms.json",{schema:1,app:APP,helper,blob,pins,browser:version,baselineEvidence:"49043755336/e3db78eed3bde4ff6fa7990d5f9dbb9d99b9b41c6601aaf9aa2fbfeef4d561d2",
    run:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,source:"normal live UI, synthetic session query & unsent draft, static GETs only, no socket server",
    verdict,contracts,originals,faults,results});
  const raw=fs.readFileSync(path.join(out,"workbench-drawer-focus-arms.json"));
  const chunks=gzipSync(raw).toString("base64").match(/.{1,3000}/g)||[];
  console.log("DRAWER_RECEIPT_HEADER "+JSON.stringify({sha256:sha(raw),chunks:chunks.length,rawBytes:raw.length}));
  chunks.forEach((c,i)=>console.log("DRAWER_RECEIPT_PART "+(i+1)+"/"+chunks.length+" "+c));
  console.log(JSON.stringify({app:APP,helper,verdict,contracts,originals,faults}));
}
