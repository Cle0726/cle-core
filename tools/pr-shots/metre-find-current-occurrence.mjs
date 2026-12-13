#!/usr/bin/env node
// Hosted A/B: keep the keyboard-selected find occurrence when earlier rows gain matches.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-find-current-occurrence.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const candidate = "9350d192a1273b1fb4807642d8b7d8770d67287d";
const product = {
  "apps/metre-web/src/components/search/metre-find-bar.test.ts": "c6954069b5bda6fea2b61cf4191dafbf7669ca60",
  "apps/metre-web/src/components/search/metre-find-bar.ts": "ea93bddc191785070136ea90befa8110fdbeee07",
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(dispatch.inputs?.script, script);
const appPin = dispatch.inputs?.sha;
const helper = process.env.GITHUB_SHA;
assert.ok(appPin === baseline || appPin === candidate, "use reviewed exact app pins only");
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = appPin === baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin);
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + baseline);
assert.equal(git("diff", "--name-only", "--no-renames", baseline, helper), script);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
if (phase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + baseline);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", baseline, appPin).split("\n").toSorted(),
    Object.keys(product).toSorted(),
  );
  for (const [name, blob] of Object.entries(product)) {
    assert.equal(git("ls-tree", appPin, "--", name), "100644 blob " + blob + "\t" + name);
  }
}
console.log(JSON.stringify({ app: appPin, helper, helperBlob, phase }));
const outIndex = process.argv.indexOf("--out");
assert.ok(outIndex === -1 || process.argv[outIndex + 1], "missing output directory");
const out = path.resolve(outIndex === -1 ? "pr-shots" : process.argv[outIndex + 1]);
fs.mkdirSync(out, { recursive: true });

const dist = path.join(root, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: path.join(root, "apps", "metre-web"),
    stdio: "inherit",
  },
);
assert.ok(fs.existsSync(path.join(dist, "index.html")));
const origin = "http://127.0.0.1:48258";
const fixed = phase === "candidate";
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".woff2":"font/woff2",
  ".woff":"font/woff", ".svg":"image/svg+xml", ".png":"image/png", ".ico":"image/x-icon" };
