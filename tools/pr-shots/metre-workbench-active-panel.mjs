import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";


const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-workbench-active-panel.mjs";
const pins = {
  baseline:"bff7c6c681644e34f6002bf391017df411efdd4f",candidate:"85cf2842b69a30048d9d29363147e5e5f41ffd30",
  product:{
    "apps/metre-web/src/components/workbench/metre-workbench-pane.test.ts":"4ce8849a290ee78aac409140802f3dc9ffa24ef4",
    "apps/metre-web/src/components/workbench/metre-workbench-pane.ts":"4592f02991c1a0e3e76f923427e4410bc4c05540",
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
const distRoot=fs.mkdtempSync(path.join(tmpdir(),"workbench-active-panel-"));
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
  'const initial={connection:"disconnected",selectedKey:null,sessions:[]};',
  'let wire;const render=()=>{app.model={...initial,...wire.getModelFields()}};',
  'wire=bindDiffWorkbenchLive({target:app,getConnectionState:()=>"disconnected",onChange:render});',
  'const bridge=wire.getBridge();',
  'bridge.openTerminalTab("item-a","甲记录");bridge.openTerminalTab("item-b","乙记录");',
  'wire.ingestGatewayEvent({event:"terminal.data",payload:{sessionId:"item-a",data:"甲页 · 合成内容"}});',
  'wire.ingestGatewayEvent({event:"terminal.data",payload:{sessionId:"item-b",data:"乙页 · 合成内容"}});',
  'bridge.selectTab("terminal:item-a");render();',
  'window.fixtureView=mode=>{if(mode==="stale"){app.model={...initial,...wire.getModelFields(),workbenchActiveTabId:"stale",workbenchActiveContent:null};}else if(mode==="empty"){for(const t of [...wire.getModelFields().workbenchTabs])bridge.closeTab(t.id);}else throw Error("unknown fixture mode")};',
  'void app.updateComplete.then(()=>{app.shadowRoot.querySelector("metre-topbar").dispatchEvent(new CustomEvent("metre-topbar-pane-select",{detail:{mode:"workbench"},composed:true,bubbles:true}));});',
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
const prefix="workbench-active-panel-"+proofPhase;
const a="terminal:item-a",b="terminal:item-b";
// Browser-only witness. The real pane, MetreApp renderer, wire and tab store remain unmodified.
// Only the offline input replaces main.ts. No client, terminal, shell, auth or service is created.
let browser;
let ctx;
try {
  browser = await chromium.launch({ headless:true });
  ctx = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,locale:"zh-CN",colorScheme:"light",reducedMotion:"reduce",serviceWorkers:"block"});
  await ctx.route("**/*",async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin && ["/metre/","/favicon.ico"].some(v=>v==="/favicon.ico"?u.pathname===v:u.pathname.startsWith(v)) && ["GET","HEAD"].includes(req.method()))return route.continue();
    unauthorized.push("http:"+req.method()+":"+u.pathname);await route.abort("blockedbyclient");
  });
  await ctx.routeWebSocket("**/*",async ws=>{unauthorized.push("socket");await ws.close({code:1008,reason:"offline fixture"});});
  const page=await ctx.newPage();page.setDefaultTimeout(12000);
  page.on("pageerror",error=>errors.push(error.message));
  await page.goto(origin+"/metre/");await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
  const pane=page.locator("metre-app").locator("metre-workbench-pane");
  const tabA=pane.locator('[role="tab"][title="甲记录"]'),tabB=pane.locator('[role="tab"][title="乙记录"]');
  await tabA.waitFor();
  const ref=await pane.elementHandle(); assert.ok(ref);
  const cdp=await ctx.newCDPSession(page);
  await cdp.send("Accessibility.enable");
  const nodeExpr='document.querySelector("metre-app").shadowRoot.querySelector("metre-workbench-pane").shadowRoot.querySelector(';
  async function ax(selector){
    const {result}=await cdp.send("Runtime.evaluate",{expression:nodeExpr+JSON.stringify(selector)+")",returnByValue:false,objectGroup:"workbench-proof"});
    if(!result.objectId)return null;
    const {nodes}=await cdp.send("Accessibility.getPartialAXTree",{objectId:result.objectId,fetchRelatives:false});
    const n=nodes[0];assert.ok(n,"expected queried AX node");
    const prop=k=>n.properties?.find(x=>x.name===k)?.value;
    return {id:n.backendDOMNodeId,ignored:n.ignored,role:n.role?.value??null,name:n.name?.value??null,
      selected:prop("selected")?.value??null,controls:prop("controls")?.relatedNodes?.map(t=>t.backendDOMNodeId)??[]};
  }
  const dom=()=>page.evaluate(ref=>{
    const app=document.querySelector("metre-app"),p=app.shadowRoot.querySelector("metre-workbench-pane"),r=p.shadowRoot;
    const selected=r.querySelector('[role="tab"][aria-selected="true"]'),panel=r.querySelector('[role="tabpanel"]'),content=r.querySelector(".content");
    const target=selected?.getAttribute("aria-controls"),named=panel?.getAttribute("aria-labelledby");
    const label=named?r.getElementById(named):null;
    const pre=p.querySelector("pre"),slot=content?.querySelector("slot");
    return {same:p===ref&&p.isConnected,offline:app.model.connection==="disconnected",active:app.model.workbenchActiveTabId,
      rows:[...r.querySelectorAll('[role="tab"]')].map(t=>[t.title,t.getAttribute("aria-selected")==="true"]),
      text:pre?.textContent??null,modelText:app.model.workbenchActiveContent??null,slotContainsPre:!!pre&&!!slot?.assignedElements().includes(pre),
      empty:!!r.querySelector(".empty-state"),hasBody:!!content,panelCount:r.querySelectorAll('[role="tabpanel"]').length,
      controls:r.querySelectorAll('[role="tab"][aria-controls]').length,labels:r.querySelectorAll("[aria-labelledby]").length,
      targetIsPanel:!!target&&r.getElementById(target)===panel,panelIsContent:!!panel&&panel===content,
      label:label?.textContent??null,labelOfSelection:!!label&&label===selected?.querySelector(".tab-label")};
  },ref);
  await page.evaluate(()=>{
    window.proofEvents=[];
    for(const kind of ["keydown","click","workbench-tab-select","workbench-tab-close","workbench-close"]){
      window.addEventListener(kind,e=>{
        if(!e.composedPath().some(n=>n instanceof HTMLElement && n.localName==="metre-workbench-pane"))return;
        window.proofEvents.push({kind, trusted:e.isTrusted,key:e.key??null,shift:!!e.shiftKey,id:e.detail?.tabId??null});
      },true);
    }
  });
  const screenshot=async name=>{
    const file=prefix+"-"+name+".png";
    const bytes=await page.screenshot({path:path.join(out,file),animations:"disabled"});
    shots[file]=createHash("sha256").update(bytes).digest("hex");
  };
  const candidate=proofPhase==="candidate";
  async function selected(name,id,label,shown){
    await pane.locator("pre").filter({hasText:shown}).waitFor();
    const d=await dom(),t=await ax('[role="tab"][aria-selected="true"]'),inactive=await ax('[role="tab"][aria-selected="false"]'),body=await ax(".content");
    assert.ok(d.same && d.offline && d.hasBody && !d.empty && d.slotContainsPre);
    assert.equal(d.active,id);assert.equal(d.text,shown);assert.equal(d.modelText,shown);
    assert.deepEqual(d.rows,[["甲记录",id===a],["乙记录",id===b]]);
    assert.equal(t.role,"tab");assert.equal(t.selected,true);assert.equal(t.ignored,false);assert.deepEqual(inactive.controls,[]);
    assert.equal(d.panelCount,Number(candidate));assert.equal(d.controls,Number(candidate));
    assert.equal(d.labels,Number(candidate));assert.equal(d.targetIsPanel,candidate);assert.equal(d.panelIsContent,candidate);
    assert.equal(d.label,candidate?label:null);assert.equal(d.labelOfSelection,candidate);
    if(candidate){
      assert.equal(body.ignored,false);assert.equal(body.role,"tabpanel");assert.equal(body.name,label);
      assert.deepEqual(t.controls,[body.id],"Chromium AX tab must control the actual displayed panel");
    }else{
      assert.notEqual(body.role,"tabpanel");assert.deepEqual(t.controls,[]);assert.notEqual(body.name,label);
    }
    records.push({name,dom:d,tabAX:t,inactiveAX:inactive,bodyAX:body});await screenshot(name);
  }
  const focused=loc=>loc.evaluate(e=>e.getRootNode().activeElement===e);
  const events=()=>page.evaluate(()=>window.proofEvents);
  // Seed the selected tab normally, then use real browser traversal and verify
  // the Arrow moves only focus. Only Enter dispatches the second selection.
  await tabA.click();assert.ok(await focused(tabA));await selected("A",a,"甲记录","甲页 · 合成内容");
  await page.keyboard.press("Tab");assert.ok(await focused(tabA.getByRole("button",{name:"关闭甲记录"})));
  await page.keyboard.press("Shift+Tab");assert.ok(await focused(tabA));
  await page.keyboard.press("ArrowRight");assert.ok(await focused(tabB));assert.equal((await dom()).active,a);
  await page.keyboard.press("Enter");await selected("B",b,"乙记录","乙页 · 合成内容");assert.ok(await focused(tabB));
  await tabA.click();await selected("A-again",a,"甲记录","甲页 · 合成内容");
  const log=await events();
  assert.deepEqual(log.filter(e=>e.kind==="keydown"&&e.trusted).map(e=>[e.key,e.shift]),[["Tab",false],["Shift",true],["Tab",true],["ArrowRight",false],["Enter",false]]);
  assert.equal(log.filter(e=>e.kind==="click"&&e.trusted).length,2);
  assert.deepEqual(log.filter(e=>e.kind==="workbench-tab-select").map(e=>e.id),[a,b,a]);
  assert.equal(log.filter(e=>e.kind==="workbench-tab-close"||e.kind==="workbench-close").length,0);
  for(const mode of ["stale","empty"]){
    await page.evaluate(async mode=>{
      window.fixtureView(mode);
      const app=document.querySelector("metre-app");await app.updateComplete;
      await app.shadowRoot.querySelector("metre-workbench-pane").updateComplete;
    },mode);
    const d=await dom();
    assert.ok(d.same && d.offline);assert.equal(d.text,null);assert.equal(d.modelText,null);
    assert.equal(d.panelCount,0);assert.equal(d.controls,0);assert.equal(d.labels,0);assert.equal(d.empty,mode==="empty");
    assert.equal(d.hasBody,mode==="stale");assert.equal(d.active,mode==="stale"?"stale":null);
    assert.deepEqual(d.rows,mode==="stale"?[["甲记录",false],["乙记录",false]]:[]);
    const tree=await cdp.send("Accessibility.getFullAXTree");
    assert.equal(tree.nodes.filter(n=>!n.ignored && n.role?.value==="tabpanel").length,0);
    const controls=[];
    if(mode==="stale"){for(const title of ["甲记录","乙记录"]){const n=await ax('[role="tab"][title="'+title+'"]');assert.deepEqual(n.controls,[]);controls.push(n);}}
    records.push({name:mode,dom:d,visibleAXPanels:0,controls});await screenshot(mode);
  }
  assert.deepEqual(await events(),log);assert.deepEqual(unauthorized,[]);assert.deepEqual(errors,[]);
  assert.equal(Object.keys(shots).length,5);
  const receipt={proofPhase,appPin,helperSha,helperBlob,chromium:browser.version(),records,log,shots,unauthorized,errors,fixture:"inert disconnected real MetreApp/view/store/event bridge; hydration only, no real terminal or gateway; Chromium DOM+AX, not screen-reader/macOS proof"};
  fs.writeFileSync(path.join(out,prefix+"-receipt.json"),JSON.stringify(receipt,null,2)+"\n");
  console.log("WORKBENCH_ACTIVE_PANEL_RECEIPT "+JSON.stringify(receipt));
} finally {
  await ctx?.close();await browser?.close();await new Promise(r=>server.close(r));
}
