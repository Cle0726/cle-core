#!/usr/bin/env node
// Pinned two-arm hosted observation. No fixture RPC or real engines; public model injection only, never change browser focus.
// Synthetic board snapshots through the existing public model; no backend or voice action.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";

const OLD = "acc9fc7ed986199acbda60ef417edb00c94e9c85", NEW="6cd38fbf7b80ab5e2ebde4980f9adb6469420823";
const FIRST_RED="fdfcf9006b815cd0899af7ae9a1e082ba49f22b7", FIRST_HELPER="27fa9c8235417ebf409e46f6f308ae08ee037f8d";
const SCRIPT = "tools/pr-shots/metre-score-voice-focus-arms.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const pins = {
  "apps/metre-web/src/components/metre-app.ts": "d2bd1cd9cbe1efa9d7544342e56999293881a29d",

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
const APP=event.inputs?.sha; assert.ok(APP===OLD || APP===NEW); const candidate=APP===NEW;
const layoutPath="apps/metre-web/src/components/ensemble/metre-ensemble-board.ts",testPath=layoutPath.replace(/\.ts$/,".test.ts");
Object.assign(pins,{[layoutPath]:candidate?"6ed5cd52839e05d04c1a065438c48bb18c019330":"95318d59655102c4eb2eedce04cdc2cc345cecae",[testPath]:candidate?"14eb4be576479150e4454c144ad03777d19f9775":"e0e8a5d2921295650bab0f222dee38784f16816c"});
assert.equal(event.inputs.script, SCRIPT);
const helper = process.env.GITHUB_SHA;
assert.match(helper, /^[0-9a-f]{40}$/);
assert.equal(git("rev-parse", "HEAD"), APP);
assert.equal(git("rev-list", "--parents", "-n1", helper), helper + " " + FIRST_HELPER);
assert.equal(git("rev-parse",FIRST_HELPER+"^"),OLD);
assert.equal(git("rev-parse",FIRST_HELPER+":"+SCRIPT),"a4ff7f1134cf2bb02b287e0dbb7889324316d291");
assert.equal(git("diff","--name-status","--no-renames",FIRST_HELPER,helper),"M\t"+SCRIPT);
assert.equal(git("diff", "--name-status", "--no-renames", OLD, helper), "A\t" + SCRIPT);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
for (const [p, id] of Object.entries(pins)) {
  assert.equal(git("rev-parse", APP + ":" + p), id);
  assert.equal(git("hash-object", "--no-filters", p), id);
}
if(candidate){assert.equal(git("rev-list","--parents","-n1",NEW),NEW+" "+FIRST_RED);assert.equal(git("rev-parse",FIRST_RED+"^"),OLD);
  assert.deepEqual(git("diff","--name-only","--no-renames",FIRST_RED,NEW).split("\n").sort(),[layoutPath,testPath].sort());
  assert.deepEqual(git("diff","--name-only","--no-renames",OLD,NEW).split("\n").sort(),[layoutPath,testPath].sort());}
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
const SESSION = "agent:main:score-focus";
const URL_PATH = "/metre/?theme=day&session=agent%3Amain%3Ascore-focus";
const types = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml", ".png":"image/png", ".woff2":"font/woff2", ".woff":"font/woff", ".json":"application/json" };
const sha = x => createHash("sha256").update(x).digest("hex");
const paint = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const results = [], originals = [], faults = [], contracts=[];
const write = (name, data) => fs.writeFileSync(path.join(out, name), JSON.stringify(data, null, 2) + "\n");


const rawVoice=(id,title,mark)=>({threadId:id,parentThreadId:null,title,external:false,provider:null,mark,
  endedAt:null,model:null,status:null,doing:mark==="run",startedAt:null,requestAt:null,usage:{inputTokens:0,outputTokens:0,totalTokens:0,points:0}});
