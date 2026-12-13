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
const candidate = "967d8885edcae3e3c28b744bfdffc27760c95574";
const helper = "tools/pr-shots/metre-export-message-spacing.mjs";
const dir = "apps/metre-web/src/components/export/";
const files = [dir+"session-export.ts",dir+"metre-export-dialog.test.ts"];
const pins = [
  ["1ca3cbcfa24ecfa0c4625ef37dd7d634dfa53091","bcb3ebd13b4a6c3b1312814ebb56bd175070b7f6"],
  ["9fedcf59b3cb7fcfa6ce7ec7f68ed1b8f46b86ea","ae610acc7dcf501202bd4d9a6f1488bc3f83f994"],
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
const dist = fs.mkdtempSync(path.join(os.tmpdir(),"export-spacing-"));
execFileSync(process.execPath, [path.join(root,"node_modules/vite/bin/vite.js"),"build","--outDir",dist],
  {cwd:path.join(root,"apps/metre-web"),stdio:"inherit"});
const origin = "https://export-spacing.invalid";
const sk = "agent:metre:synthetic-export-spacing";
const title="Export fixture";
const {historyMessageToTurnItem}=await import("../../apps/metre-web/src/state/thread-history.ts");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const blocked = [], errors = [], records = [];
const mime = {".js":"text/javascript",".css":"text/css",".html":"text/html",".svg":"image/svg+xml",
  ".woff":"font/woff",".woff2":"font/woff2",".png":"image/png",".ico":"image/x-icon",".json":"application/json"};
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:1440,height:900},reducedMotion:"reduce",
  acceptDownloads:false,colorScheme:"light",serviceWorkers:"block",locale:"zh-CN"});
