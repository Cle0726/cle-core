import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const pins = {
  f650e30065993a103cb9f99e489bf1eedd9ffd66: ["baseline", "3bf051dbbdaab3365ccf650ccb796b2ca076bc48"],
  c4f9aa22119bb21be79a28d9925176cdb0831724: ["candidate", "0ab24df9a166928999bca368ba18a7e6894800f7"],
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.platform, "linux");
assert.equal(process.env.SHOTS_MODE, "bare");
const at = process.argv.indexOf("--out");
assert.ok(at >= 0 && process.argv[at+1]);
const out = path.resolve(process.argv[at+1]);
assert.equal(out, path.resolve("shots"));
const git = (...args) => execFileSync("git", args, {encoding:"utf8",timeout:5000}).trim();
const app = git("rev-parse", "HEAD");
assert.ok(Object.hasOwn(pins, app));
const [phase, leafBlob] = pins[app];
const file = fileURLToPath(import.meta.url), helper = git("rev-parse", process.env.GITHUB_SHA+"^{commit}");
assert.equal(git("hash-object",file),git("rev-parse",helper+":"+path.relative(process.cwd(),file)));
const prefix = "apps/metre-web/src/components/session-meta/";
for(const [name,blob] of [[prefix+"metre-session-meta.ts",leafBlob],[prefix+"session-meta-state.ts","3df52ee5f5e4cdcb3c22bc2c8b0a7400cd5a703d"],["apps/metre-web/vite.config.ts","b52114061121f0e6aafcda67e31d169d106422eb"]]){
  assert.equal(git("rev-parse",app+":"+name),blob);
  assert.equal(git("hash-object",name),blob);
}
git("diff","--quiet","HEAD","--","apps/metre-web");
await mkdir(out,{recursive:true});
const root=path.resolve("apps/metre-web");
const server=await createServer({root,configFile:path.join(root,"vite.config.ts"),server:{host:"127.0.0.1",port:0,hmr:false}});
const denied=[], errors=[], samples=[], shots={}, mismatches=[];
const digest=b=>createHash("sha256").update(b).digest("hex");
const html='<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=icon href="data:,"><title>会话标题 · 键盘验证</title>'+
  '<style>body{margin:18px;background:#f7f7f5;color:#20232b;font:16px system-ui}main{display:grid;gap:16px;max-width:460px;--metre-sans:system-ui;--metre-sidebar:#fff;--metre-surface:#fff;--metre-text:#20232b;--metre-line:#bbb;--metre-accent:#355caa;--metre-muted:#555}h1{font-size:18px}button,input{font:inherit}#next{justify-self:start;padding:5px 13px}</style>'+
  '<h1>会话标题 · 键盘验证</h1><main><div id="mount"></div><button type="button" id="next">下一个控件</button><label>备注 <input id="memo" autocomplete="off"></label></main></html>';
