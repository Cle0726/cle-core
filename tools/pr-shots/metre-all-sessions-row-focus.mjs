import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-all-sessions-row-focus.mjs";
const pins = {
  baseline:"acc9fc7ed986199acbda60ef417edb00c94e9c85",candidate:"7ac81714620d5aeb1299dc5fb10ce149bfdb7a82",
  product:{
    "apps/metre-web/src/components/panes/metre-all-sessions-board.test.ts":"82081092e006c7830ab1e9c72fd63a99f4eef2c7",
    "apps/metre-web/src/components/panes/metre-all-sessions-board.ts":"2bfcbf60f35a2398228b5808bbd8654c10bf9e33",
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
const distRoot=fs.mkdtempSync(path.join(tmpdir(),"all-sessions-row-focus-"));
const appRoot=path.join(repoRoot,"apps","metre-web");
const ioEntry=path.join(appRoot,"src","main.ts").replaceAll("\\","/");
let replaced=0;
// Only the transport bootstrap is replaced. The app owns the footer, projection, row order and focusable controls.
const fixtureEntry = [
  'import "./styles/tokens.css";import "./styles/app-surface.css";import "./styles/layout-shell.css";import "./styles/motion.css";import "./styles/theme-accessibility.css";',
  'import "./components/metre-app.js";',
  'const app=document.querySelector("metre-app");',
  'const a={key:"catalog-a",label:"会话 A",updatedAt:2},b={key:"catalog-b",label:"会话 B",updatedAt:1},c={key:"catalog-c",label:"会话 C",updatedAt:3};',
  'const catalog={initial:[a,b],insert:[a,b,c],remove:[b,c]};',
  'window.projectCatalog=stage=>{if(!Object.hasOwn(catalog,stage))throw Error("bad stage");app.model={connection:"disconnected",selectedKey:null,sessions:catalog[stage]};};',
  'window.projectCatalog("initial");',
].join("\n");
await build({root:appRoot,configFile:path.join(appRoot,"vite.config.ts"),
  plugins:[{name:"synthetic-model-only",enforce:"pre",transform(_code,id){
    if(id.replaceAll("\\","/")!==ioEntry)return null;replaced++;return {code:fixtureEntry,map:null};
  }}],build:{outDir:distRoot,emptyOutDir:false,sourcemap:false}});
assert.equal(replaced,1);assert.ok(fs.existsSync(path.join(distRoot,"index.html")));
const origin="https://board-fixture.invalid",prefix="board-focus-"+proofPhase;
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".woff2":"font/woff2",".png":"image/png"};
const blocked=[],errors=[],shots={},records=[];
const order={initial:["catalog-a","catalog-b"],insert:["catalog-c","catalog-a","catalog-b"],remove:["catalog-c","catalog-b"]};
const rawOrder={initial:["catalog-a","catalog-b"],insert:["catalog-a","catalog-b","catalog-c"],remove:["catalog-b","catalog-c"]};
const rows={"catalog-a":"会话 A","catalog-b":"会话 B","catalog-c":"会话 C"};
const candidate=proofPhase==="candidate";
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
    window.boardWitness={actions:[],clicks:[],keys:[]};
    for(const kind of ["metre-all-sessions-select","metre-all-sessions-expand-usage","metre-all-sessions-filter","metre-session-jump","copy","cut","paste"]){
      window.addEventListener(kind,()=>window.boardWitness.actions.push(kind),true);
    }
    window.addEventListener("click",e=>window.boardWitness.clicks.push([e.composedPath().find(n=>n instanceof HTMLButtonElement)?.className??null,e.isTrusted]),true);
    window.addEventListener("keydown",e=>window.boardWitness.keys.push([e.key,e.shiftKey,e.isTrusted]),true);
  });
  const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on("pageerror",e=>errors.push(e.message));
  await page.goto(origin+"/metre/");await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
  const app=page.locator("metre-app"),footer=app.locator("button.sidebar-footer-all-sessions");
  await footer.waitFor();assert.equal((await footer.textContent()).trim(),"全部会话");
  assert.equal(await footer.getAttribute("aria-pressed"),"false");
  // The only real click is the sidebar footer that opens the board. Never activate a row or usage.
  await footer.click();const board=app.locator("metre-all-sessions-board");await board.waitFor();
  assert.equal(await footer.getAttribute("aria-pressed"),"true");
  const appHandle=await app.elementHandle(),boardHandle=await board.elementHandle();
  assert.ok(appHandle&&boardHandle);
  const cdp=await ctx.newCDPSession(page);await cdp.send("Accessibility.enable");
  const activeExpr='document.querySelector("metre-app").shadowRoot.querySelector("metre-all-sessions-board").shadowRoot.activeElement';
  async function activeAX(){
    const {result}=await cdp.send("Runtime.evaluate",{expression:activeExpr,returnByValue:false,objectGroup:"board-focus"});
    assert.ok(result.objectId);
    const {nodes}=await cdp.send("Accessibility.getPartialAXTree",{objectId:result.objectId,fetchRelatives:false});
    assert.ok(nodes.length);const n=nodes[0],prop=k=>n.properties?.find(x=>x.name===k)?.value?.value;
    return {role:n.role?.value,name:n.name?.value,focused:prop("focused")??false,ignored:n.ignored,expanded:prop("expanded")??null};
  }
  const project=async stage=>page.evaluate(async stage=>{
    window.projectCatalog(stage);const app=document.querySelector("metre-app");await app.updateComplete;
    await app.shadowRoot.querySelector("metre-all-sessions-board").updateComplete;
  },stage);
  const picture=async label=>{
    const f=prefix+"-"+label+".png",bytes=await page.screenshot({path:path.join(out,f),animations:"disabled"});
    shots[f]=createHash("sha256").update(bytes).digest("hex");
  };
  const activeSummary=()=>board.evaluate(b=>{
    const button=b.shadowRoot.activeElement,row=button?.closest(".row");
    return [row?.querySelector(".row-title")?.textContent?.trim(),button?.className];
  });
  async function record(which,stage,target){
    const value=await page.evaluate(([a,b,target])=>{
      const root=b.shadowRoot,active=root.activeElement,all=[...root.querySelectorAll(".row")];
      const focusedRow=all.indexOf(active?.closest(".row"));
      if(!(active instanceof HTMLButtonElement)||focusedRow<0)throw Error("focus left row");
      const r=active.getBoundingClientRect(),hit=root.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {
        mounted:document.querySelector("metre-app")===a&&a.shadowRoot.querySelector("metre-all-sessions-board")===b&&b.isConnected,
        focusPath:document.activeElement===a&&a.shadowRoot.activeElement===b&&active===target,
        selected:a.model.selectedKey,rpc:!!a.model.rpc,usageCallback:!!a.model.onExpandAllSessionsUsage,
        model:a.model.sessions.map(s=>s.key),keys:b.view.rows.map(s=>s.key),
        titles:all.map(row=>row.querySelector(".row-title").textContent.trim()),
        usage:all.map(row=>row.querySelector(".usage-toggle").getAttribute("aria-expanded")),
        panels:root.querySelectorAll(".usage-panel").length,focusedRow,ownerKey:b.view.rows[focusedRow].key,
        className:active.className,visible:active.textContent.trim(),focusVisible:active.matches(":focus-visible"),
        native:active.type==="button"&&!active.disabled,rect:[r.x,r.y,r.width,r.height],
        whollyInView:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.width>0&&r.height>0,
        hit:hit===active||active.contains(hit),
      };
    },[appHandle,boardHandle,target]);
    const ownerKey=stage==="insert"&&!candidate?"catalog-a":"catalog-b";
    const className=which==="title"?"row-title":"usage-toggle",name=which==="title"?rows[ownerKey]:"用量";
    assert.ok(value.mounted&&value.focusPath&&value.focusVisible&&value.native&&value.whollyInView&&value.hit);
    assert.equal(value.selected,null);assert.equal(value.rpc,false);assert.equal(value.usageCallback,false);
    assert.deepEqual(value.model,rawOrder[stage]);assert.deepEqual(value.keys,order[stage]);
    assert.deepEqual(value.titles,order[stage].map(k=>rows[k]));assert.equal(new Set(value.keys).size,value.keys.length);
    assert.deepEqual(value.usage,value.keys.map(()=>"false"));assert.equal(value.panels,0);
    assert.equal(value.ownerKey,ownerKey);assert.equal(value.focusedRow,order[stage].indexOf(ownerKey));
    assert.equal(value.className,className);assert.equal(value.visible,name);
    const ax=await activeAX();
    assert.equal(ax.role,"button");assert.equal(ax.name,name);assert.equal(ax.ignored,false);assert.equal(ax.focused,true);
    if(which==="usage")assert.equal(ax.expanded,false);
    const label=which+"-"+stage;records.push({label,...value,ax});await picture(label);
  }
  for(const which of ["title","usage"]){
    await project("initial");
    // Programmatic anchor is A's title only. B's actual title and its usage button are reached by trusted Tab presses.
    await board.locator(".row-title").first().focus();
    assert.deepEqual(await activeSummary(),["会话 A","row-title"]);
    const trail=which==="title"?[["会话 A","usage-toggle"],["会话 B","row-title"]]:
      [["会话 A","usage-toggle"],["会话 B","row-title"],["会话 B","usage-toggle"]];
    for(const expected of trail){await page.keyboard.press("Tab");assert.deepEqual(await activeSummary(),expected);}
    const target=await board.locator(which==="title"?".row-title":".usage-toggle").nth(1).elementHandle();
    assert.ok(target);await record(which,"initial",target);
    for(const stage of ["insert","remove"]){await project(stage);await record(which,stage,target);}
    await target.dispose();
  }
  const log=await page.evaluate(()=>window.boardWitness);
  assert.deepEqual(log.actions,[]);assert.deepEqual(log.clicks,[["sidebar-footer-all-sessions",true]]);
  assert.deepEqual(log.keys,Array.from({length:5},()=>["Tab",false,true]));
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);assert.equal(Object.keys(shots).length,6);
  console.log("BOARD_ROW_FOCUS_RECEIPT "+JSON.stringify({proofPhase,appPin,helperSha,helperBlob,chromium:browser.version(),records,log,errors,blocked,shots,
    fixture:"real app/sidebar footer/All Sessions; unique synthetic keys only; trusted Tab to two targets; insertion and removal strictly ahead of B; no row activation, usage request or live transport"}));
}finally{await ctx?.close();await browser?.close();}
