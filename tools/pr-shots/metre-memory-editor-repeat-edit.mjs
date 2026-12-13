// Hosted-only paired witness: the actual production app renders with an inert synthetic model.
// No RPC port or gateway. Static build reads are fulfilled in Playwright without any HTTP service.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const candidate = "3ae21fbc4b367b925340e37c5b0274fd2e7df4c8";
const helper = "tools/pr-shots/metre-memory-editor-repeat-edit.mjs";
const dir = "apps/metre-web/src/components/memory-editor/metre-memory-editor";
const files = [dir + ".ts", dir + "-focus.test.ts"];
const pins = [
  ["9ac29b91ca5644f343aa71c8273d05b3a6db9112","820dec857c6a0ea4e73ba6cd603a926f824b4b6b"],
  ["091ea0d07bebb37d0866ce050823f2bc4b8bf550","2257932e686b29db1d1a95b4f82f5b450738b19f"],
];
const env = process.env;
assert.equal(process.platform, "linux"); assert.equal(env.GITHUB_ACTIONS, "true");
assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted"); assert.equal(env.SHOTS_MODE, "bare");
assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch"); assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8")).inputs;
const head = git("rev-parse", "HEAD"), green = head === candidate, side = green ? "candidate" : "baseline";
assert.ok(green || head === stock); assert.equal(dispatch.sha, head); assert.equal(dispatch.script, helper);
assert.equal(dispatch.mode, "bare");
const helperSha = env.GITHUB_SHA; assert.match(helperSha, /^[a-f0-9]{40}$/);
assert.equal(git("rev-list","--parents","-n","1",helperSha), helperSha+" "+stock);
assert.equal(git("diff","--name-only",stock,helperSha), helper);
const helperBlob = git("rev-parse", helperSha+":"+helper);
assert.equal(git("hash-object","--no-filters",helper), helperBlob);
assert.equal(git("status","--porcelain","--untracked-files=all","--","apps/metre-web"), "");
for (const [i,f] of files.entries()) assert.equal(git("rev-parse",head+":"+f),pins[+green][i]);
if (green) {
  assert.equal(git("rev-list","--parents","-n","1",candidate), candidate+" "+stock);
  assert.deepEqual(git("diff","--name-only",stock,candidate).split("\n").sort(),[...files].sort());
}
const outAt = process.argv.indexOf("--out"); assert.ok(outAt >= 0);
const out = path.resolve(process.argv[outAt+1]); assert.equal(out,path.join(root,"shots"));
fs.mkdirSync(out,{recursive:true});
const dist = fs.mkdtempSync(path.join(os.tmpdir(),"memory-repeat-edit-"));
execFileSync(process.execPath, [path.join(root,"node_modules/vite/bin/vite.js"),"build","--outDir",dist],
  {cwd:path.join(root,"apps/metre-web"),stdio:"inherit"});
const origin = "https://memory-repeat-edit.invalid";
const sk = "agent:metre:synthetic-memory-edit";
const seed="Original synthetic note", draft="Unsaved synthetic text";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const blocked = [], errors = [], records = [];
const mime = {".js":"text/javascript",".css":"text/css",".html":"text/html",".svg":"image/svg+xml",
  ".woff":"font/woff",".woff2":"font/woff2",".png":"image/png",".ico":"image/x-icon",".json":"application/json"};
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:1440,height:900},reducedMotion:"reduce",
  colorScheme:"light",serviceWorkers:"block",locale:"zh-CN"});
const provenance = {head,side,stock,candidate,helperSha,helperBlob,run:env.GITHUB_RUN_ID,
  attempt:env.GITHUB_RUN_ATTEMPT,browser:browser.version(),seedSha256:sha256(seed)};
