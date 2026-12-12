import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-sidebar-native-keys.mjs";
const pins = {
  baseline:"f650e30065993a103cb9f99e489bf1eedd9ffd66",candidate:"d72f8f894287bf8ebf6dbee1e831a4d488dc263a",
  product:{
    "apps/metre-web/src/components/sidebar/metre-sidebar-panel.test.ts":"b9efcf8526c691fecc8fca1a9a2ef62128d788be",
    "apps/metre-web/src/components/sidebar/metre-sidebar-panel.ts":"4e121beafbc9da90804d07c8d4148eed87f66c1c",
  },
};
assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted acceptance only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"), "fresh reviewed app source required");
const dispatchEventJson = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const helperSha = process.env.GITHUB_SHA;
assert.match(helperSha ?? "", /^[a-f0-9]{40}$/);
assert.equal(dispatchEventJson.inputs?.script, helperScript);
const appPin = dispatchEventJson.inputs?.sha;
assert.ok(appPin === pins.baseline || appPin === pins.candidate, "exact old/new app pins only");
const proofPhase = appPin === pins.baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin, "wrong app checkout");
assert.equal(
  git("rev-list", "--parents", "-n", "1", helperSha),
  helperSha + " " + pins.baseline,
);
assert.equal(
  git("diff", "--name-only", "--no-renames", pins.baseline, helperSha),
  helperScript,
);
assert.equal(process.platform, "linux");
const helperBlob = git("rev-parse", helperSha + ":" + helperScript);
assert.equal(git("hash-object", "--no-filters", helperScript), helperBlob, "wrong helper bytes");
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "dirty app source",
);
if (proofPhase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + pins.baseline);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", pins.baseline, appPin).split("\n").toSorted(),
    Object.keys(pins.product).toSorted(),
  );
  for (const [productPath, productBlob] of Object.entries(pins.product)) {
    assert.equal(
      git("ls-tree", appPin, "--", productPath),
      "100644 blob " + productBlob + "\t" + productPath,
    );
  }
}
console.log(JSON.stringify({ app: appPin, phase: proofPhase, helper: helperSha, helperBlob }));

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
assert.equal(out, path.resolve(repoRoot, "shots"));
fs.mkdirSync(out, { recursive: true });

