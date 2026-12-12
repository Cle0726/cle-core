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

const helperScript = "tools/pr-shots/metre-attachment-same-label.mjs";
const pins = {
  baseline:"12d64a2a969558c6ebda903ee29822ae011d74a9",candidate:"89254e9e4d754a8a519b435a5096dd873cf52e16",
  product:{
    "apps/metre-web/src/components/attachments/metre-attachment-tray.test.ts":"0386b83e943ab581007ed355e31f3163eb11d889",
    "apps/metre-web/src/components/attachments/metre-attachment-tray.ts":"d8c9a64e950f111736a242c08503e44667b8bf28",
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
const distRoot=fs.mkdtempSync(path.join(tmpdir(),"attachment-same-label-"));
const appRoot=path.join(repoRoot,"apps","metre-web");
const ioEntry=path.join(appRoot,"src","main.ts").replaceAll("\\","/");
let replaced=0;
const makeFixture=[
 'import "./styles/tokens.css";import "./styles/app-surface.css";import "./styles/layout-shell.css";import "./styles/motion.css";import "./styles/theme-accessibility.css";',
 'import "./components/metre-app.js";import {INITIAL_ATTACHMENT_MODEL,addAttachments} from "./state/attachment-state.ts";',
 'const a=document.querySelector("metre-app"),key="agent:demo:attachments";',
 'const f=(id,name,size)=>({id,name,size});',
 'const fixtures={different:[f("r1","report.pdf",1024),f("r2","report.pdf",1025),f("u","guide.pdf",42)],same:[f("s1"," notes.txt",16),f("s2","notes.txt",16),f("u","guide.pdf",42)],solo:[f("r2","report.pdf",1025)]};',
 'window.__hydrate=async mode=>{const batch=addAttachments(INITIAL_ATTACHMENT_MODEL,fixtures[mode]);if(batch.rejected.length)throw Error("metadata rejected");a.model={connection:"connected",sessions:[{key,label:"附件样例",updatedAt:1700000000000,hasActiveRun:false}],selectedKey:key,composerLive:{attachments:batch.model,sendKey:"enter",tempoTier:"off",queuedItems:[],quotedReply:null,slashCommands:[]}};await a.updateComplete;const bar=a.shadowRoot.querySelector("metre-composer-bar");await bar.updateComplete;const tray=bar.shadowRoot.querySelector("metre-attachment-tray");await tray.updateComplete;};',
 'window.__hydrate("different").catch(e=>setTimeout(()=>{throw e;}));',
].join("\n");
await build({
  root:appRoot,configFile:path.join(appRoot,"vite.config.ts"),
  plugins:[{name:"synthetic-attachment-metadata-only",enforce:"pre",transform(_code,id){
    if(id.replaceAll("\\","/")!==ioEntry)return null;
    replaced++;return {code:makeFixture,map:null};
  }}],build:{outDir:distRoot,emptyOutDir:false,sourcemap:false},
});
assert.equal(replaced,1);
assert.ok(fs.existsSync(path.join(distRoot,"index.html")));
const unauthorized=[],errors=[],shots={},records=[];
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".woff2":"font/woff2",".png":"image/png"};
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,"http://fixture");
  if(u.pathname==="/favicon.ico"&&req.method==="GET"){res.writeHead(204).end();return;}
  const rel=decodeURIComponent(u.pathname.slice(7))||"index.html",f=path.resolve(distRoot,rel);
  if(!["GET","HEAD"].includes(req.method)||!u.pathname.startsWith("/metre/")||!f.startsWith(distRoot+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){
    unauthorized.push(req.method+":"+u.pathname);res.writeHead(403).end();return;
  }
  res.setHeader("Content-Type",mime[path.extname(f)]??"application/octet-stream");
  if(req.method==="HEAD"){res.end();return;}fs.createReadStream(f).pipe(res);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const prefix="attachment-same-label-"+proofPhase;
const stock=proofPhase==="baseline";
async function runWidth(browser,width){
  const ctx=await browser.newContext({viewport:{width,height:900},colorScheme:"light",locale:"zh-CN",deviceScaleFactor:1,reducedMotion:"reduce",serviceWorkers:"block"});
  try {
    await ctx.route("**/*",async route=>{
      const q=route.request(),u=new URL(q.url());
      if(u.origin===origin&&["GET","HEAD"].includes(q.method())&&(u.pathname.startsWith("/metre/")||u.pathname==="/favicon.ico"))return route.continue();
      unauthorized.push("http:"+q.method()+":"+u.pathname);await route.abort("blockedbyclient");
    });
    await ctx.routeWebSocket("**/*",async ws=>{unauthorized.push("socket");await ws.close({code:1008,reason:"static fixture only"});});
    await ctx.addInitScript(()=>{
      window.__forbidden=[];window.__events=[];
      const deny=n=>{window.__forbidden.push(n);throw Error("no "+n+" in this metadata-only fixture");};
      for(const n of ["readAsArrayBuffer","readAsBinaryString","readAsDataURL","readAsText"])
        FileReader.prototype[n]=()=>deny("file-read:"+n);
      for(const n of ["click","showPicker"]){const original=HTMLInputElement.prototype[n];if(original)HTMLInputElement.prototype[n]=function(...args){
        if(this.type==="file")return deny("file-picker:"+n);return original.apply(this,args);
      };}
      for(const type of ["keydown","keyup","click","attachment-removed","metre-composer-attachment-remove","metre-composer-submit","metre-session-jump"]){
        window.addEventListener(type,event=>{
          const el=event.composedPath().find(n=>n?.matches?.("button.remove"));
          if(!el&&!type.startsWith("attachment-")&&!type.startsWith("metre-"))return;
          window.__events.push({type,trusted:event.isTrusted,key:event.key??null,detail:typeof event.detail==="number"?event.detail:null,id:event.detail?.id??null,label:el?.getAttribute("aria-label")??null});
          // Keep the native tray -> composer forwarding, but capture the final
          // public intent at the private host boundary. Nothing is attached to a live controller.
          if(type==="metre-composer-attachment-remove")event.stopImmediatePropagation();
          if(type==="metre-composer-submit"||type==="metre-session-jump")deny(type);
        },true);
      }
    });
    const page=await ctx.newPage();page.setDefaultTimeout(15000);
    page.on("pageerror",error=>errors.push(error.message));page.on("filechooser",()=>unauthorized.push("filechooser"));
    await page.goto(origin+"/metre/");await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
    const app=page.locator("metre-app"), bar=app.locator("metre-composer-bar"), tray=bar.locator("metre-attachment-tray");
    await tray.getByRole("list",{name:"附件"}).waitFor({state:"visible"});
    // Narrow shells may initially expose the overlay. Do not close the normal dock on wide layouts.
    if(width<=390){
      const toggle=app.locator("metre-topbar").getByRole("button",{name:"切换侧边栏",exact:true});
      if(await toggle.getAttribute("aria-expanded")==="true")await toggle.click();
    }
    const picture=async name=>{const file=prefix+"-"+width+"-"+name+".png",bytes=await page.screenshot({path:path.join(out,file),animations:"disabled"});
      shots[file]=createHash("sha256").update(bytes).digest("hex");};
    for(const mode of ["different","same","solo"]){
      await page.evaluate(async m=>window.__hydrate(m),mode);
      await tray.scrollIntoViewIfNeeded();
      const rows=tray.getByRole("listitem");
      const names=mode==="different"?["report.pdf","report.pdf","guide.pdf"]:mode==="same"?["notes.txt","notes.txt","guide.pdf"]:["report.pdf"];
      const details=stock||mode==="solo"?names.map(()=>null):mode==="different"?["1024 B","1025 B",null]:["16 B · 1/2","16 B · 2/2",null];
      const labels=names.map((n,i)=>details[i]?n+"（"+details[i]+"）":n);
      assert.equal(await rows.count(),names.length);
      const rendered=await rows.evaluateAll(els=>els.map(el=>{
        const name=el.querySelector(".name"),detail=el.querySelector(".detail"),remove=el.querySelector("button.remove");
        const box=n=>{const r=n.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(x=>Math.round(x*10)/10);};
        return {name:name.textContent.trim(),title:name.title,detail:detail?.textContent??null,aria:remove.getAttribute("aria-label"),rect:box(el),detailRect:detail?box(detail):null,removeRect:box(remove)};
      }));
      assert.deepEqual(rendered.map(x=>x.name),names);assert.deepEqual(rendered.map(x=>x.title),labels);
      assert.deepEqual(rendered.map(x=>x.detail),details);assert.deepEqual(rendered.map(x=>x.aria),labels.map(x=>"移除附件 "+x));
      for(const item of rendered){
        for(const r of [item.rect,item.detailRect,item.removeRect].filter(Boolean)){
          assert.ok(r[0]>=-0.5&&r[2]<=width+0.5&&r[2]>r[0]&&r[1]>=-0.5&&r[3]<=900.5&&r[3]>r[1],"chip detail or control escapes viewport: "+JSON.stringify(item));
        }
      }
      const target=rows.nth(mode==="solo"?0:1).getByRole("button",{name:"移除附件 "+labels[mode==="solo"?0:1],exact:true});
      // Trial click only confirms the original native button is not hidden behind an overlay.
      await target.click({trial:true});
      if(mode!=="solo"){
        await rows.nth(0).getByRole("button").focus();
        await page.keyboard.press("Tab");
      }else await target.focus();
      assert.ok(await target.evaluate(b=>b.getRootNode().activeElement===b),"native focus should be on actual remove button");
      await picture(mode);
      const mark=await page.evaluate(()=>window.__events.length);
      if(!stock&&mode!=="solo"){
        await page.keyboard.press("Enter");
        const action=await page.evaluate(n=>window.__events.slice(n),mark);
        assert.deepEqual(action.filter(x=>["keydown","keyup"].includes(x.type)).map(x=>[x.type,x.key,x.trusted]),[["keydown","Enter",true],["keyup","Enter",true]]);
        assert.deepEqual(action.filter(x=>x.type==="click").map(x=>[x.label,x.trusted,x.detail]),[["移除附件 "+labels[1],true,0]]);
        const id=mode==="different"?"r2":"s2";
        for(const t of ["attachment-removed","metre-composer-attachment-remove"])assert.deepEqual(action.filter(x=>x.type===t).map(x=>x.id),[id]);
        assert.deepEqual(await rows.count(),names.length,"fixture captures intent only; never remove any data");
        records.push({width,mode,rendered,action});
      }else records.push({width,mode,rendered,action:[]});
    }
    assert.deepEqual(await page.evaluate(()=>window.__forbidden),[]);
    return await page.evaluate(()=>window.__events.map(e=>e.type));
  }finally{await ctx.close();}
}
let browser;
try{
  browser=await chromium.launch({headless:true});for(const w of [390,820])await runWidth(browser,w);
  assert.deepEqual(unauthorized,[]);assert.deepEqual(errors,[]);assert.equal(Object.keys(shots).length,6);
  console.log("ATTACHMENT_SAME_LABEL_RECEIPT "+JSON.stringify({proofPhase,appPin,helperSha,helperBlob,chromium:browser.version(),records,shots,unauthorized,errors,metadataOnly:true}));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