try {
  await context.route("**/*",async route=>{
    const req=route.request(), u=new URL(req.url());
    if (req.method()==="GET" && u.origin===origin && u.pathname==="/favicon.ico") {
      await route.fulfill({status:204,body:""}); return;
    }
    const rel=u.pathname==="/metre/"?"index.html":decodeURIComponent(u.pathname.slice(7));
    const asset=path.resolve(dist,rel);
    if(req.method()==="GET" && u.origin===origin && u.pathname.startsWith("/metre/") &&
      asset.startsWith(dist+path.sep) && fs.statSync(asset,{throwIfNoEntry:false})?.isFile()) {
      await route.fulfill({status:200,contentType:mime[path.extname(asset)]??"application/octet-stream",
        body:fs.readFileSync(asset)}); return;
    }
    blocked.push([req.method(),u.pathname]); await route.abort();
  });
  await context.routeWebSocket(/.*/,async route=>{
    blocked.push(["WS",new URL(route.url()).pathname]); await route.close({code:1000,reason:"offline fixture"});
  });
  await context.addInitScript(()=>{
    const e={writes:[],actions:[],clicks:[],keys:[],inputValues:[]};window.__memProof=e;
    for(const name of ["localStorage","sessionStorage"]) {
      const deny=method=>()=>{e.writes.push([name,method]);throw Error("fixture storage is read-only");};
      Object.defineProperty(window,name,{value:Object.freeze({length:0,key:()=>null,getItem:()=>null,
        setItem:deny("setItem"),removeItem:deny("removeItem"),clear:deny("clear")}),configurable:false});
    }
    for(const name of ["memory-edit-committed","metre-send-message","metre-composer-submit","metre-composer-abort","metre-abort-turn"]) {
      window.addEventListener(name,event=>{e.actions.push(name);event.stopImmediatePropagation();event.preventDefault();},true);
    }
  });
  const page=await context.newPage();page.on("pageerror",e=>errors.push(String(e)));
  await page.goto(origin+"/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900",{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
  const app=page.locator("metre-app");assert.equal(await app.count(),1);
  await app.evaluate(async(el,{sk,seed})=>{
    if(!el.scenarioSnapshot||el.hasAttribute("data-live-dock-viewport"))throw Error("wrong offline bootstrap");
    history.replaceState(null,"","/metre/");
    const item=Object.freeze({id:"row-synthetic",category:"fixture",categoryName:"Synthetic category",text:seed,pinned:false,updatedAt:1});
    const items=Object.freeze([item]);
    el.model={sessions:[{key:sk,label:"Synthetic session"}],selectedKey:sk,connection:"connected",rpc:null,
      memoryEditor:Object.freeze({sessionKey:sk,items,loading:false,locked:false,supported:true,error:null,busyIds:new Set()})};
    el.scenarioSnapshot=null;await el.updateComplete;
    if(el.model.rpc||!el.hasAttribute("data-live-dock-viewport")||!el.shadowRoot.querySelector("metre-live-layout"))
      throw Error("production live layout did not mount with disconnected RPC");
    const e=window.__memProof;
    const dialog=()=>el.shadowRoot.querySelector('section[role="dialog"][aria-label="项目记忆"]');
    const editor=()=>dialog()?.querySelector("metre-memory-editor");
    const trigger=()=>editor()?.shadowRoot.querySelector("button.trigger");
    const input=()=>editor()?.shadowRoot.querySelector("input.edit-input");
    function mark(node) {
      if(!node)return "other";
      if(node===trigger())return "edit";
      if(node===input())return "field";
      if(node.matches?.('[role="option"]')&&node.textContent.includes("项目记忆"))return "project-memory";
      return "other";
    }
    const active=()=>{let n=document.activeElement;while(n?.shadowRoot?.activeElement)n=n.shadowRoot.activeElement;return mark(n);};
    window.addEventListener("click",event=>{
      const kind=event.composedPath().map(mark).find(s=>s!=="other");
      if(kind)e.clicks.push({kind,trusted:event.isTrusted});
    },true);
    window.addEventListener("keydown",event=>{
      if(event.key==="Escape"||(event.key.toLowerCase()==="k"&&event.ctrlKey)){
        e.keys.push({event,key:event.key.toLowerCase(),origin:mark(event.composedPath()[0]),trusted:event.isTrusted});
      }
    },true);
    window.addEventListener("input",event=>{
      if(input()&&event.composedPath()[0]===input())e.inputValues.push({value:input().value,trusted:event.isTrusted});
    },true);
    e.snap=async()=>{
      await el.updateComplete;const ed=editor();await ed?.updateComplete;
      const fld=input();if(fld&&!e.firstField)e.firstField=fld;
      if(ed&&!e.firstEditor){e.firstEditor=ed;e.firstDialog=dialog();e.firstTrigger=trigger();}
      const model=el.model.memoryEditor;
      if(model.items!==items||model.items[0]!==item||item.text!==seed||el.model.rpc!==null)throw Error("source or RPC changed");
      return {open:!!dialog(),sameDialog:e.firstDialog===dialog(),sameEditor:e.firstEditor===ed,sameTrigger:e.firstTrigger===trigger(),
        sameField:fld?fld===e.firstField:null,focus:active(),value:fld?.value??null,visibleText:ed?.shadowRoot.querySelector(".text")?.textContent??null,
        source:item.text,emptyStorage:localStorage.length===0&&sessionStorage.length===0,clicks:[...e.clicks],inputValues:[...e.inputValues],
        keys:e.keys.map(({event,...k})=>({...k,prevented:event.defaultPrevented})),writes:[...e.writes],actions:[...e.actions]};
    };
  },{sk,seed});
  await page.keyboard.press("Control+k");
  const palette=app.locator("metre-command-palette");
  const option=palette.getByRole("option").filter({hasText:"项目记忆"});
  await option.waitFor({state:"visible"});assert.equal(await option.count(),1);await option.click();
  const dialog=app.getByRole("dialog",{name:"项目记忆",exact:true});
  const editor=dialog.locator("metre-memory-editor"), edit=editor.getByRole("button",{name:"编辑",exact:true});
  const field=editor.getByRole("textbox",{name:"编辑项目记忆",exact:true});
  await edit.waitFor({state:"visible"});
  const snap=()=>page.evaluate(()=>window.__memProof.snap());
  const capture=async(phase,s)=>{
    assert.equal(s.open,true);assert.ok(s.sameDialog&&s.sameEditor&&s.sameTrigger);
    assert.deepEqual(s.actions,[]);assert.deepEqual(s.writes,[]);assert.ok(s.emptyStorage);
    assert.equal(s.source,seed);
    const name="memory-resume-"+side+"-"+phase+".png";
    const bytes=await page.screenshot({path:path.join(out,name),animations:"disabled"});
    records.push({phase,name,sha256:sha256(bytes),...s});
  };
  let s=await snap();assert.equal(s.visibleText,seed);assert.equal(s.value,null);
  assert.deepEqual(s.clicks,[{kind:"project-memory",trusted:true}]);assert.equal(s.keys[0].key,"k");assert.ok(s.keys[0].trusted);
  await capture("open",s);
  await edit.click();s=await snap();
  assert.equal(s.value,seed);assert.equal(s.focus,green?"field":"edit");assert.equal(s.sameField,true);
  await capture("first-edit",s);
  // A genuine field click on both heads deliberately gives the broken stock UI the same opportunity to type.
  await field.click();await page.keyboard.press("Control+a");await page.keyboard.type(draft);
  s=await snap();assert.equal(s.value,draft);assert.equal(s.focus,"field");assert.equal(s.sameField,true);
  assert.equal(s.inputValues.length,draft.length);
  assert.deepEqual(s.inputValues,[...draft].map((_,i)=>({trusted:true,value:draft.slice(0,i+1)})));
  await capture("typed",s);
  await edit.click();s=await snap();assert.equal(s.value,green?draft:seed);
  assert.equal(s.focus,green?"field":"edit");assert.equal(s.sameField,true);
  assert.deepEqual(s.clicks.map(x=>x.kind),["project-memory","edit","field","edit"]);assert.ok(s.clicks.every(x=>x.trusted));
  await capture("repeat-edit",s);
  // This separate control targets the field on BOTH heads, even though the stock row failed to return focus to it.
  await field.click();await page.keyboard.press("Escape");s=await snap();
  assert.equal(s.value,null);assert.equal(s.visibleText,seed);assert.equal(s.focus,"edit");
  assert.deepEqual(s.keys.at(-1),{key:"escape",origin:"field",trusted:true,prevented:true});
  assert.deepEqual(s.clicks.map(x=>x.kind),["project-memory","edit","field","edit","field"]);
  await capture("cancel",s);
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  const result={...provenance,records,blocked,errors,scope:"hosted Chromium live-shell components, immutable synthetic snapshot, RPC=null; no external service or native OS"};
  fs.writeFileSync(path.join(out,"memory-resume-"+side+".json"),JSON.stringify(result,null,2)+"\n");
  console.log("MEMORY_RESUME_PROOF "+JSON.stringify(result));
} finally {
  console.log("MEMORY_RESUME_IO "+JSON.stringify({...provenance,blocked,errors,phases:records.map(r=>r.phase)}));
  await context.close();await browser.close();
}
