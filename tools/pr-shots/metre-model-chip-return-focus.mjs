import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const pins = {
  "8ad0b8b0dae0b1420a2d8b93caa84285ba6c9b38": ["baseline", "4f3dc4a5feed2f4dbf4d6626df42a08e60c33a13"],
  "2814e306d4a881ea31ed1851e11370ddf76bf798": ["candidate", "f834ed939ca22c99d4741ea61e1e1dafccf87427"],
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
const prefix="apps/metre-web/src/";
for(const [name,blob] of [[prefix+"components/engine-menu/metre-engine-menu.ts",leafBlob],[prefix+"components/metre-app.ts","d2bd1cd9cbe1efa9d7544342e56999293881a29d"],[prefix+"components/composer/metre-composer-bar.ts","3e98e7e0b87fcaa90372f6da3fd16d93edbcb1e3"],[prefix+"components/engine-menu/engine-menu-controller.ts","622499b6a99deb859cf5f92a75fd602d194dc095"],[prefix+"a11y/focus-manager.ts","8465ab36ff64fb80cf22e4b395fc56990186a597"],[prefix+"a11y/shortcut-router.ts","d0d6c1912855072344c741a05215199d885dd5bf"],["apps/metre-web/vite.config.ts","b52114061121f0e6aafcda67e31d169d106422eb"]]){
  assert.equal(git("rev-parse",app+":"+name),blob);
  assert.equal(git("hash-object",name),blob);
}
git("diff","--quiet","HEAD","--","apps/metre-web");
await mkdir(out,{recursive:true});
const root=path.resolve("apps/metre-web");
const server=await createServer({root,configFile:path.join(root,"vite.config.ts"),server:{host:"127.0.0.1",port:0,hmr:false}});
const denied=[], errors=[], samples=[], shots={}, mismatches=[];
const digest=b=>createHash("sha256").update(b).digest("hex");
const html='<!doctype html><html lang="zh-CN"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=icon href="data:,"><title>Metre 键盘验证</title>'+
  ["tokens","app-surface","layout-shell","motion","theme-accessibility"].map(s=>'<link rel="stylesheet" href="/metre/src/styles/'+s+'.css">').join("")+
  '<style>html,body{margin:0;background:var(--metre-bg);font:14px var(--metre-sans);color:var(--metre-text)}</style></head><body></body></html>';
let browser;
try {
  await server.listen();
  const addr=server.httpServer?.address();
  assert.ok(addr&&typeof addr==="object"&&addr.address==="127.0.0.1");
  const origin="http://127.0.0.1:"+addr.port, fixture=origin+"/metre/__model_chip_navigation.html";
  browser=await chromium.launch();
  for(const width of [1024,1280]){
    const ctx=await browser.newContext({viewport:{width,height:800},locale:"zh-CN",serviceWorkers:"block"});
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
      for(const mode of ["engine","model","model-replaced","model-removed"]){
        const page=await ctx.newPage();
        try{
          page.setDefaultTimeout(10000);page.on("pageerror",()=>errors.push("pageerror"));
          await page.goto(fixture);
          await page.evaluate(async()=>{
            // Import the stock UI, not the networked bootstrap. This is the actual app's
            // normal composer, engine-menu controller and window-capture Escape router.
            await import("/metre/src/components/metre-app.ts");
            const app=document.createElement("metre-app");
            const engine={id:"fixture-engine",kind:"built-in",label:"示例引擎",available:true,models:[{id:"fixture-model",label:"示例模型"}]};
            const menuState={engines:[engine],selectedEngineId:engine.id,selectedModelId:engine.models[0].id};
            const intents=[], changes=[], clicks=[], keys=[];
            app.model={sessions:[],selectedKey:null,connection:"disconnected",engineMenuState:menuState,
              onEngineMenuChange:()=>changes.push("unexpected selection")};
            // No rpc, transport, credentials, native bridge or action handlers.
            for(const k of ["engine-select","engine-model-select","metre-composer-submit","metre-composer-abort"])
              app.addEventListener(k,()=>intents.push(k));
            // The shell closes the overlay from window capture. Snapshot the target's actual
            // ownership *before* that handler can detach its row; sample consumption afterwards.
            const ownersAtDispatch=new WeakMap();let classifyAtDispatch=()=>"not-ready";
            window.addEventListener("keydown",e=>ownersAtDispatch.set(e,classifyAtDispatch(e.composedPath()[0])),true);
            document.body.append(app);await app.updateComplete;
            const composer=app.shadowRoot.querySelector("metre-composer-bar");await composer.updateComplete;
            const el=composer.querySelector('metre-engine-menu[slot="leading"]');await el.updateComplete;
            const root=el.shadowRoot, query=s=>root.querySelector(s);
            const assigned=()=>el.assignedSlot===composer.shadowRoot.querySelector('slot[name="leading"]');
            if(!assigned())throw Error("not the real composer leading slot");
            const kind=n=>n?.getAttribute?.("data-testid")==="model-chip"?"model":n?.getAttribute?.("data-testid")==="engine-chip"?"engine":
              n?.matches?.("button.row")&&root.contains(n)?"row":n?.matches?.("button.model-row")&&root.contains(n)?"model-row":"other";
            classifyAtDispatch=kind;
            const active=()=>{let a=document.activeElement;while(a?.shadowRoot?.activeElement)a=a.shadowRoot.activeElement;return a;};
            document.addEventListener("keydown",e=>{if(["Tab","Escape","Enter"].includes(e.key))keys.push([e.key,ownersAtDispatch.get(e),e.isTrusted,e.defaultPrevented]);},true);
            document.addEventListener("click",e=>clicks.push([kind(e.composedPath()[0]),e.isTrusted]),true);
            const orig=query(".model-chip");
            async function settle(){await app.updateComplete;await composer.updateComplete;await el.updateComplete;
              await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));await app.updateComplete;await el.updateComplete;}
            window.__chip={
              settle,
              async repaint(mode){
                app.model={...app.model,engineMenuState:{...menuState,selectedModelId:null}};await settle();
                if(orig.isConnected)throw Error("conditioning did not detach original model button");
                if(mode==="model-replaced"){app.model={...app.model,engineMenuState:{...menuState}};await settle();}
              },
              snap:()=>({active:kind(active()),assigned:assigned(),sameLeaf:el.isConnected&&el===composer.querySelector('metre-engine-menu'),
                open:!!query('[role="menu"]'),expanded:query('[data-testid="engine-chip"]').getAttribute("aria-expanded"),
                modelPresent:!!query(".model-chip"),originalLive:orig.isConnected,modelId:el.menuState.selectedModelId,
                keys:[...keys],clicks:[...clicks],intents:[...intents],changes:[...changes],denied:window.__denied}),
            };
          });
          const snap=()=>page.evaluate(()=>window.__chip.snap()),settle=()=>page.evaluate(()=>window.__chip.settle());
          const opener=mode==="engine"?"engine":"model",other=opener==="engine"?"model":"engine";
          // Seed focus on the other real button; only use a trusted keyboard step to arrive at the opener.
          await page.getByTestId(other+"-chip").focus();
          await page.keyboard.press(opener==="engine"?"Shift+Tab":"Tab");
          const before=await snap();assert.equal(before.active,opener);assert.equal(before.open,false);
          await page.keyboard.press("Enter");await settle();
          const opened=await snap();assert.ok(opened.open);assert.equal(opened.expanded,"true");assert.deepEqual(opened.clicks,[[opener,true]]);
          for(let i=0;i<4&&(await snap()).active!=="row";i++)await page.keyboard.press("Tab");
          const focused=await snap();assert.equal(focused.active,"row","trusted Tab must reach the actual menu row; never activate it");
          if(mode==="model-replaced"||mode==="model-removed")await page.evaluate(m=>window.__chip.repaint(m),mode);
          const preEsc=await snap();assert.ok(preEsc.open);assert.equal(preEsc.active,"row");
          assert.equal(preEsc.modelPresent,mode!=="model-removed");assert.equal(preEsc.originalLive,!mode.includes("-"));
          const shot=async stage=>{
            const name="model-chip-focus-"+width+"-"+mode+"-"+stage+"-"+phase+".png";
            shots[name]=digest(await page.screenshot({path:path.join(out,name),animations:"disabled"}));return name;
          };
          const openShot=await shot("open");
          await page.keyboard.press("Escape");await settle();const closed=await snap();
          const closedShot=await shot("closed");
          const wanted=phase==="candidate"&&mode!=="engine"&&mode!=="model-removed"?"model":"engine";
          const sample={width,mode,opener,wanted,before,preEsc,closed,openShot,closedShot};samples.push(sample);
          console.log("MODEL_CHIP_SAMPLE="+JSON.stringify(sample));
          if(closed.active!==wanted)mismatches.push({width,mode,wanted,actual:closed.active});
          assert.equal(closed.open,false);assert.equal(closed.expanded,"false");
          assert.ok(closed.assigned&&closed.sameLeaf);assert.equal(closed.modelId,mode==="model-removed"?null:"fixture-model");
          assert.deepEqual(closed.clicks,[[opener,true]]);assert.deepEqual(closed.changes,[]);assert.deepEqual(closed.intents,[]);
          assert.ok(closed.keys.every(e=>e[2]===true));
          assert.deepEqual(closed.keys.filter(e=>e[0]==="Enter").map(e=>e.slice(0,3)),[["Enter",opener,true]]);
          assert.deepEqual(closed.keys.filter(e=>e[0]==="Escape"),[["Escape","row",true,true]]);
          assert.equal(closed.denied,0);
        }finally{await page.close();}
      }
    }finally{await ctx.close();}
  }
  assert.deepEqual(denied,[]);assert.deepEqual(errors,[]);
  const receipt={app,helper,helperFileSha256:digest(await readFile(file)),phase,chromium:browser.version(),samples,shots,denied,errors,mismatches,
    scope:"Synthetic model on the actual app/composer/engine menu and global Escape router. Browser keyboard only; no engine/model selection, RPC, native host or provider."};
  console.log("MODEL_CHIP_FOCUS="+JSON.stringify(receipt));
  await writeFile(path.join(out,"model-chip-focus-"+phase+".json"),JSON.stringify(receipt,null,2));
  assert.deepEqual(mismatches,[],"Observed native navigation did not establish the full proposed oracle. See the individual receipts.");
}finally{try{await browser?.close();}finally{await server.close();}}