import {build} from "vite";
import {tmpdir} from "node:os";
const distRoot=fs.mkdtempSync(path.join(tmpdir(),"sidebar-native-keys-"));
const appRoot=path.join(repoRoot,"apps","metre-web");
const ioEntry=path.join(appRoot,"src","main.ts").replaceAll("\\","/");
let replaced=0;
// Replace ONLY the I/O bootstrap for synthetic hydration. Every component, bridge,
// row renderer, Lit template and shell/list keyboard handler is the unmodified app checkout.
const fixtureEntry=[
 'import "./styles/tokens.css";','import "./styles/app-surface.css";','import "./styles/layout-shell.css";',
 'import "./styles/motion.css";','import "./styles/theme-accessibility.css";','import "./components/metre-app.js";',
 'const keys=["agent:demo:a","agent:demo:b","agent:demo:c"];',
 'const sessions=keys.map((key,i)=>({key,label:["甲会话","乙会话","丙归档"][i],updatedAt:1700000000000-i*1000,hasActiveRun:false}));',
 'const guarded=(name)=>()=>{window.__illegalSidebarWrites.push(name);throw Error("no real mutations in fixture");};',
 'window.__illegalSidebarWrites=[];',
 'document.querySelector("metre-app").model={connection:"connected",selectedKey:keys[0],sessions,sidebarActions:{',
 'filter:"all",metaByKey:new Map([[keys[2],{archived:true}]]),pendingKeys:new Set(),lastErrorByKey:new Map(),',
 'setFilter:guarded("filter"),togglePin:guarded("pin"),toggleArchive:guarded("archive"),renameSession:guarded("rename"),deleteSession:guarded("delete")}};',
 // In this scratch host session-jump is observed, intentionally not subscribed:
 // a faulty key can emit an intent but cannot select a real session or rewrite a URL.
].join("\n");
await build({
  root:appRoot,configFile:path.join(appRoot,"vite.config.ts"),
  plugins:[{name:"synthetic-io-bootstrap-only",enforce:"pre",transform(_code,id){
    if(id.replaceAll("\\","/")!==ioEntry)return null;
    replaced++;return {code:fixtureEntry,map:null};
  }}],
  build:{outDir:distRoot,emptyOutDir:false,sourcemap:false},
});
assert.equal(replaced,1,"synthetic app input must be the sole substituted bootstrap");
assert.ok(fs.existsSync(path.join(distRoot,"index.html")));
const unauthorized=[],errors=[],shots={},records=[];
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".woff2":"font/woff2",".png":"image/png"};
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,"http://fixture");
  if(u.pathname==="/favicon.ico"&&req.method==="GET"){res.writeHead(204).end();return;}
  const rel=decodeURIComponent(u.pathname.slice(7))||"index.html";
  const f=path.resolve(distRoot,rel);
  if(!["GET","HEAD"].includes(req.method)||!u.pathname.startsWith("/metre/")||!f.startsWith(distRoot+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
    unauthorized.push(req.method+":"+u.pathname);res.writeHead(403).end();return;
  }
  res.setHeader("Content-Type",mime[path.extname(f)]??"application/octet-stream");
  if(req.method==="HEAD"){res.end();return;}fs.createReadStream(f).pipe(res);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const prefix="sidebar-native-key-"+proofPhase;
const a="agent:demo:a",b="agent:demo:b",c="agent:demo:c";
async function runCase(browser,mode){
  const ctx=await browser.newContext({viewport:{width:1440,height:900},colorScheme:"light",locale:"zh-CN",deviceScaleFactor:1,reducedMotion:"reduce",serviceWorkers:"block"});
  try{
    await ctx.route("**/*",async route=>{
      const q=route.request(),u=new URL(q.url());
      if(u.origin===origin && (u.pathname.startsWith("/metre/")||u.pathname==="/favicon.ico")&&["GET","HEAD"].includes(q.method())) return route.continue();
      unauthorized.push("http:"+q.method()+":"+u.pathname);await route.abort("blockedbyclient");
    });
    await ctx.routeWebSocket("**/*",async ws=>{unauthorized.push("socket");await ws.close({code:1008,reason:"local fixture only"});});
    const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on("pageerror",error=>errors.push(error.message));
    await page.goto(origin+"/metre/");await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
    const app=page.locator("metre-app"),side=app.locator("metre-sidebar-panel");
    const toggle=app.locator("metre-topbar").getByRole("button",{name:"切换侧边栏",exact:true});
    if(await toggle.getAttribute("aria-expanded")!=="true")await toggle.click();
    const row=key=>side.locator('button.row-main[data-key="'+key+'"]');
    const more=side.locator('button.more-btn[data-key="'+b+'"]');
    const header=side.locator("button.group-header"),menu=side.getByRole("menu",{name:"会话操作菜单"});
    const focused=loc=>loc.evaluate(el=>el.getRootNode().activeElement===el);
    const states=()=>page.evaluate(({a,b,c})=>{
      const app=document.querySelector("metre-app"),side=app.shadowRoot.querySelector("metre-sidebar-panel"),r=side.shadowRoot;
      const active=r.activeElement;
      return {
        selection:app.model.selectedKey,shown:[...r.querySelectorAll("button.row-main")].map(e=>e.dataset.key),
        roving:r.querySelector('button.row-main[tabindex="0"]')?.dataset.key??null,
        archive:r.querySelector("button.group-header")?.getAttribute("aria-expanded")==="true",
        rowMenu:r.querySelector('button.more-btn[data-key="'+b+'"]')?.getAttribute("aria-expanded")==="true",
        menu:r.querySelector('[role="menu"]')!==null,
        focus:active?.matches("button.group-header")?"header":active?.matches("button.more-btn")?"more:"+active.dataset.key:
            active?.matches("button.row-main")?"row:"+active.dataset.key:active?.getAttribute("role")??null,
        illegal:[...window.__illegalSidebarWrites],
      };
    },{a,b,c});
    await page.evaluate(()=>{
      const rec=window.__sidebarKeyTest=[];
      for(const type of ["keydown","keyup","click","metre-sidebar-select","metre-session-jump",
        "metre-sidebar-toggle-pin","metre-sidebar-toggle-archive","metre-sidebar-rename","metre-sidebar-delete"]){
        window.addEventListener(type,e=>{
          const path=e.composedPath(),n=path.find(n=>n instanceof HTMLElement && n.matches("button"));
          const label=n?.matches("button.group-header")?"header":n?.matches("button.more-btn")?"more:"+n.dataset.key:
            n?.matches("button.row-main")?"row:"+n.dataset.key:n?.getAttribute("role")??null;
          rec.push({event:e,fields:{type,key:e.key??null,trusted:e.isTrusted,target:label,
            value:e.detail?.key??null,detail:typeof e.detail==="number"?e.detail:null}});
        },true);
      }
    });
    const events=()=>page.evaluate(()=>window.__sidebarKeyTest.map(x=>({...x.fields,prevented:x.event.defaultPrevented})));
    const picture=async slug=>{const file=prefix+"-"+mode+"-"+slug+".png";const bytes=await page.screenshot({path:path.join(out,file),animations:"disabled"});shots[file]=createHash("sha256").update(bytes).digest("hex");};
    const waitFocus=async loc=>{await loc.evaluate(el=>new Promise((resolve,reject)=>{
      const began=performance.now();function check(){if(el.getRootNode().activeElement===el)resolve(true);
        else if(performance.now()-began>5000)reject(Error("control did not get focus"));else requestAnimationFrame(check);}check();
    }));};
    try{
      await row(a).click();await waitFocus(row(a));
      const prep=(await events()).length;
      const which=mode.startsWith("archive")?"header":mode.startsWith("more")?"more":"row";
      const token=mode.endsWith("space")?"Space":"Enter",key=token==="Space"?" ":"Enter";
      if(which==="header"){
        for(let steps=0;steps<8&&!await focused(header);steps++)await page.keyboard.press("Tab");
        assert.ok(await focused(header),"native Tab did not land on archive disclosure");
      }else{
        await page.keyboard.press("ArrowDown");await waitFocus(row(b));
        if(which==="more"){await page.keyboard.press("Tab");await waitFocus(more);}
      }
      const before=await states();assert.equal(before.selection,a);assert.deepEqual(before.shown,[a,b]);
      assert.ok(!before.archive&&!before.menu&&!before.rowMenu);
      const path=which==="header"?"header":which==="more"?"more:"+b:"row:"+b;
      assert.equal(before.focus,path);assert.equal(before.roving,which==="header"?a:b);
      const navigation=(await events()).slice(prep);
      assert.equal(navigation.filter(e=>e.type==="metre-sidebar-select"||e.type==="metre-session-jump").length,0);
      if(which!=="header")assert.ok(navigation.some(e=>e.type==="keydown"&&e.key==="ArrowDown"&&e.trusted));
      if(which!=="row")assert.ok(navigation.some(e=>e.type==="keydown"&&e.key==="Tab"&&e.trusted));
      await picture("before");
      const mark=(await events()).length;await page.keyboard.press(token);
      const shouldActivate=which!=="row"&&(proofPhase==="candidate"||key===" ");
      if(shouldActivate){
        if(which==="header")await row(c).waitFor({state:"visible"});
        else await menu.waitFor({state:"visible"});
      }else{
        await page.waitForFunction(mark=>window.__sidebarKeyTest.slice(mark).some(x=>x.fields.type==="metre-session-jump"),mark);
      }
      const final=await states(),action=(await events()).slice(mark);
      assert.equal(final.selection,a,"the synthetic host must not act on selection intents");
      assert.deepEqual(final.illegal,[]);assert.equal(final.archive,shouldActivate&&which==="header");
      assert.equal(final.menu,shouldActivate&&which==="more");assert.equal(final.rowMenu,final.menu);
      assert.deepEqual(final.shown,final.archive?[a,b,c]:[a,b]);
      const expectedSelect=shouldActivate?[]:[which==="header"?a:b];
      for(const eventType of ["metre-sidebar-select","metre-session-jump"])assert.deepEqual(action.filter(e=>e.type===eventType).map(e=>e.value),expectedSelect);
      const down=action.filter(e=>e.type==="keydown"&&e.key===key&&e.target===path);
      assert.equal(down.length,1);assert.ok(down[0].trusted);assert.equal(down[0].prevented,!shouldActivate);
      const clicks=action.filter(e=>e.type==="click");assert.equal(clicks.length,shouldActivate?1:0);
      if(shouldActivate){assert.deepEqual([clicks[0].target,clicks[0].trusted,clicks[0].detail],[path,true,0]);}
      assert.equal(action.filter(e=>["metre-sidebar-toggle-pin","metre-sidebar-toggle-archive","metre-sidebar-rename","metre-sidebar-delete"].includes(e.type)).length,0);
      await picture("after");
      return {mode,before,final,action,navigation:navigation.filter(e=>e.type==="keydown").map(e=>[e.key,e.target,e.trusted])};
    }catch(error){console.log("SIDEBAR_KEY_DIAGNOSTIC "+JSON.stringify({mode,proofPhase,state:await states(),events:await events(),errors,unauthorized}));await picture("unfinished");throw error;}
  }finally{await ctx.close();}
}
let browser;
try{
 browser=await chromium.launch({headless:true});
 for(const mode of ["archive-enter","archive-space","more-enter","more-space","row-enter"])records.push(await runCase(browser,mode));
 assert.deepEqual(unauthorized,[]);assert.deepEqual(errors,[]);assert.equal(Object.keys(shots).length,10);
 console.log("SIDEBAR_NATIVE_KEY_RECEIPT "+JSON.stringify({proofPhase,appPin,helperSha,helperBlob,chromium:browser.version(),records,shots,unauthorized,errors,noRealIO:true}));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