const provenance = {head,side,stock,candidate,helperSha,helperBlob,run:env.GITHUB_RUN_ID,
  attempt:env.GITHUB_RUN_ATTEMPT,browser:browser.version()};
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
  const denyDownload=await browser.newBrowserCDPSession();
  const downloadAttempts=[];denyDownload.on("Browser.downloadWillBegin",()=>downloadAttempts.push("cdp"));
  await context.addInitScript(()=>{
    const e={writes:[],blocked:[],keys:[],clicks:[],confirms:[],changes:[],leaked:0};window.__exportProof=e;
    const deny=kind=>()=>{e.blocked.push(kind);throw Error("fixture blocked "+kind);};
    for(const name of ["localStorage","sessionStorage"]){
      const reject=method=>()=>{e.writes.push([name,method]);throw Error("no storage writes");};
      Object.defineProperty(window,name,{value:Object.freeze({length:0,key:()=>null,getItem:()=>null,
        setItem:reject("setItem"),removeItem:reject("removeItem"),clear:reject("clear")}),configurable:false});
    }
    URL.createObjectURL=deny("createObjectURL");HTMLAnchorElement.prototype.click=deny("anchor.click");
    for(const name of ["showSaveFilePicker","showDirectoryPicker","open"])Object.defineProperty(window,name,{value:deny(name)});
    window.addEventListener("click",ev=>{
      const p=ev.composedPath();
      if(p.some(n=>n instanceof HTMLAnchorElement&&n.hasAttribute("download"))){
        ev.preventDefault();ev.stopImmediatePropagation();e.blocked.push("download anchor");return;
      }
      const role=p.find(n=>n.matches?.('[role="option"]')&&n.textContent.includes("导出当前会话"))?"open":
        p.find(n=>n.matches?.(".export-btn--primary"))?"confirm":null;
      if(role)e.clicks.push({role,trusted:ev.isTrusted});
    },true);
    window.addEventListener("keydown",ev=>{
      if(ev.ctrlKey&&ev.key.toLowerCase()==="k"||ev.key==="End"||ev.key==="Home")e.keys.push({key:ev.key.toLowerCase(),trusted:ev.isTrusted});
    },true);
    window.addEventListener("change",ev=>{const n=ev.composedPath()[0];if(n?.matches?.(".format-select"))e.changes.push({value:n.value,trusted:ev.isTrusted});},true);
    // Installed before app JS. Stop the noncancelable custom event during WINDOW capture;
    // no host or target callback ever receives its synthetic payload.
    window.addEventListener("metre-export-confirm",ev=>{
      ev.stopImmediatePropagation();
      const detail=ev.detail;
      if(ev.composedPath()[0]?.localName!=="metre-export-dialog")throw Error("unexpected event source");
      e.confirms.push({format:detail.format,filename:detail.filename,redacted:detail.redacted,content:detail.content});
    },true);
    document.addEventListener("metre-export-confirm",()=>e.leaked++,true);
  });
  const page=await context.newPage();page.on("pageerror",err=>errors.push(String(err)));
  page.on("download",()=>downloadAttempts.push("page"));
  const pageCDP=await context.newCDPSession(page);
  const {targetInfo}=await pageCDP.send("Target.getTargetInfo");
  assert.ok(targetInfo.browserContextId);
  await denyDownload.send("Browser.setDownloadBehavior",{behavior:"deny",eventsEnabled:true,browserContextId:targetInfo.browserContextId});
  await page.goto(origin+"/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900",{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
  const app=page.locator("metre-app");assert.equal(await app.count(),1);
  await app.evaluate(async(el,{sk,title})=>{
    if(!el.scenarioSnapshot||el.hasAttribute("data-live-dock-viewport"))throw Error("wrong offline bootstrap");
    history.replaceState(null,"","/metre/");
    el.model={sessions:[{key:sk,label:title}],selectedKey:sk,connection:"connected",rpc:null};
    el.scenarioSnapshot=null;await el.updateComplete;
    if(el.model.rpc||!el.hasAttribute("data-live-dock-viewport"))throw Error("missing production shell");
  },{sk,title});
  await page.keyboard.press("Control+k");
  const option=app.locator("metre-command-palette").getByRole("option").filter({hasText:"导出当前会话"});
  await option.waitFor({state:"visible"});assert.equal(await option.count(),1);await option.click();
  const host=app.locator("metre-export-dialog"),dlg=host.getByRole("dialog",{name:"导出会话"});
  const select=dlg.locator(".format-select"),button=dlg.getByRole("button",{name:"导出",exact:true});
  await dlg.waitFor({state:"visible"});
  const dry=await host.evaluate(el=>({title:el.sessionTitle,thread:el.threadId,open:el.open,rows:el.items.length,format:el.format}));
  assert.deepEqual(dry,{title,thread:sk,open:true,rows:0,format:"markdown"});
  let geometry=null;
  for(const ending of ["LF","CRLF"]){
    const eol=ending==="LF"?"\n":"\r\n",fence=String.fromCharCode(96).repeat(3);
    const body=["","",fence+"python",'value = """LEFT',"","",'RIGHT"""',fence].join(eol);
    const follow=["","keep two spaces  ","next line"].join(eol);
    const content=[body+eol+eol,follow+eol+eol,"final words   "+eol+eol];
    const rows=content.map((text,i)=>historyMessageToTurnItem(sk,{role:i===1?"user":"assistant",text,
      messageId:"fixture-"+i,idempotencyKey:null,runId:null,timestamp:null,raw:{}},i));
    assert.deepEqual(rows.map(row=>row.envelope.payload.text),content);
    // Feed the displayed production dialog via its public controlled items property.
    // This proves the export boundary, not live history loading (rpc remains null).
    await host.evaluate(async(el,rows)=>{el.items=Object.freeze(rows);await el.updateComplete;},rows);
    const baselineGap=ending==="LF"?"\n\n":"\r\n\r\n\n";
    const expectedMd="# "+title+"\n\n**assistant**："+
      (!green&&ending==="LF"?body.replace("LEFT\n\n\nRIGHT","LEFT\n\nRIGHT"):body)+
      (green?"\n\n":baselineGap)+"**user**："+follow+(green?"\n\n":baselineGap)+"**assistant**：final words\n";
    const expectedJson=JSON.stringify({sessionTitle:title,threadId:sk,items:rows},null,2);
    for(const format of ["markdown","json"]){
      if(await select.inputValue()!==format)await select.press(format==="json"?"End":"Home");
      assert.equal(await select.inputValue(),format);
      const name=title+(format==="markdown"?".md":".json");
      const ui=await host.evaluate(el=>{
        const q=s=>el.shadowRoot.querySelector(s), b=q("dialog").getBoundingClientRect(),a=q(".export-btn--primary").getBoundingClientRect();
        return {open:el.open&&q("dialog").open,filename:q(".filename-preview").textContent.trim(),
          checked:q('input[type="checkbox"]').checked,disabled:q('input[type="checkbox"]').disabled,
          box:[b.x,b.y,b.width,b.height],actionBox:[a.x,a.y,a.width,a.height],rows:el.items.length};
      });
      assert.equal(ui.filename,name);assert.ok(ui.open&&ui.checked&&ui.disabled);assert.equal(ui.rows,3);
      assert.ok(ui.box[0]>=0&&ui.box[1]>=0&&ui.box[0]+ui.box[2]<=1440&&ui.box[1]+ui.box[3]<=900);
      if(!geometry)geometry=ui.box;else assert.deepEqual(ui.box,geometry);
      await button.click();
      const result=await page.evaluate(()=>{const e=window.__exportProof;return {handoff:e.confirms.at(-1),total:e.confirms.length,keys:e.keys,
        clicks:e.clicks,changes:e.changes,leaked:e.leaked,writes:e.writes,blocked:e.blocked};});
      const h=result.handoff,expected=format==="markdown"?expectedMd:expectedJson;
      assert.equal(result.total,records.length+1);assert.deepEqual(result.clicks,
        [{role:"open",trusted:true},...Array.from({length:records.length+1},()=>({role:"confirm",trusted:true}))]);
      assert.deepEqual(result.writes,[]);assert.deepEqual(result.blocked,[]);assert.equal(result.leaked,0);
      assert.equal(h.format,format);assert.equal(h.filename,name);assert.equal(h.redacted,true);assert.equal(h.content,expected);
      assert.ok(await dlg.isVisible());assert.deepEqual(blocked,[]);assert.deepEqual(downloadAttempts,[]);
      if(format==="json")assert.deepEqual(JSON.parse(h.content).items.map(x=>x.envelope.payload.text),content);
      const file="export-spacing-"+side+"-"+ending+"-"+format+".png";
      const shot=await page.screenshot({path:path.join(out,file),animations:"disabled"});
      const bytes=Buffer.from(h.content,"utf8"),expectedBytes=Buffer.from(expected,"utf8");
      assert.ok(bytes.equals(expectedBytes));
      records.push({ending,format,file,sha256:sha256(shot),ui,sourceSha256:content.map(text=>sha256(text)),
        actual:h.content,byteCount:bytes.length,byteSha256:sha256(bytes),expectedSha256:sha256(expectedBytes),
        lastLine:format==="markdown"?h.content.slice(-13):null,events:{keys:result.keys,changes:result.changes,clicks:result.clicks},leaked:result.leaked});
    }
  }
  assert.deepEqual(records.at(-1).events.changes,[{value:"json",trusted:true},{value:"markdown",trusted:true},{value:"json",trusted:true}]);
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(downloadAttempts,[]);
  const result={...provenance,records,blocked,errors,downloadAttempts,scope:"hosted Chromium production export dialog, controlled projected synthetic history, intercepted event only; no file was downloaded"};
  fs.writeFileSync(path.join(out,"export-spacing-"+side+".json"),JSON.stringify(result,null,2)+"\n");
  console.log("EXPORT_SPACING_PROOF "+JSON.stringify(result));
} finally {
  console.log("EXPORT_SPACING_IO "+JSON.stringify({...provenance,blocked,errors,phases:records.map(r=>[r.ending,r.format])}));
  await context.close();await browser.close();
}
