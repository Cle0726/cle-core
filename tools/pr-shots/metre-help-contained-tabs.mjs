#!/usr/bin/env node
// CI only. Mount the actual production MetreApp with its default disconnected
// model, topbar, shortcut router and Help component. Not main.ts/gateway boot.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const BASE = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const FIX = "4f23d9205cc68850a7d617de2a1df75dd2e00dfb";
const SCRIPT = "tools/pr-shots/metre-help-contained-tabs.mjs";
const WORKFLOW = ".github/workflows/pr-shots.yml";
const APP = "apps/metre-web", ENTRY = APP + "/src/components/metre-app.ts";
const FILE = APP + "/src/components/shortcuts-help/metre-shortcuts-help.ts";
const TEST = FILE.replace(/\.ts$/, ".test.ts");
const PINS = new Map([
  [BASE, ["7b5810ee717ec8b0086b1b926405405f0c9222bf", "0ccb5f789c091c7ebd7d4998f3c6725828d7da4a", "511f6f703273aa912f2e1520cd44d7efe4f1e9b3"]],
  [FIX, ["c5f1285664c4db66ac1ce7c957ee834c8d1b3877", "a1cba70a9f2b39cffb304fed6e40ccedc66dc2ad", "052d76c7b90f04fe4342afe731cb76bca11683c1"]],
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
      [APP+"/src/components/topbar/metre-topbar.ts","3788f33b308364d725a504d1d554b48f6e59bdae"],["pnpm-lock.yaml","bf3b9ff2ceccbdd1b29a58b0d30b6439694b3ae9"]]) {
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
    plugins:[{name:"pin-help-product",setup(b){
      b.onLoad({filter:/metre-shortcuts-help\.ts$/},(args)=>{
        assert.equal(args.path,absolute); return {contents:exact,resolveDir:path.dirname(absolute),loader:"ts"};
      });
    }}],
  });
  const inputs=Object.keys(result.metafile.inputs);
  assert([ENTRY,FILE,APP+"/src/a11y/dialog-focus-return.ts",APP+"/src/components/topbar/metre-topbar.ts"].every(p=>inputs.includes(p)));
  assert(!inputs.includes(APP+"/src/main.ts"));
  assert(inputs.every(p=>p.startsWith(APP+"/")||p.includes("node_modules/")));
  assert.equal(result.outputFiles.length,1);
  const bytes=result.outputFiles[0].contents;
  console.log("BUNDLE",JSON.stringify({ref,sha256:hash(bytes),bytes:bytes.length,inputs:inputs.length}));
  return result.outputFiles[0].text;
}

const styles=["tokens","app-surface","layout-shell","motion","theme-accessibility"].map(f=>fs.readFileSync(path.join(repo,APP,"src/styles",f+".css"),"utf8")).join("\n");
const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>快捷键一览</title><style>'
  +styles+'</style></head><body><metre-app></metre-app><script src="/metre-app.js"></script></body></html>';

