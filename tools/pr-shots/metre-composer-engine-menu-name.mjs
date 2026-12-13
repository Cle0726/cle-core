#!/usr/bin/env node
// CI only. Mount the actual production MetreApp with its default disconnected
// room model, real composer leading slot and its shared picker. Not main.ts/gateway boot.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const BASE = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const FIX = "ba6560cdb67d80dfc7458bb98ef1c6dcf691355a";
const SCRIPT = "tools/pr-shots/metre-composer-engine-menu-name.mjs";
const WORKFLOW = ".github/workflows/pr-shots.yml";
const APP = "apps/metre-web", ENTRY = APP + "/src/components/metre-app.ts";
const FILE = APP + "/src/components/engine-menu/metre-engine-menu.ts";
const TEST = FILE.replace(/\.ts$/, ".test.ts");
const PINS = new Map([
  [BASE, ["7b5810ee717ec8b0086b1b926405405f0c9222bf", "6abdf66de8a293b7a887afde9fed04920cc86f24", "50e08b6c421849c79754ce5720ef008519af3751"]],
  [FIX, ["db836f442317f360bb0b1b1be26bf0758e25c057", "02fa045056086ae2fb2ae1dbfcfeca7cec419fa8", "96b2957d710dc1ac5d8b1b33e8394e4d75d85344"]],
]);
const here = fileURLToPath(import.meta.url), repo = path.resolve(path.dirname(here), "../..");
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding:"utf8" });
const rev = (s) => git("rev-parse", "--verify", s).trim();
const hash = (buf) => createHash("sha256").update(buf).digest("hex");
const origin = "http://127.0.0.1:18137";
const out = path.join(repo, "shots");

function provenance() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.RUNNER_OS, "Linux");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  assert.deepEqual(process.argv.slice(2), ["--out","shots"]);
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const head = rev("HEAD"), helper = process.env.GITHUB_SHA;
  assert(PINS.has(head) && event.inputs.sha === head && event.inputs.mode === "bare" && event.inputs.script === SCRIPT);
  assert.match(helper ?? "", /^[a-f0-9]{40}$/);
  assert.equal(rev(helper + ":" + WORKFLOW), "b253e7f045362eb642041dd27b5e2374ef8cfe12");
  assert.equal(rev(head + ":" + WORKFLOW), rev(helper + ":" + WORKFLOW));
  assert.equal(git("rev-list","--parents","-n","1",helper).trim(), helper + " " + BASE);
  assert.equal(git("diff","--name-only",BASE,helper).trim(), SCRIPT);
  assert.equal(git("hash-object","--no-filters",SCRIPT).trim(),rev(helper+":"+SCRIPT));
  assert.equal(git("status","--porcelain","--untracked-files=all","--",APP,"pnpm-lock.yaml").trim(),"");
  if (head === FIX) {
    assert.equal(git("rev-list","--parents","-n","1",head).trim(), head + " " + BASE);
    assert.deepEqual(git("diff","--name-only",BASE,head).trim().split("\n").sort(),[FILE,TEST].sort());
  }
  for (const ref of new Set([BASE,head])) {
    const [tree,src,test] = PINS.get(ref);
    for (const [file, id] of [[APP,tree],[FILE,src],[TEST,test],[ENTRY,"d2bd1cd9cbe1efa9d7544342e56999293881a29d"],
      [APP+"/src/components/composer/metre-composer-bar.ts","136d8e512cf8582977ba7bf4f20e079b88d4215f"],["pnpm-lock.yaml","bf3b9ff2ceccbdd1b29a58b0d30b6439694b3ae9"]]) {
      assert.equal(rev(ref+":"+file),id);
      if (file !== APP && ref===head) assert.equal(git("hash-object","--no-filters",file).trim(),id);
    }
  }
  console.log("PROVENANCE",JSON.stringify({head,helper,workflow:rev(head+":"+WORKFLOW),helperSHA256:hash(fs.readFileSync(here)),pins:PINS.get(head),runId:process.env.GITHUB_RUN_ID}));
  return head;
}