const marks = [], browser = await chromium.launch({headless:true});
try {
  const ctx = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,
    locale:"zh-CN",reducedMotion:"reduce",colorScheme:"light",serviceWorkers:"block"});
  try {
    let blocked=0, sockets=0, faults=0;
    await ctx.route("**/*", async route => {
      const req=route.request(), u=new URL(req.url());
      if(req.method()==="GET" && u.origin===origin && u.pathname.startsWith("/metre/")){
        const f=path.resolve(dist,decodeURIComponent(u.pathname.slice(7))||"index.html");
        const type=mime[path.extname(f)];
        if(f.startsWith(dist+path.sep) && type && fs.existsSync(f) && fs.statSync(f).isFile()){
          await route.fulfill({path:f,contentType:type}); return;
        }
      }
      if(req.method()==="GET" && u.origin===origin && u.pathname==="/favicon.ico"){
        await route.fulfill({status:204}); return;
      }
      ++blocked; await route.abort("blockedbyclient");
    });
    await ctx.routeWebSocket("**",async ws=>{++sockets;await ws.close({code:1008,reason:"no sockets"});});
    const page=await ctx.newPage();
    page.on("pageerror",()=>{++faults;});
    page.on("console",msg=>{if(msg.type()==="error") ++faults;});
    await page.goto(origin+"/metre/?scenario=mw-split-board&theme=day");
    await page.waitForFunction(()=>window.Pinkie?.metreWeb?.ready===true);
    await page.bringToFront();
    await page.evaluate(async()=>{
      const old=document.querySelector("metre-app");
      if(!old?.scenarioSnapshot || !CSS.highlights || !window.Highlight) throw Error("stock scenario and native highlights required");
      old.remove(); history.replaceState(null,"","/metre/");
      const thread="agent:metre:find-selection-fixture";
      const host=document.createElement("metre-app");
      const item=(seq,text)=>Object.freeze({type:"event",kind:"assistant_message",id:"m-"+seq,
        sequence:seq,threadId:thread,envelope:{kind:"assistant_message",threadId:thread,sequence:seq,payload:{text}}});
      const a=item(1,"A mark"), b=item(2,"B mark mark"), c=item(3,"C mark");
      const revisions={initial:[a,b,c], earlier:[item(1,"A mark mark"),b,c],
        prepend:[item(4,"X mark"),item(5,"B mark mark"),a,b,c], restore:[a,b,c], removed:[a,c]};
      host.model=Object.freeze({sessions:[{key:thread,label:"合成查找示例"}],selectedKey:thread,connection:"disconnected"});
      // The only injected input is the same projected row-array slot the bridge would publish into.
      // Never call find/refresh/step/controller methods; the app binds items to the timeline and refreshKey.
      host.items=revisions.initial;
      const w=window.__findSelection={host,thread,b,revisions,keys:[],inputs:[],writes:0,initialNode:null};
      window.addEventListener("keydown",e=>{
        if((e.ctrlKey && e.key.toLowerCase()==="f") || e.key==="Enter" || e.key==="Escape"){
          w.keys.push({key:e.key.toLowerCase(),ctrl:e.ctrlKey,trusted:e.isTrusted,field:e.composedPath()[0]?.matches?.(".find-input")===true});
        }
      },true);
      for(const name of ["metre-composer-submit","metre-composer-abort","metre-composer-attach","metre-new-session"]){
        host.addEventListener(name,()=>{++w.writes;},true);
      }
      document.body.append(host);
      await host.updateComplete;
      if(host.model.rpc!=null || host.scenarioSnapshot!=null || !host.shadowRoot.querySelector(".live-shell"))
        throw Error("expected a real disconnected shell with no RPC");
    });
    const app=page.locator("metre-app"), timeline=app.locator("metre-timeline");
    const first=timeline.getByText("A mark",{exact:true});
    await first.click(); // foreground the real timeline. A single click has no text selection.
    assert.equal(await page.evaluate(()=>document.hasFocus() && !getSelection()?.toString()),true);
    await page.keyboard.press("Control+f");
    const bar=app.locator("metre-find-bar"), field=bar.getByRole("textbox",{name:"在会话中查找"});
    await field.waitFor({state:"visible"});
    await field.evaluate(el=>{
      const w=window.__findSelection; w.field=el; w.bar=el.getRootNode().host;
      if(el.getRootNode().activeElement!==el) throw Error("Ctrl+F did not focus the actual field");
      el.addEventListener("input",e=>w.inputs.push(e.isTrusted));
    });
    await page.keyboard.type("mark");
    const snap=async(stage,expected)=>{
      await page.waitForFunction(()=>{
        const w=window.__findSelection;return w.bar.refreshKey===w.host.items &&
          w.host.shadowRoot.querySelector("metre-timeline")?.items===w.host.items &&
          CSS.highlights.get("metre-find-current")?.size===1;
      });
      const rec=await bar.evaluate(async(el,stage)=>{
        const w=window.__findSelection,timeline=w.host.shadowRoot.querySelector("metre-timeline");
        await timeline.updateComplete;
        await Promise.all([...timeline.shadowRoot.querySelectorAll("metre-turn-item")].map(row=>row.updateComplete));
        await el.updateComplete;
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const current=[...CSS.highlights.get("metre-find-current")];
        if(current.length!==1) throw Error("a single real CSS current highlight is required");
        const range=current[0],row=range.startContainer.getRootNode().host;
        if(row.localName!=="metre-turn-item" || range.toString()!=="mark" || !range.startContainer.isConnected)
          throw Error("current highlight did not point at a real matching turn");
        if(stage==="chosen") { w.initialNode=range.startContainer; w.initialRow=row; }
        const input=w.field,rr=el.shadowRoot, state=el.getState();
        const focus=document.hasFocus() && document.activeElement===w.host && w.host.shadowRoot.activeElement===el && rr.activeElement===input;
        const visible=box=>box.width>0 && box.height>0 && box.left>=0 && box.right<=innerWidth && box.bottom<=innerHeight && box.top>=0;
        const rangeRect=range.getBoundingClientRect(), ix=rangeRect.left+rangeRect.width/2, iy=rangeRect.top+rangeRect.height/2;
        const domHit=row.shadowRoot.elementFromPoint(ix,iy);
        const result={stage,thread:row.item.threadId,id:row.item.id,start:range.startOffset,end:range.endOffset,
          label:rr.querySelector(".find-count").textContent, current:state.current,total:state.total,
          originalNode:w.initialNode!==null && range.startContainer===w.initialNode, originalRow:row===w.initialRow, identicalB:row.item===w.b,
          focus, single:true, nativeBackground:[...(CSS.highlights.get("metre-find")??[])].length,
          rangeVisible:visible(rangeRect),fieldVisible:visible(input.getBoundingClientRect()),
          inputValue:input.value,keys:[...w.keys],inputs:[...w.inputs],
          foreground:!!domHit && (range.startContainer.parentElement===domHit || domHit.contains(range.startContainer)),
          noRpc:w.host.model.rpc==null && w.host.model.connection==="disconnected",writes:w.writes};
        return result;
      },stage);
      const name=stage+".png", png=await page.screenshot({path:path.join(out,name),animations:"disabled"});
      const record={...rec,name,bytes:png.length,sha256:createHash("sha256").update(png).digest("hex")};
      console.log(JSON.stringify({app:appPin,helper,helperBlob,phase,checkpoint:record}));marks.push(record);
      assert.deepEqual([rec.id,rec.start,rec.label],expected,stage+" active occurrence");
      assert.equal(rec.end,rec.start+4);assert.equal(rec.thread,"agent:metre:find-selection-fixture");
      assert.ok(rec.focus && rec.fieldVisible && rec.rangeVisible && rec.foreground && rec.noRpc);
      assert.equal(rec.writes,0);assert.equal(rec.inputValue,"mark");
      assert.equal(rec.total,rec.nativeBackground+1);
      assert.equal(rec.label,(rec.current+1)+"/"+rec.total);
      assert.deepEqual(rec.inputs,[true,true,true,true]);assert.ok(rec.keys.every(k=>k.trusted));
      return rec;
    };
    const revise=async key=>page.evaluate(async key=>{
      const w=window.__findSelection;if(!Object.hasOwn(w.revisions,key))throw Error("unknown revision");
      w.host.items=w.revisions[key];await w.host.updateComplete;
    },key);
    await snap("initial",["m-1",2,"1/4"]);
    await page.keyboard.press("Enter");await page.keyboard.press("Enter");
    const chosen=await snap("chosen",["m-2",7,"3/4"]);
    assert.deepEqual(chosen.keys,[{key:"f",ctrl:true,trusted:true,field:false},
      {key:"enter",ctrl:false,trusted:true,field:true},{key:"enter",ctrl:false,trusted:true,field:true}]);
    assert.ok(chosen.originalNode && chosen.identicalB);
    await revise("earlier");
    const earlier=await snap("earlier-hit",fixed?["m-2",7,"4/5"]:["m-2",2,"3/5"]);
    assert.ok(earlier.originalNode && earlier.identicalB);
    await revise("prepend");
    const prepended=await snap("prepended",fixed?["m-2",7,"6/7"]:["m-5",7,"3/7"]);
    assert.equal(prepended.identicalB,fixed);assert.equal(prepended.originalRow,!fixed);
    await revise("restore");await snap("restored",["m-2",7,"3/4"]);
    await revise("removed");await snap("removed",["m-3",2,"2/2"]);
    await page.keyboard.press("Enter");await snap("wrap",["m-1",2,"1/2"]);
    await page.keyboard.press("Escape");await bar.waitFor({state:"detached"});
    const final=await page.evaluate(()=>({keys:window.__findSelection.keys,
      current:CSS.highlights.has("metre-find-current"),background:CSS.highlights.has("metre-find"),
      writes:window.__findSelection.writes}));
    assert.ok(final.keys.at(-1)?.key==="escape" && final.keys.at(-1)?.field && final.keys.at(-1)?.trusted);
    assert.deepEqual([final.current,final.background,final.writes,blocked,sockets,faults],[false,false,0,0,0,0]);
    console.log(JSON.stringify({app:appPin,helper,helperBlob,phase,chromium:browser.version(),marks,final,
      scope:"Disconnected real Ctrl+F shell and native highlight ranges; only synthetic projected rows, zero gateway or OS integration."}));
  } finally {await ctx.close();}
} finally {await browser.close();}