async function runCase(browser, ref, tag, bundleText, width, mode) {
  // Open at the real wide topbar even for the narrow case. Resize the same mounted dialog, not a clone.
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,colorScheme:"light",
    reducedMotion:"reduce",locale:"zh-CN",serviceWorkers:"block"});
  try {
    const loads=[],blocked=[],errors=[];
    const allowed=new Map([[origin+"/metre/",["text/html; charset=utf-8",html]],[origin+"/metre-app.js",["application/javascript; charset=utf-8",bundleText]]]);
    await context.routeWebSocket(/.*/,ws=>{blocked.push("WebSocket");return ws.close();});
    await context.route("**/*",async route=>{
      const req=route.request(), val=allowed.get(req.url());
      if(req.method()!=="GET"||!val){blocked.push([req.method(),req.url()]);return route.abort();}
      loads.push(req.url()); return route.fulfill({status:200,contentType:val[0],body:val[1],
        headers:{"Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'"}});
    });
    const page=await context.newPage(); page.setDefaultTimeout(8000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.trace={keys:[],clicks:[],actions:[],csp:[],opens:0};
      const desc=el=>el?[el.localName,el.id||"",el.getAttribute?.("aria-label")||"",el.className||""].map(String):null;
      window.deep=()=>{let el=document.activeElement;while(el?.shadowRoot?.activeElement)el=el.shadowRoot.activeElement;return el;};
      window.desc=desc;
      window.addEventListener("keydown",e=>window.trace.keys.push({event:e,origin:desc(e.composedPath()[0])}),true);
      window.addEventListener("click",e=>window.trace.clicks.push({origin:desc(e.composedPath()[0]),trusted:e.isTrusted}),true);
      window.addEventListener("metre-topbar-shortcuts-help",()=>window.trace.opens++,true);
      for(const name of ["submit","input","metre-new-session","metre-session-jump","metre-submit","metre-compare-start","metre-compare-abort",
        "metre-compare-reset","metre-topbar-pane-select","metre-topbar-settings","metre-topbar-notifications","ask-answer","ask-skip"]) {
        window.addEventListener(name,()=>window.trace.actions.push(name),true);
      }
      window.addEventListener("securitypolicyviolation",e=>window.trace.csp.push(e.violatedDirective));
    });
    await page.goto(origin+"/metre/",{waitUntil:"load"});
    const app=page.locator("metre-app"), opener=app.locator("metre-topbar").getByRole("button",{name:"快捷键一览",exact:true});
    const help=app.locator("metre-shortcuts-help"), panel=help.getByRole("dialog",{name:"快捷键一览",exact:true});
    const close=panel.getByRole("button",{name:"关闭",exact:true});
    await opener.waitFor({state:"visible"});
    assert(await app.evaluate(el=>el.scenarioSnapshot===null && el.model.selectedKey===null && el.model.sessions.length===0));
    await opener.evaluate(el=>window.originalOpener=el);
    await opener.click(); // trusted pointer event through the production topbar
    await close.waitFor({state:"visible"});
    await page.waitForFunction(()=>window.deep()?.classList.contains("close-button"));
    const sameHelp=await help.elementHandle();
    if(width!==1440) {
      await page.setViewportSize({width,height:900});
      await page.waitForFunction(()=>document.querySelector("metre-app").shadowRoot.querySelector("metre-live-layout")?.getAttribute("split-mode")==="overlay");
    }
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    assert(await help.evaluate((el,original)=>el===original,sameHelp));
    assert.equal(await close.evaluate(el=>window.deep()===el),true);
    const bounds=()=>panel.evaluate(el=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height];});
    const geometry=await bounds();
    const only=await panel.locator("button, a[href], input, select, textarea, [tabindex]").count();
    assert.equal(only,1);
    const labels=await panel.locator("h2,h3").allTextContents();
    assert(labels.length>1 && labels[0]==="快捷键一览");
    const shot=async (suffix)=>{
      const filename=[tag,width,mode,suffix].join("-")+".png";
      const png=await panel.screenshot({path:path.join(out,filename),animations:"disabled"});
      const sha256=hash(png);
      console.log("HELP_SHOT",JSON.stringify({ref,tag,width,mode,suffix,filename,sha256,geometry}));
      return sha256;
    };
    const openHash=await shot("open");
    let focusAfter=null, returnVerified=false;
    if(mode!=="escape-control"){
      const backwards=mode==="backward";
      await page.keyboard.press(backwards?"Shift+Tab":"Tab");
      const probe=await close.evaluate(el=>({same:window.deep()===el,deep:window.desc(window.deep()),docFocus:document.hasFocus(),
        keys:window.trace.keys.filter(k=>k.event.key==="Tab").map(k=>({trusted:k.event.isTrusted,shift:k.event.shiftKey,prevented:k.event.defaultPrevented,origin:k.origin}))}));
      console.log("TAB_OBSERVED",JSON.stringify({ref,tag,width,mode,probe}));
      assert.equal(probe.keys.length,1);
      assert.equal(probe.keys[0].origin[2],"关闭");
      assert.equal(probe.keys[0].trusted,true);
      assert.equal(probe.keys[0].shift,backwards);
      assert.equal(probe.keys[0].prevented,ref===FIX);
      // Document focus can move into Chromium's own UI at the final Tab stop.
      // That's a loss of modal keyboard focus too, but don't claim an app button there.
      assert.equal(probe.same && probe.docFocus,ref===FIX);
      assert.equal(await panel.count(),1);
      assert(await help.evaluate((el,original)=>el===original,sameHelp));
      assert.deepEqual(await bounds(),geometry);
      focusAfter=probe;
      await shot("after-tab");
    }
    if(mode==="escape-control"||ref===FIX) {
      // Direct open/Escape control also runs on stock, independent of an escaped Tab.
      await page.keyboard.press("Escape");
      await help.waitFor({state:"detached"});
      await page.waitForFunction(()=>window.originalOpener?.isConnected && window.deep()===window.originalOpener);
      returnVerified=true;
    }
    const audit=await page.evaluate(()=>({keys:window.trace.keys.map(k=>({key:k.event.key,trusted:k.event.isTrusted})),
      clicks:window.trace.clicks,actions:window.trace.actions,csp:window.trace.csp,opens:window.trace.opens}));
    const expectedKeys=mode==="escape-control"?["Escape"]:mode==="forward"?["Tab"]:["Shift","Tab"];
    if(mode!=="escape-control"&&ref===FIX)expectedKeys.push("Escape");
    assert.deepEqual(audit.keys.map(x=>x.key),expectedKeys);
    assert(audit.keys.every(x=>x.trusted));assert.equal(audit.clicks.length,1);
    assert(audit.clicks[0].trusted && audit.clicks[0].origin[2]==="快捷键一览");
    assert.equal(audit.opens,1);assert.deepEqual(audit.actions,[]);assert.deepEqual(audit.csp,[]);
    assert.deepEqual(loads,[...allowed.keys()]);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    console.log("HELP_RESULT",JSON.stringify({ref,tag,width,mode,returnVerified,focusAfter,geometry,openHash,labels,audit,loads,blocked,errors}));
    return {openHash,geometry,labels};
  } finally {await context.close();}
}

const head=provenance();
fs.mkdirSync(out,{recursive:true});
const cases=head===BASE?[[BASE,"stock"]]:[[BASE,"stock-control"],[FIX,"candidate"]];
const targets=[];
for (const [ref,tag] of cases) targets.push([ref,tag,await bundle(ref)]);
const {chromium}=await import("playwright");
const browser=await chromium.launch({headless:true});
try{
  console.log("CHROMIUM",browser.version());
  for(const [width,mode] of [[1440,"forward"],[1440,"backward"],[820,"forward"],[820,"backward"],[1440,"escape-control"]]){
    let baseline;
    for(const [ref,tag,code] of targets){
      const measured=await runCase(browser,ref,tag,code,width,mode);
      if(ref===BASE)baseline=measured;
      else {
        assert.deepEqual(measured,baseline,"pre-Tab dialog PNG bytes, geometry or visible labels differ");
        console.log("PRE_TAB_PARITY",JSON.stringify({width,mode,...measured}));
      }
    }
  }
} finally{await browser.close();}