let browser;
try {
  await server.listen();
  const addr=server.httpServer?.address();
  assert.ok(addr&&typeof addr==="object"&&addr.address==="127.0.0.1");
  const origin="http://127.0.0.1:"+addr.port, fixture=origin+"/metre/__title_navigation.html";
  browser=await chromium.launch();
  for(const width of [390,820]){
    const ctx=await browser.newContext({viewport:{width,height:720},locale:"zh-CN",serviceWorkers:"block"});
    try {
      await ctx.route("**/*",async r=>{
        const u=new URL(r.request().url());
        if(u.origin!==origin||!["GET","HEAD"].includes(r.request().method())){denied.push("external-or-write");return r.abort();}
        if(u.href===fixture)return r.fulfill({contentType:"text/html; charset=utf-8",body:html});
        if(!["/metre/src/","/metre/node_modules/","/metre/@id/","/metre/@fs/","/metre/@vite/"].some(p=>u.pathname.startsWith(p))){denied.push("unexpected-loopback");return r.abort();}
        return r.continue();
      });
      await ctx.routeWebSocket("**/*",async ws=>{denied.push("websocket");await ws.close();});
      await ctx.addInitScript(()=>{
        window.__denied=0;
        const block=()=>{window.__denied++;throw Error("runtime transport disabled");};
        for(const k of ["fetch","XMLHttpRequest","WebSocket","EventSource"])Object.defineProperty(window,k,{value:block});
        Object.defineProperty(navigator,"sendBeacon",{value:block});
      });
      for(const mode of ["dirty-tab","dirty-click","clean-tab","enter","escape"]){
        const page=await ctx.newPage();
        try {
          page.setDefaultTimeout(6000);
          page.on("pageerror",()=>errors.push("pageerror"));
          await page.goto(fixture);
          await page.evaluate(async()=>{
            const {SESSION_META_RENAME_EVENT}=await import("/metre/src/components/session-meta/metre-session-meta.ts");
            const el=document.createElement("metre-session-meta");
            el.model={title:"Session Alpha",locked:false,pinnedSummary:""};
            document.querySelector("#mount").append(el);await el.updateComplete;
            const root=el.shadowRoot, events=[], keys=[], focuses=[], clicks=[], inputs=[];
            const name=node=>node?.matches?.("input.title-input")?"editor":node?.matches?.(".title-text")?"title":
              node===document.querySelector("#next")?"next":node===document.querySelector("#memo")?"memo":node===document.body?"body":"other";
            const origin=e=>name(e.composedPath()[0]);
            // Inert observer only: no session, controller, storage or rename implementation exists in this fixture.
            el.addEventListener(SESSION_META_RENAME_EVENT,e=>events.push(e.detail.title));
            document.addEventListener("keydown",e=>{if(["Tab","Enter","Escape"].includes(e.key))keys.push([e.key,origin(e),e.isTrusted]);},true);
            document.addEventListener("focusin",e=>focuses.push([origin(e),e.isTrusted]),true);
            document.addEventListener("click",e=>clicks.push([origin(e),e.isTrusted]),true);
            document.addEventListener("input",e=>inputs.push([origin(e),e.isTrusted]),true);
            window.__titleAudit={
              snap:()=>({active:name(root.activeElement??document.activeElement),modelTitle:el.model.title,
                editing:!!root.querySelector(".title-input"), value:root.querySelector(".title-input")?.value??null,
                title:root.querySelector(".title-text")?.textContent?.trim()??null,events:[...events],keys:[...keys],focuses:[...focuses],
                clicks:[...clicks],inputs:[...inputs],denied:window.__denied}),
              settle:async()=>{await el.updateComplete;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));await el.updateComplete;},
            };
          });
          const snap=()=>page.evaluate(()=>window.__titleAudit.snap());
          const settle=()=>page.evaluate(()=>window.__titleAudit.settle());
          await page.keyboard.press("Tab");assert.equal((await snap()).active,"title");
          await page.keyboard.press("Enter");await settle();
          const entered=await snap();assert.equal(entered.active,"editor");assert.equal(entered.value,"Session Alpha");
          assert.deepEqual(entered.events,[]);
          if(mode!=="clean-tab"){
            await page.keyboard.press("Control+a");await page.keyboard.type("Session Bravo");
          }
          const editing=await snap();
          assert.equal(editing.active,"editor");assert.equal(editing.value,mode==="clean-tab"?"Session Alpha":"Session Bravo");
          assert.deepEqual(editing.events,[]);assert.ok(editing.inputs.every(([n,t])=>n==="editor"&&t===true));
          assert.equal(editing.inputs.length>0,mode!=="clean-tab");
          if(mode==="dirty-click")await page.locator("#memo").click();
          else await page.keyboard.press(mode==="enter"?"Enter":mode==="escape"?"Escape":"Tab");
          await settle();const observed=await snap();
          const filename="session-title-"+width+"-"+mode+"-"+phase+".png";
          shots[filename]=digest(await page.screenshot({path:path.join(out,filename),animations:"disabled"}));
          const want=mode==="enter"||mode==="escape"?"title":mode==="clean-tab"?"next":
            phase==="baseline"?"title":mode==="dirty-click"?"memo":"next";
          const expectedKeys=[["Tab","body",true],["Enter","title",true]];
          if(mode!=="dirty-click")expectedKeys.push([mode==="enter"?"Enter":mode==="escape"?"Escape":"Tab","editor",true]);
          const known=mode==="dirty-tab"||mode==="dirty-click"||mode==="enter"?["Session Bravo"]:[];
          const sample={width,mode,want,observed,filename};samples.push(sample);
          console.log("TITLE_NAVIGATION_SAMPLE="+JSON.stringify(sample));
          if(observed.active!==want)mismatches.push({width,mode,expected:want,actual:observed.active});
          if(observed.active==="next"||observed.active==="memo")assert.ok(observed.focuses.some(([n,t])=>n===observed.active&&t===true));
          assert.equal(observed.editing,false);assert.equal(observed.title,"Session Alpha");assert.equal(observed.modelTitle,"Session Alpha");
          assert.deepEqual(observed.events,known);assert.deepEqual(observed.keys,expectedKeys);
          assert.deepEqual(observed.clicks,mode==="dirty-click"?[["memo",true]]:[]);
          assert.equal(observed.denied,0);
        }finally{await page.close();}
      }
    }finally{await ctx.close();}
  }
  assert.deepEqual(denied,[]);assert.deepEqual(errors,[]);
  const receipt={app,helper,helperFileSha256:digest(await readFile(file)),phase,chromium:browser.version(),samples,shots,denied,errors,mismatches,
    scope:"Browser keyboard on isolated real Lit leaf with inert rename-intent observer. No real rename, controller, gateway, storage or native host."};
  console.log("TITLE_NAVIGATION="+JSON.stringify(receipt));
  await writeFile(path.join(out,"session-title-"+phase+".json"),JSON.stringify(receipt,null,2));
  assert.deepEqual(mismatches,[],"Observed native navigation did not establish the full proposed oracle. See the individual receipts.");
}finally{try{await browser?.close();}finally{await server.close();}}