function snapshot(ids,rename,thin) {
  const voices=ids.map(id=>rawVoice(id,id==="B"?rename:id,thin&&["A","B"].includes(id)?"wait":"run"));
  if(thin)return {voices,pendingCount:voices.filter(v=>v.mark==="wait").length,loading:false,stale:false};
  return {generatedAt:1,rawCount:0,lastSequence:0,voices,pending:[],changes:[],measures:[],errors:[],plan:[],usage:{inputTokens:0,outputTokens:0,totalTokens:0,points:0}};
}
async function normalNet(ctx,r) {
  await ctx.route("**/*",async route=>{
    const req=route.request(),u=new URL(req.url());r.http.push([req.method(),u.pathname]);
    if(req.method()!=="GET" || u.origin!==ORIGIN || !u.pathname.startsWith("/metre/")){
      r.invalid.push("denied "+req.method()+" "+u.pathname);return route.abort();}
    if(u.pathname==="/metre/control-ui-config.json")return route.fulfill({json:{metreWebEnabled:true,basePath:"/metre"}});
    const f=path.resolve(dist,decodeURIComponent(u.pathname.slice(7))||"index.html");
    if(!f.startsWith(dist+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
      r.invalid.push("denied path "+u.pathname);return route.abort();}
    return route.fulfill({contentType:types[path.extname(f)]||"application/octet-stream",body:fs.readFileSync(f)});
  });
  // No server opened, no connectToServer, no challenge or successful hello. A quiet intercepted
  // attempt avoids artificial reconnect repaints; any attempted wire frame fails the case.
  await ctx.routeWebSocket("**",ws=>{
    r.sockets.push(ws.url());if(ws.url()!==ORIGIN.replace("http:","ws:")+"/")r.invalid.push("unexpected WS URL");
    ws.onMessage(()=>r.invalid.push("outbound socket frame"));
  });
}
async function naturalTab(page,loc) {
  for(let n=0;n<=90;n++){
    if(await loc.evaluate(el=>el.matches(":focus")))return n;
    await page.keyboard.press("Tab");
  }
  throw Error("natural focus never reached requested control");
}
async function publish(page,ids,rename,thin){
  await page.evaluate(async ({source,session})=>{
    const app=document.querySelector("metre-app");
    // Set only the documented model, no real connection or service ports. Never touch focus,
    // row order, private properties, DOM attributes or children.
    app.model={connection:"disconnected",selectedKey:session,sessions:[],boardSnapshot:source};
    window.__scoreSeed=source;
    await app.updateComplete;
    const board=app.shadowRoot.querySelector("metre-ensemble-board");
    if(board){await board.updateComplete;await board.updateComplete;}
  },{source:snapshot(ids,rename,thin),session:SESSION});await paint(page);
}
function readDom() {
  const app=document.querySelector("metre-app"),root=app.shadowRoot,board=root.querySelector("metre-ensemble-board"),sh=board.shadowRoot,o=window.__scoreObs;
  let f=document.activeElement;while(f?.shadowRoot?.activeElement)f=f.shadowRoot.activeElement;
  const list=sh.querySelector('[role="listbox"]'),all=Array.from(sh.querySelectorAll('[role="option"]'));
  const rect=e=>{const r=e?.getBoundingClientRect();return r?{x:r.x,y:r.y,w:r.width,h:r.height}:null;};
  return {url:location.pathname+location.search,selectedKey:app.model.selectedKey,seedIntact:app.model.boardSnapshot===window.__scoreSeed,
    connection:app.model.connection,live:board.useLiveDetails,boardRetained:o.board===board,rawCount:app.model.boardSnapshot.voices.length,
    rows:all.map(e=>({id:e.dataset.threadId,title:e.querySelector(".title").textContent,tab:e.tabIndex,
      selected:e.getAttribute("aria-selected"),focused:f===e,originalB:e===o.b,rect:rect(e)})),
    focusedId:all.find(e=>f===e)?.dataset.threadId??null,openerFocus:f===o.opener,badgeFocus:f?.matches?.(".pending-badge")||false,
    vacant:!f||f===document.body||f===document.documentElement,focusTag:f?.localName||null,
    selection:all.filter(e=>e.getAttribute("aria-selected")==="true").map(e=>e.dataset.threadId),roving:all.filter(e=>e.tabIndex===0).map(e=>e.dataset.threadId),
    listPresent:!!list,badgePressed:sh.querySelector(".pending-badge")?.getAttribute("aria-pressed")??null,
    empty:sh.querySelector(".empty-state")?.textContent??null,scroll:[scrollX,scrollY],mutations:[...o.mutations],focusTrail:[...o.focusTrail]};
}
async function axState(cdp,dom) {
  const tree=(await cdp.send("Accessibility.getFullAXTree")).nodes;
  const ax=[];const seen=new Set();
  for(const r of dom.rows){
    assert.match(r.id,/^[0-9A-Z]+$/);
    const expression='document.querySelector("metre-app").shadowRoot.querySelector("metre-ensemble-board").shadowRoot.querySelector(\'[role="option"][data-thread-id="'+r.id+'"]\')';
    const ev=await cdp.send("Runtime.evaluate",{expression,objectGroup:"score-ax"});
    assert.ok(ev.result.objectId&&!ev.exceptionDetails);
    const node=(await cdp.send("DOM.describeNode",{objectId:ev.result.objectId})).node;
    const m=tree.find(x=>x.backendDOMNodeId===node.backendNodeId);
    assert.ok(m&&!m.ignored&&m.role?.value==="option","AX option must come from the same actual row");
    const get=k=>(m.properties||[]).find(p=>p.name===k)?.value?.value??false;
    ax.push({id:r.id,backendId:node.backendNodeId,role:m.role.value,name:m.name?.value??"",selected:get("selected"),focused:get("focused")});
    assert.ok(!seen.has(node.backendNodeId));seen.add(node.backendNodeId);
  }
  if(dom.rows.length)await cdp.send("Runtime.releaseObjectGroup",{objectGroup:"score-ax"});
  assert.deepEqual(ax.filter(x=>x.selected).map(x=>x.id),dom.selection,"AX/DOM selection mismatch");
  assert.deepEqual(ax.filter(x=>x.focused).map(x=>x.id),dom.focusedId?[dom.focusedId]:[],"AX focus mismatch");
  return ax;
}
async function exercise(browser,id){
  const thin=id==="legacy-pending",ctx=await browser.newContext({viewport:{width:1280,height:900},locale:"zh-CN",deviceScaleFactor:1,
    reducedMotion:"reduce",colorScheme:"light",serviceWorkers:"block",acceptDownloads:false});
  const r={id,thin,stages:[],invalid:[],errors:[],sockets:[],http:[],checks:[],complete:false};
  results.push(r);
  try{
    await normalNet(ctx,r);const page=await ctx.newPage();page.setDefaultTimeout(10000);
    page.on("pageerror",e=>r.errors.push(e.message));page.on("popup",()=>r.invalid.push("popup"));page.on("download",()=>r.invalid.push("download"));
    const cdp=await ctx.newCDPSession(page);await cdp.send("DOM.enable");await cdp.send("Accessibility.enable");
    await page.goto(ORIGIN+URL_PATH);
    await page.waitForFunction(()=>window.Pinkie?.metreWeb?.ready&&document.querySelector("metre-app")?.shadowRoot?.querySelector("metre-topbar"));
    const opener=page.locator("metre-topbar").getByRole("button",{name:"总谱",exact:true});
    await opener.evaluate(b=>{
      const o=window.__scoreObs={opener:b,board:null,b:null,mutations:[],focusTrail:[],keys:[],intents:[],clicks:[]};
      document.addEventListener("keydown",e=>o.keys.push({key:e.key,trusted:e.isTrusted}),true);
      document.addEventListener("click",e=>{const p=e.composedPath(),btn=p.find(n=>n instanceof HTMLButtonElement);
        o.clicks.push({opener:p.includes(b),badge:btn?.classList.contains("pending-badge")??false,trusted:e.isTrusted,detail:e.detail,passiveScoreTitle:p[0]===o.board?.shadowRoot.querySelector("h2.board-title")&&!btn});},true);
      for(const type of ["metre-board-select-thread","metre-board-open-pending","metre-session-jump","metre-board-refresh","metre-board-pause","metre-board-stop-all",
        "metre-board-open-voice","metre-waiting-answer","metre-send-message","metre-composer-submit","submit"]){
        document.addEventListener(type,e=>{o.intents.push(type);e.stopImmediatePropagation();if(e.cancelable)e.preventDefault();},true);
      }
    });
    const first=thin?["A","B","R"]:(id==="move-focused"||id==="outside-move-pulse")?["A","B","C","D"]:["A","B","C"];
    await publish(page,first,"B",thin);await opener.click();
    const board=page.locator("metre-ensemble-board");await board.waitFor();await page.evaluate(()=>document.fonts.ready.then(()=>undefined));await paint(page);
    await board.evaluate(el=>{
      const o=window.__scoreObs;o.board=el;const sh=el.shadowRoot,ls=sh.querySelector('[role="listbox"]');
      if(!ls)throw Error("normal Score entry has no seeded listbox");
      sh.addEventListener("focusin",e=>{const n=e.composedPath()[0];o.focusTrail.push({kind:"in",id:n.dataset?.threadId??null,tag:n.localName});},true);
      sh.addEventListener("focusout",e=>{const n=e.composedPath()[0];o.focusTrail.push({kind:"out",id:n.dataset?.threadId??null,tag:n.localName});},true);
      // Observe child operations as well as index changes: an index change alone is not
      // evidence that Chromium removed/reinserted the focused node itself.
      const mo=new MutationObserver(ms=>{for(const m of ms)for(const [kind,nodes] of [["remove",m.removedNodes],["add",m.addedNodes]]){
        for(const n of nodes)if(n instanceof Element&&n.matches('[role="option"]'))o.mutations.push({kind,id:n.dataset.threadId,originalB:n===o.b});}});
      mo.observe(ls,{childList:true});o.mo=mo;
    });
    const check=(name,pass,data)=>{r.checks.push({name,pass:!!pass,...(data?{data}:{})});};
    const take=async name=>{
      await paint(page);const d=await page.evaluate(readDom);assert.equal(d.url,URL_PATH);assert.equal(d.selectedKey,SESSION);
      assert.equal(d.connection,"disconnected");assert.ok(d.boardRetained&&d.seedIntact,"public synthetic source was not retained");
      assert.equal(d.live,!thin,"distinguish full Score from original projected control model");assert.deepEqual(d.roving,d.selection);
      const ax=await axState(cdp,d);
      const file=(candidate?"candidate":"baseline")+"-score-"+id+"-"+name+".png";
      const original={name:file,sha256:sha(await page.screenshot({path:path.join(out,file)}))};originals.push(original);
      const after=await page.evaluate(readDom);assert.deepEqual([after.focusedId,after.openerFocus,after.rows,after.scroll],[d.focusedId,d.openerFocus,d.rows,d.scroll],"focus/geometry changed during capture");
      const st={name,...d,ax,original};r.stages.push(st);return st;
    };
    const ids=s=>s.rows.map(v=>v.id);
    const isOnly=(s,name)=>s.selection.length===1&&s.selection[0]===name&&s.roving.length===1&&s.roving[0]===name;
    r.tabToA=await naturalTab(page,board.locator('[role="option"][data-thread-id="A"]'));
    await page.keyboard.press("ArrowDown");await paint(page);
    await board.evaluate(el=>{const o=window.__scoreObs;o.b=el.shadowRoot.querySelector('[data-thread-id="B"]');});
    const start=await take("B-focused");assert.ok(start.focusedId==="B"&&isOnly(start,"B")&&start.rows.find(v=>v.id==="B").originalB);
    if(id==="front-edit"||id==="outside"){
      if(id==="outside"){r.tabToOuter=await naturalTab(page,opener);const outer=await take("topbar-focused");assert.ok(outer.openerFocus);}
      for(const [name,next] of [["drop-A",["B","C"]],["restore-A",["A","B","C"]],["prepend-0",["0","A","B","C"]]]){
        await publish(page,next,"B",false);const d=await take(name);assert.deepEqual(ids(d),next);
        const want=candidate?"B":next[1];
        check(name+" selected/roving",isOnly(d,want));
        check(name+" focus owner",id==="outside"?d.openerFocus:d.focusedId===want);
        if(candidate)check(name+" retains B DOM and AX backend ID",d.rows.find(v=>v.id==="B").originalB&&d.ax.find(v=>v.id==="B").backendId===start.ax.find(v=>v.id==="B").backendId);
      }
    }else if(id==="move-focused"){
      for(const [label,title,order] of [["B-to-tail","Z",["A","C","D","B"]],["B-to-head","00",["B","A","C","D"]]]){
        await page.evaluate(()=>{window.__scoreObs.mutations.length=0;window.__scoreObs.focusTrail.length=0;});
        await publish(page,first,title,false);const d=await take(label);
        assert.deepEqual(ids(d),order);const b=d.rows.find(e=>e.id==="B"),tracked=d.mutations.filter(m=>m.originalB);
        if(candidate){
          check(label+" same DOM and AX id",b.originalB&&d.ax.find(x=>x.id==="B").backendId===start.ax.find(x=>x.id==="B").backendId);
          check(label+" actual original B removal+insertion witnessed",["remove","add"].every(k=>tracked.some(m=>m.kind===k)),tracked);
          check(label+" no lost native focus after DOM move",d.focusedId==="B",{actual:d.focusedId,vacant:d.vacant,focusTag:d.focusTag});
          check(label+" correct roving and AX selected",isOnly(d,"B"));
        }else{
          check(label+" stock position retarget",d.focusedId===order[1]&&isOnly(d,order[1])&&!b.originalB);
        }
      }
    }else if(id==="outside-move-pulse"){
      // Before-refresh control only. Real browser Tab to the opener, then a real click on
      // passive Score text. Never fake a same-stack handoff via focus()/blur() or DOM hooks.
      r.tabToOuter=await naturalTab(page,opener);
      const outer=await take("topbar-focused");assert.ok(outer.openerFocus&&!outer.vacant);
      const movedOutside=async (label,title,order,vacant)=>{
        await page.evaluate(()=>{window.__scoreObs.mutations.length=0;window.__scoreObs.focusTrail.length=0;});
        await publish(page,first,title,false);const d=await take(label);
        assert.deepEqual(ids(d),order);
        check(label+" preserves outside owner",vacant?d.vacant&&!d.openerFocus:d.openerFocus&&!d.vacant);
        check(label+" no transient option focus",!d.focusTrail.some(e=>e.kind==="in"&&e.id!==null));
        check(label+" preserves correct nonfocused tab entry and AX selection",isOnly(d,candidate?"B":order[1])&&d.focusedId===null);
        if(candidate){
          const b=d.rows.find(e=>e.id==="B"),tracked=d.mutations.filter(m=>m.originalB);
          check(label+" original B physically moved",["remove","add"].every(k=>tracked.some(m=>m.kind===k)),tracked);
          check(label+" same B DOM and AX identity",b.originalB&&d.ax.find(x=>x.id==="B").backendId===start.ax.find(x=>x.id==="B").backendId);
        }
      };
      await movedOutside("topbar-B-to-tail","Z",["A","C","D","B"],false);
      const passive=board.locator("h2.board-title");
      assert.equal(await passive.count(),1);
      assert.ok(await passive.evaluate(h=>h.textContent.trim()==="总谱"&&h.tabIndex===-1&&!h.closest('button,a[href],input,select,textarea,[tabindex],[contenteditable="true"],[role="button"]')));
      await passive.click();const neutral=await take("passive-heading-after-topbar");
      assert.ok(neutral.vacant&&!neutral.openerFocus&&neutral.focusedId===null,"passive native click must really relinquish keyboard focus before republish");
      await movedOutside("vacant-B-to-head","00",["B","A","C","D"],true);
    }else if(id==="fallback"){
      await publish(page,["A","C"],"B",false);const d=await take("B-removed");check("removed B leaves C as surviving Tab entry (no forced focus assertion)",isOnly(d,"C"));
      await publish(page,[],"B",false);const empty=await take("empty");check("empty removes all options without activation",empty.rows.length===0&&!empty.listPresent&&empty.empty==="当前没有活跃声部");
      await publish(page,["D"],"B",false);const one=await take("new-D");check("fresh singleton has one tab stop and selection",isOnly(one,"D"));
    }else{
      const badge=board.locator("button.pending-badge");
      assert.equal(start.badgePressed,"false");assert.deepEqual(ids(start),["A","B","R"]);
      r.tabToBadge=await naturalTab(page,badge);await page.keyboard.press("Enter");const filtered=await take("pending-only");
      check("native legacy pending-only resets to first waiting row and keeps filter focus",filtered.badgePressed==="true"&&filtered.badgeFocus&&ids(filtered).join(",")==="A,B"&&isOnly(filtered,"A"));
      await publish(page,["B","R"],"B",true);const shrink=await take("pending-shrink");
      check("removed marked row falls back only to remaining marked ID, filter retains focus",shrink.badgeFocus&&isOnly(shrink,"B")&&ids(shrink).join(",")==="B");
      await page.keyboard.press("Enter");const unfiltered=await take("all-again");
      check("original pending-only toggle off keeps first row and all visible voices",unfiltered.badgePressed==="false"&&unfiltered.badgeFocus&&isOnly(unfiltered,"B")&&ids(unfiltered).join(",")==="B,R");
    }
    r.interactions=await page.evaluate(()=>{const {keys,clicks,intents}=window.__scoreObs;return {keys,clicks,intents};});
    assert.deepEqual(r.interactions.intents,[]);
    if(id==="outside-move-pulse"){
      const [open,neutral]=r.interactions.clicks;assert.equal(r.interactions.clicks.length,2);
      assert.ok(open.trusted&&open.opener&&open.detail>0&&!open.passiveScoreTitle);
      assert.ok(neutral.trusted&&neutral.passiveScoreTitle&&neutral.detail>0&&!neutral.opener&&!neutral.badge);
    }else{
      assert.equal(r.interactions.clicks.length,thin?3:1);
      assert.ok(r.interactions.clicks.every((c,i)=>c.trusted&&(i===0?c.opener&&c.detail>0:c.badge&&c.detail===0)));
    }
    assert.equal(r.interactions.keys.filter(k=>k.key==="ArrowDown").length,1);
    assert.ok(r.interactions.keys.every(k=>k.trusted&&(k.key==="Tab"||k.key==="ArrowDown"||thin&&k.key==="Enter")));
    assert.ok(r.sockets.length>0);assert.deepEqual(r.invalid,[]);assert.deepEqual(r.errors,[]);
    r.complete=true;
  }finally{await ctx.close();}
}
let browser,version=null,verdict="INCOMPLETE";
try{
  browser=await chromium.launch({headless:true});version=browser.version();
  for(const id of ["front-edit","move-focused","outside","fallback","legacy-pending","outside-move-pulse"]){
    try{await exercise(browser,id);}catch(e){faults.push({id,error:String(e?.stack||e)});}
  }
  const complete=results.length===6&&results.every(r=>r.complete)&&faults.length===0;
  const failed=results.flatMap(r=>r.checks.filter(c=>!c.pass).map(c=>({id:r.id,...c})));
  verdict=!complete?"INCOMPLETE":failed.length?"FOCUS_CONTRACT_FAILED":candidate?"CANDIDATE_FOCUS_PASS":"BASELINE_RETARGETING_CONFIRMED";
  if(!complete||failed.length)process.exitCode=1;
}catch(e){faults.push({id:"runner",error:String(e?.stack||e)});process.exitCode=1;}
finally{
  await browser?.close();
  write("score-voice-focus-receipt.json",{schema:1,app:APP,helper,blob,pins,browser:version,run:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,
    provenance:"real topbar Score; public synthetic raw/projection snapshots; offline; no approvals, speech, engine, session action or writes",
    verdict,originals,faults,results});
  const raw=fs.readFileSync(path.join(out,"score-voice-focus-receipt.json")),chunks=gzipSync(raw).toString("base64").match(/.{1,3000}/g)||[];
  console.log("SCORE_RECEIPT_HEADER "+JSON.stringify({sha256:sha(raw),chunks:chunks.length,rawBytes:raw.length}));
  chunks.forEach((part,i)=>console.log("SCORE_RECEIPT_PART "+(i+1)+"/"+chunks.length+" "+part));
  console.log(JSON.stringify({app:APP,helper,verdict,faults,failed:results.flatMap(r=>r.checks.filter(c=>!c.pass).map(c=>({id:r.id,...c}))),originals}));
}
