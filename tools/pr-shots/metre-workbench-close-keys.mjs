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

const helperScript = "tools/pr-shots/metre-workbench-close-keys.mjs";
const pins = {
  baseline:"bd3054481dfb3f0e6bfdb6162796a7ace003523f",candidate:"62e55b2032e11adbb2662463bae9356802e9ac18",
  product:{
    "apps/metre-web/src/components/workbench/metre-workbench-pane.test.ts":"6026c789c6db804ca2295a6cce9d0accfa510051",
    "apps/metre-web/src/components/workbench/metre-workbench-pane.ts":"b07b5f06b0b66d2f9727d67a2ce69f47154ab1ee",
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
const distRoot=fs.mkdtempSync(path.join(tmpdir(),"workbench-native-keys-"));
const appRoot=path.join(repoRoot,"apps","metre-web");
const ioEntry=path.join(appRoot,"src","main.ts").replaceAll("\\","/");
let replaced=0;
// Replace ONLY the I/O bootstrap for synthetic hydration. Every component, bridge,
// tab store, Lit template, and event/host listener is the unmodified app checkout.
const fixtureEntry = [
  'import "./styles/tokens.css";','import "./styles/app-surface.css";',
  'import "./styles/layout-shell.css";','import "./styles/motion.css";',
  'import "./styles/theme-accessibility.css";','import "./components/metre-app.js";',
  'import {bindDiffWorkbenchLive} from "./controllers/diff-workbench-wire.js";',
  'const app=document.querySelector("metre-app");',
  'const initial={connection:"connected",selectedKey:null,sessions:[]};',
  'let wire;const render=()=>{app.model={...initial,...wire.getModelFields()}};',
  'wire=bindDiffWorkbenchLive({target:app,getConnectionState:()=>"connected",onChange:render});',
  'const bridge=wire.getBridge();',
  'bridge.openTerminalTab("item-a","甲记录");bridge.openTerminalTab("item-b","乙记录");',
  'wire.ingestGatewayEvent({event:"terminal.data",payload:{sessionId:"item-a",data:"甲页 · 合成内容"}});',
  'wire.ingestGatewayEvent({event:"terminal.data",payload:{sessionId:"item-b",data:"乙页 · 合成内容"}});',
  'bridge.selectTab("terminal:item-a");render();',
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
const prefix="workbench-close-key-"+proofPhase;
const a="terminal:item-a",b="terminal:item-b";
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
    const app=page.locator("metre-app"),pane=app.locator("metre-workbench-pane");
    const opener=app.locator("metre-topbar").getByRole("button",{name:"工作台",exact:true});
    await opener.click();
    const primary=pane.locator('[role="tab"][title="甲记录"]'),secondary=pane.locator('[role="tab"][title="乙记录"]');
    const one=primary.getByRole("button",{name:"关闭甲记录",exact:true}),two=secondary.getByRole("button",{name:"关闭乙记录",exact:true});
    const back=pane.getByRole("button",{name:"返回对话",exact:true});
    await two.waitFor();await pane.getByText("甲页 · 合成内容",{exact:true}).waitFor();
    const capture=await pane.elementHandle();
    const state=()=>page.evaluate(ref=>{
      const h=document.querySelector("metre-app"),p=h.shadowRoot.querySelector("metre-workbench-pane");
      const actual=p?.shadowRoot?.activeElement;
      return {same:p===ref&&!!p?.isConnected, tabs:p?[...p.shadowRoot.querySelectorAll('[role="tab"]')].map(n=>[n.title,n.getAttribute("aria-selected")=== "true"]):[],
        active:h.model.workbenchActiveTabId,content:h.model.workbenchActiveContent,shown:p?.querySelector("pre")?.textContent??null,
        focus:actual?.getAttribute("aria-label")??actual?.getAttribute("title")??null};
    },capture);
    const events=()=>page.evaluate(()=>window.__workbenchWitness.map(x=>[...x.info,x.e.defaultPrevented]));
    await page.evaluate(()=>{
      const logs=window.__workbenchWitness=[];
      for(const kind of ["keydown","keyup","click","workbench-tab-select","workbench-tab-close","workbench-close"]){
        window.addEventListener(kind,e=>{
          const p=e.composedPath();
          const pane=p.find(x=>x instanceof HTMLElement && x.localName==="metre-workbench-pane");
          if(!pane)return;
          const control=p.find(x=>x instanceof HTMLElement && (x.matches("button")||x.getAttribute("role")==="tab"));
          logs.push({e,info:[kind,e.key??null,e.isTrusted,e.detail?.tabId??null,control?.getAttribute("aria-label")??control?.getAttribute("title")??null,typeof e.detail==="number"?e.detail:null]});
        },true);
      }
    });
    const picture=async name=>{const file=prefix+"-"+mode+"-"+name+".png";const bytes=await page.screenshot({path:path.join(out,file),animations:"disabled"});shots[file]=createHash("sha256").update(bytes).digest("hex");};
    const focused=loc=>loc.evaluate(el=>el.getRootNode().activeElement===el);
    const press=key=>page.keyboard.press(key);
    try{
      await primary.click();assert.ok(await focused(primary));
      await press("ArrowRight");assert.ok(await focused(secondary));
      assert.equal((await state()).active,a);
      await press("ArrowLeft");assert.ok(await focused(primary));
      await press("Tab");assert.ok(await focused(one));
      await press("Tab");assert.ok(await focused(two));
      const before=await state();assert.equal(before.active,a);
      assert.deepEqual(before.tabs,[["甲记录",true],["乙记录",false]]);assert.equal(before.focus,"关闭乙记录");assert.ok(before.same);
      const preKeys=await events();
      assert.equal(preKeys.filter(x=>x[0]==="keydown"&&x[2]&&x[1]==="Tab").length,2);
      await picture("before");
      const from=preKeys.length;
      if(mode==="pointer"){await two.click();}
      else{await press(mode==="enter"?"Enter":"Space");}
      const good=proofPhase==="candidate"||mode==="pointer";
      if(good){await secondary.waitFor({state:"detached"});}
      else{await secondary.locator('button').waitFor();await pane.getByText("乙页 · 合成内容",{exact:true}).waitFor();}
      const final=await state(),action=(await events()).slice(from);
      assert.ok(final.same);assert.equal(final.active,good?a:b);assert.equal(final.content,good?"甲页 · 合成内容":"乙页 · 合成内容");
      assert.equal(final.shown,final.content);
      assert.deepEqual(final.tabs,good?[["甲记录",true]]:[["甲记录",false],["乙记录",true]]);
      assert.deepEqual(action.filter(x=>x[0]==="workbench-tab-close").map(x=>x[3]),good?[b]:[]);
      assert.deepEqual(action.filter(x=>x[0]==="workbench-tab-select").map(x=>x[3]),good?[]:[b]);
      const clicks=action.filter(x=>x[0]==="click"&&x[4]==="关闭乙记录");
      assert.equal(clicks.length,good?1:0);
      if(good){assert.ok(clicks[0][2]);assert.equal(clicks[0][5],mode==="pointer"?1:0);}
      if(mode!=="pointer"){
        const downs=action.filter(x=>x[0]==="keydown"&&x[4]==="关闭乙记录"&&x[1]===(mode==="enter"?"Enter":" "));
        assert.equal(downs.length,1);assert.ok(downs[0][2]);assert.equal(downs[0][6],!good);
      }
      await picture("after");
      const retFrom=(await events()).length;await back.click();
      await pane.waitFor({state:"detached"});await opener.waitFor();
      assert.equal(await opener.getAttribute("aria-pressed"),"false");
      await page.waitForFunction(()=>document.querySelector("metre-app")?.shadowRoot?.querySelector("metre-topbar")?.shadowRoot?.activeElement?.textContent?.trim()==="工作台");
      const ret=(await events()).slice(retFrom);
      assert.equal(ret.filter(x=>x[0]==="workbench-close").length,1);
      assert.equal(ret.filter(x=>x[0]==="workbench-tab-close"||x[0]==="workbench-tab-select").length,0);
      return {mode,before,final,action,controls:{tabSteps:2,arrowFocusOnly:true,returnClosesPane:true,returnsToOpener:true}};
    }catch(err){
      console.log("WORKBENCH_KEY_DIAGNOSTIC "+JSON.stringify({proofPhase,mode,state:await state(),events:await events(),errors,unauthorized}));
      await picture("unfinished");throw err;
    }finally{await capture?.dispose();}
  }finally{await ctx.close();}
}
let browser;
try{
  browser=await chromium.launch({headless:true});
  for(const mode of ["enter","space","pointer"])records.push(await runCase(browser,mode));
  assert.deepEqual(unauthorized,[]);assert.deepEqual(errors,[]);assert.equal(Object.keys(shots).length,6);
  console.log("WORKBENCH_CLOSE_KEY_RECEIPT "+JSON.stringify({proofPhase,appPin,helperSha,helperBlob,chromium:browser.version(),records,shots,errors,unauthorized,fixture:"synthetic hydrated production host+wire; no gateway or real terminal"}));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