async function bundle(ref) {
  const { build }=await import("esbuild");
  const exact=git("show",ref+":"+FILE), absolute=path.join(repo,FILE);
  const result=await build({
    absWorkingDir:repo, entryPoints:[ENTRY], bundle:true, write:false, format:"iife", platform:"browser",
    conditions:["browser","production"],define:{"process.env.NODE_ENV":'"production"'},loader:{".css":"text"},
    target:"es2022",tsconfig:APP+"/tsconfig.json",sourcemap:false,logLevel:"silent",metafile:true,
    plugins:[{name:"pin-menu-product",setup(b){
      b.onLoad({filter:/metre-engine-menu\.ts$/},(args)=>{
        assert.equal(args.path,absolute); return {contents:exact,resolveDir:path.dirname(absolute),loader:"ts"};
      });
    }}],
  });
  const inputs=Object.keys(result.metafile.inputs);
  assert([ENTRY,FILE,APP+"/src/components/engine-menu/engine-menu-controller.ts",APP+"/src/components/composer/metre-composer-bar.ts"].every(p=>inputs.includes(p)));
  assert(!inputs.includes(APP+"/src/main.ts"));
  assert(inputs.every(p=>p.startsWith(APP+"/")||p.includes("node_modules/")));
  assert.equal(result.outputFiles.length,1);
  const bytes=result.outputFiles[0].contents;
  console.log("BUNDLE",JSON.stringify({ref,sha256:hash(bytes),bytes:bytes.length,inputs:inputs.length}));
  return result.outputFiles[0].text;
}

const styles=["tokens","app-surface","layout-shell","motion","theme-accessibility"].map(f=>fs.readFileSync(path.join(repo,APP,"src/styles",f+".css"),"utf8")).join("\n");
const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>引擎菜单验证</title><style>'
  +styles+'</style></head><body><metre-app></metre-app><script src="/metre-app.js"></script></body></html>';

const state={engines:[{id:"demo",label:"示例引擎",kind:"built-in",available:true,
  models:[{id:"sample",label:"示例模型"},{id:"extra",label:"备用模型"}]}],selectedEngineId:"demo",selectedModelId:"sample"};
