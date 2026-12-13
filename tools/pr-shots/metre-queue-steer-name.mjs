import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-queue-steer-name.mjs";
const pins = {
  baseline:"acc9fc7ed986199acbda60ef417edb00c94e9c85",candidate:"c0900ffc36d5223eb598efce0638888d00bc645d",
  product:{
    "apps/metre-web/src/components/composer/metre-queue-strip.test.ts":"ec1a331a2cfa7f0ed20dba40b9a5de402a06d865",
    "apps/metre-web/src/components/composer/metre-queue-strip.ts":"d982bdba38db38780743e123d1c559688740a928",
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
const distRoot=fs.mkdtempSync(path.join(tmpdir(),"queue-steer-name-"));
const appRoot=path.join(repoRoot,"apps","metre-web");
const ioEntry=path.join(appRoot,"src","main.ts").replaceAll("\\","/");
let replaced=0;
// In-memory model replaces only I/O bootstrap. Real MetreApp, composer, queue and Lit rendering stay unchanged.
const fixtureEntry = [
  'import "./styles/tokens.css";import "./styles/app-surface.css";import "./styles/layout-shell.css";import "./styles/motion.css";import "./styles/theme-accessibility.css";',
  'import "./components/metre-app.js";import {INITIAL_ATTACHMENT_MODEL} from "./state/attachment-state.js";import {NO_QUOTED_REPLY} from "./components/assist/quote-reply-store.js";',
  'const app=document.querySelector("metre-app");',
  'const rows=[{id:"ready",text:"整理提纲"},{id:"steered",text:"核对表格",kind:"steered"},{id:"unconfirmed",text:"确认图注",sendState:"unconfirmed"},{id:"failed",text:"检查附录",sendState:"failed"}];',
  'window.queueFixture=(head,locked=false)=>{const i=rows.findIndex(x=>x.id===head);if(head!==null&&i<0)throw Error("unknown fixture head");const items=head===null?[]:[...rows.slice(i),...rows.slice(0,i)];app.model={connection:"connected",selectedKey:null,sessions:[],streaming:true,compareSendLocked:locked,composerLive:{sendKey:"enter",tempoTier:"off",queuePaused:false,queuedItems:items,attachments:INITIAL_ATTACHMENT_MODEL,quotedReply:NO_QUOTED_REPLY,slashCommands:[]}};};',
  'window.queueFixture("ready");',
].join("\n");
await build({root:appRoot,configFile:path.join(appRoot,"vite.config.ts"),
  plugins:[{name:"synthetic-model-only",enforce:"pre",transform(_code,id){
    if(id.replaceAll("\\","/")!==ioEntry)return null;replaced++;return {code:fixtureEntry,map:null};
  }}],build:{outDir:distRoot,emptyOutDir:false,sourcemap:false}});
assert.equal(replaced,1);assert.ok(fs.existsSync(path.join(distRoot,"index.html")));
const origin="https://queue-fixture.invalid",prefix="queue-steer-"+proofPhase;
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".woff2":"font/woff2",".png":"image/png"};
const blocked=[],errors=[],shots={},records=[];
const ids=["ready","steered","unconfirmed","failed"];
const meta={ready:["整理提纲","",false],steered:["核对表格","确认追加中",true],unconfirmed:["确认图注","送达待确认",true],failed:["检查附录","发送失败",false]};
const text="插话",consequence="打断当前这一轮并马上发送",candidate=proofPhase==="candidate";
let browser,ctx;
try{
  browser=await chromium.launch({headless:true});
  ctx=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,locale:"zh-CN",colorScheme:"light",reducedMotion:"reduce",serviceWorkers:"block",permissions:[],acceptDownloads:false});
  // Fulfill built files from local bytes only; never continue a request or open a live socket.
  await ctx.route("**/*",async route=>{
    const q=route.request(),u=new URL(q.url());
    if(q.method()==="GET"&&u.origin===origin){
      if(u.pathname==="/favicon.ico")return route.fulfill({status:204,body:""});
      if(u.pathname.startsWith("/metre/")){
        const rel=decodeURIComponent(u.pathname.slice(7))||"index.html",file=path.resolve(distRoot,rel);
        if(file.startsWith(distRoot+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){
          return route.fulfill({status:200,contentType:mime[path.extname(file)]??"application/octet-stream",body:fs.readFileSync(file)});
        }
      }
    }
    blocked.push(q.method()+":"+u.pathname);await route.abort("blockedbyclient");
  });
  await ctx.routeWebSocket("**/*",async ws=>{blocked.push("socket");await ws.close({code:1008,reason:"no transport"});});
  await ctx.addInitScript(()=>{
    window.queueWitness={actions:[],clicks:[],keys:[]};
    const actions=["metre-queue-steer","metre-queue-remove","metre-queue-clear","metre-queue-reorder","metre-queue-edit","metre-queue-resume","metre-composer-submit","metre-composer-abort","copy","cut","paste"];
    for(const kind of actions)window.addEventListener(kind,()=>window.queueWitness.actions.push(kind),true);
    window.addEventListener("click",e=>window.queueWitness.clicks.push([e.composedPath().find(n=>n instanceof HTMLButtonElement)?.className??null,e.isTrusted]),true);
    window.addEventListener("keydown",e=>window.queueWitness.keys.push([e.key,e.shiftKey,e.isTrusted]),true);
  });
  const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on("pageerror",e=>errors.push(e.message));
  await page.goto(origin+"/metre/");await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
  const composer=page.locator("metre-app").locator("metre-composer-bar"),strip=composer.locator("metre-queue-strip");
  const toggle=strip.locator("button.toggle"),steers=strip.locator("button.steer");
  await toggle.waitFor();const appComposer=await composer.elementHandle(),initialStrip=await strip.elementHandle();
  assert.ok(appComposer&&initialStrip);
  const cdp=await ctx.newCDPSession(page);await cdp.send("Accessibility.enable");
  const baseExpr='document.querySelector("metre-app").shadowRoot.querySelector("metre-composer-bar").shadowRoot.querySelector("metre-queue-strip").shadowRoot.querySelectorAll("button.steer")';
  async function ax(i){
    const {result}=await cdp.send("Runtime.evaluate",{expression:baseExpr+"["+i+"]",returnByValue:false,objectGroup:"queue-proof"});assert.ok(result.objectId);
    const {nodes}=await cdp.send("Accessibility.getPartialAXTree",{objectId:result.objectId,fetchRelatives:false});
    assert.ok(nodes.length);const n=nodes[0],prop=k=>n.properties?.find(x=>x.name===k)?.value?.value;
    return {role:n.role?.value,name:n.name?.value,description:n.description?.value??"",disabled:prop("disabled")??false,ignored:n.ignored};
  }
  const settle=async()=>page.evaluate(async()=>{
    const app=document.querySelector("metre-app");await app.updateComplete;
    const c=app.shadowRoot.querySelector("metre-composer-bar");await c.updateComplete;
    const q=c.shadowRoot.querySelector("metre-queue-strip");if(q)await q.updateComplete;
  });
  const project=async(head,locked=false)=>{await page.evaluate(([id,l])=>window.queueFixture(id,l),[head,locked]);await settle();};
  const picture=async label=>{const f=prefix+"-"+label+".png";const bytes=await page.screenshot({path:path.join(out,f),animations:"disabled"});shots[f]=createHash("sha256").update(bytes).digest("hex");};
  async function record(label,head,expanded,locked=false){
    assert.ok(await page.evaluate(([a,b])=>{const app=document.querySelector("metre-app"),c=app.shadowRoot.querySelector("metre-composer-bar");return a===c&&c.shadowRoot.querySelector("metre-queue-strip")===b&&a.isConnected&&b.isConnected;},[appComposer,initialStrip]));
    const model=await page.evaluate(()=>{const app=document.querySelector("metre-app");return {ids:app.model.composerLive.queuedItems.map(x=>x.id),selected:app.model.selectedKey,locked:app.model.compareSendLocked,rpc:!!app.model.rpc};});
    assert.equal(model.ids[0],head);assert.equal(model.selected,null);assert.equal(model.rpc,false);assert.equal(model.locked,locked);
    assert.equal(await toggle.getAttribute("aria-expanded"),String(expanded));
    const expected=expanded?model.ids:[head];assert.equal(await steers.count(),expected.length);
    const data=[];
    for(const [index,id] of expected.entries()){
      const node=steers.nth(index);
      const dom=await node.evaluate(b=>{
        const row=b.closest(".row, .bar"),r=b.getBoundingClientRect();
        return {visible:b.textContent.trim(),disabled:b.disabled,text:row.querySelector(".text, .peek")?.textContent?.trim()??"",
          status:row.querySelector(".tag")?.textContent?.trim()??"",rect:[r.x,r.y,r.width,r.height],native:b instanceof HTMLButtonElement,focused:b.getRootNode().activeElement===b};
      });
      const [itemText,status,inFlight]=meta[id];
      assert.equal(dom.visible,text);assert.equal(dom.text,itemText);assert.equal(dom.status,status);assert.equal(dom.disabled,locked||inFlight);
      assert.ok(dom.native&&dom.rect[2]>0&&dom.rect[3]>0);
      const a=await ax(index);assert.deepEqual(a,{role:"button",name:candidate?text:consequence,description:candidate?consequence:"",disabled:locked||inFlight,ignored:false});
      data.push({id,...dom,ax:a});
    }
    records.push({label,model,data});await picture(label);
  }
  // Trusted keyboard focus goes to the enabled head button; it is never activated.
  await toggle.focus();await page.keyboard.press("Shift+Tab");
  assert.ok(await steers.first().evaluate(b=>b.getRootNode().activeElement===b));
  await record("collapsed-ready","ready",false);
  for(const id of ["steered","unconfirmed","failed"]){await project(id);await record("collapsed-"+id,id,false);}
  await project("ready");
  // Single trusted click, only on the disclosure. No other button is clicked or activated.
  await toggle.click();await settle();await record("expanded","ready",true);
  await project("ready",true);await record("expanded-locked","ready",true,true);
  await project(null);assert.equal(await strip.count(),0);
  assert.ok(await composer.evaluate((el,original)=>el===original,appComposer));await picture("empty");
  const log=await page.evaluate(()=>window.queueWitness);
  assert.deepEqual(log.actions,[]);assert.deepEqual(log.clicks,[["toggle",true]]);
  assert.deepEqual(log.keys,[["Shift",true,true],["Tab",true,true]]);
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.equal(Object.keys(shots).length,7);
  console.log("QUEUE_STEER_NAME_RECEIPT "+JSON.stringify({proofPhase,appPin,helperSha,helperBlob,chromium:browser.version(),records,emptyStripAbsent:true,log,errors,blocked,shots,fixture:"real app/composer/queue with synthetic view model; static asset interception only; no session, RPC or send; Chromium AX, not speech input or native AT"}));
}finally{await ctx?.close();await browser?.close();}