const key="agent:main:menu-name-fixture";
const rows=["示例引擎","示例模型","备用模型"];
const selectors=[".row",".model-row:first-child",".model-row:nth-child(2)"];
const traceSelector="document.querySelector('metre-app').shadowRoot.querySelector('metre-composer-bar > metre-engine-menu[slot=leading]').shadowRoot";
function prop(n,name){return n.properties?.find(p=>p.name===name)?.value?.value;}
async function ax(cdp,tree,selector){
  const {result}=await cdp.send("Runtime.evaluate",{expression:traceSelector+".querySelector("+JSON.stringify(selector)+")"});
  assert(result.objectId,"AX control absent: "+selector);
  try {
    const {node}=await cdp.send("DOM.describeNode",{objectId:result.objectId});
    const hits=tree.filter(n=>n.backendDOMNodeId===node.backendNodeId&&!n.ignored);assert.equal(hits.length,1);
    const n=hits[0];
    return {id:n.nodeId,parent:n.parentId,role:n.role?.value,name:n.name?.value??"",checked:String(prop(n,"checked")??""),focused:!!prop(n,"focused")};
  } finally {await cdp.send("Runtime.releaseObject",{objectId:result.objectId});}
}
async function witness(browser,ref,tag,code,kind) {
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,
    colorScheme:"light",reducedMotion:"reduce",locale:"zh-CN",serviceWorkers:"block"});
  try {
    const loads=[],blocked=[],errors=[];
    const allowed=new Map([[origin+"/metre/",["text/html; charset=utf-8",html]],[origin+"/metre-app.js",["application/javascript; charset=utf-8",code]]]);
    await context.routeWebSocket(/.*/,ws=>{blocked.push("WebSocket");return ws.close();});
    await context.route("**/*",async route=>{
      const req=route.request(),v=allowed.get(req.url());
      if(req.method()!=="GET"||!v){blocked.push([req.method(),req.url()]);return route.abort();}
      loads.push(req.url());return route.fulfill({status:200,contentType:v[0],body:v[1],headers:{"Cache-Control":"no-store",
        "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'"}});
    });
    const page=await context.newPage();page.setDefaultTimeout(8000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.seen={clicks:[],keys:[],actions:[],csp:[]};
      window.deep=()=>{let el=document.activeElement;while(el?.shadowRoot?.activeElement)el=el.shadowRoot.activeElement;return el;};
      window.addEventListener("click",e=>{
        const b=e.composedPath().find(n=>n instanceof HTMLButtonElement);
        window.seen.clicks.push({chip:b?.dataset.testid??null,trusted:e.isTrusted});
      },true);
      window.addEventListener("keydown",e=>window.seen.keys.push({key:e.key,trusted:e.isTrusted}),true);
      for (const n of ["engine-select","engine-model-select","submit","input","metre-new-session","metre-composer-submit",
        "metre-composer-abort","metre-compare-start","metre-compare-abort","metre-session-jump","ask-answer","ask-skip"]){
        window.addEventListener(n,()=>window.seen.actions.push(n),true);
      }
      window.addEventListener("securitypolicyviolation",e=>window.seen.csp.push(e.violatedDirective));
    });
    await page.goto(origin+"/metre/",{waitUntil:"load"});
    const app=page.locator("metre-app");
    await app.evaluate(async(el,{key,state})=>{
      // No action callback or transport is constructed; only a disconnected, synthetic room.
      el.model={sessions:[{key,label:"离线演示",updatedAt:1700000000000}],connection:"disconnected",selectedKey:key,engineMenuState:state};
      await el.updateComplete;
    },{key,state});
    const composer=app.locator("metre-composer-bar"),picker=composer.locator('metre-engine-menu[slot="leading"]');
    const opener=picker.locator('[data-testid="'+kind+'-chip"]'),panel=picker.locator('[role="menu"]');
    const identity=()=>picker.evaluate(el=>el.isConnected && el===window.originalPicker
      && el.parentElement===window.originalComposer && el.assignedSlot===el.parentElement.shadowRoot.querySelector('slot[name="leading"]'));
    await opener.waitFor({state:"visible"});
    await picker.evaluate(el=>{window.originalPicker=el;window.originalComposer=el.parentElement;});
    await opener.evaluate(el=>{window.originalChip=el;});
    assert(await identity());
    assert.equal(await panel.count(),0);
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    const shots=[];
    const snap=async(locator,phase)=>{
      const geometry=await locator.boundingBox();
      assert(geometry && geometry.width>0 && geometry.height>0);
      const filename=[tag,kind,phase].join("-")+".png";
      const png=await locator.screenshot({path:path.join(out,filename),animations:"disabled"});
      const sha256=hash(png);shots.push({phase,sha256,geometry});
      console.log("MENU_SHOT",JSON.stringify({ref,tag,kind,phase,filename,sha256,geometry}));
    };
    await snap(picker,"closed-before");
    await opener.click();
    await panel.waitFor({state:"visible"});
    assert(await identity());
    assert.equal(await opener.getAttribute("aria-expanded"),"true");
    const cdp=await context.newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const {nodes}=await cdp.send("Accessibility.getFullAXTree");
    const menu=await ax(cdp,nodes,'.menu');
    const axRows=[];for(const sel of selectors)axRows.push(await ax(cdp,nodes,sel));
    const byId=new Map(nodes.map(n=>[n.nodeId,n]));
    const belongsToMenu=n=>{
      let parent=n.parent;
      const seen=new Set();
      while(parent && !seen.has(parent)){if(parent===menu.id)return true;seen.add(parent);parent=byId.get(parent)?.parentId;}
      return false;
    };
    console.log("MENU_AX",JSON.stringify({ref,tag,kind,menu,axRows}));
    assert.equal(menu.role,"menu");assert.equal(menu.name,ref===FIX?"引擎与模型":"");
    assert(axRows.every(belongsToMenu),"not all three options are descendants of this menu in the Chromium AX tree");
    assert.deepEqual(axRows.map(n=>n.role),["menuitemradio","menuitemradio","menuitemradio"]);
    assert.deepEqual(axRows.map(n=>n.name),rows);
    assert.deepEqual(axRows.map(n=>n.checked),["true","true","false"]);
    assert.equal(await panel.locator("[role=menuitemradio]").count(),3);
    await snap(panel,"open");
    const focusedRow=panel.locator(".row");
    assert.equal(await opener.evaluate(el=>window.deep()===el && el===window.originalChip),true);
    // Move from the trigger to a real menu row without activating any row.
    const tabs=kind==="engine"?2:1;
    for(let i=0;i<tabs;i++)await page.keyboard.press("Tab");
    assert.equal(await focusedRow.evaluate(el=>window.deep()===el),true);
    const focusTree=await cdp.send("Accessibility.getFullAXTree");
    assert.equal((await ax(cdp,focusTree.nodes,".row")).focused,true);
    await snap(panel,"row-focused");
    await page.keyboard.press("Escape");
    await panel.waitFor({state:"detached"});
    await page.waitForFunction(()=>window.originalChip.isConnected && window.deep()===window.originalChip);
    assert.equal(await opener.getAttribute("aria-expanded"),"false");
    assert(await identity());
    await snap(picker,"closed-returned");
    const final=await app.evaluate(el=>({key:el.model.selectedKey,connection:el.model.connection,sessionCount:el.model.sessions.length,
      state:el.model.engineMenuState,scenario:el.scenarioSnapshot,hasPorts:!!el.model.rpc || !!el.model.onManualRetry,seen:window.seen}));
    assert.equal(final.key,key);assert.equal(final.connection,"disconnected");assert.equal(final.sessionCount,1);
    assert.deepEqual(final.state,state);assert.equal(final.scenario,null);assert.equal(final.hasPorts,false);
    assert.deepEqual(final.seen.clicks,[{chip:kind+"-chip",trusted:true}]);
    assert.deepEqual(final.seen.keys,[...Array(tabs).fill("Tab"),"Escape"].map(key=>({key,trusted:true})));
    assert.deepEqual(final.seen.actions,[]);assert.deepEqual(final.seen.csp,[]);
    assert.deepEqual(loads,[...allowed.keys()]);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    console.log("MENU_RESULT",JSON.stringify({ref,tag,kind,name:menu.name,rows:axRows.map(n=>({name:n.name,checked:n.checked})),
      tabs,returnVerified:true,room:final.key,seen:final.seen,loads,blocked,errors}));
    return shots;
  } finally {await context.close();}
}

const head=provenance();fs.mkdirSync(out,{recursive:true});
const targets=[];for(const [ref,tag] of (head===BASE?[[BASE,"stock"]]:[[BASE,"stock-control"],[FIX,"candidate"]])){
  targets.push([ref,tag,await bundle(ref)]);
}
const {chromium}=await import("playwright");const browser=await chromium.launch({headless:true});
try {
  console.log("CHROMIUM",browser.version());
  for(const kind of ["engine","model"]){
    let stock;
    for(const [ref,tag,code] of targets){
      const comparison=await witness(browser,ref,tag,code,kind);
      if(ref===BASE)stock=comparison;
      else {
        assert.deepEqual(comparison,stock,"menu/chips PNG bytes or geometry differ in equivalent state");
        console.log("MENU_PARITY",JSON.stringify({kind,comparison}));
      }
    }
  }
} finally {await browser.close();}
