import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const PINS = {
  bd3054481dfb3f0e6bfdb6162796a7ace003523f: ["baseline", "c7734418675617beeb168612f25e8c7907d94d94"],
  f32646ff3fefceceeb0fafe07ccdd9788156bee4: ["candidate", "5dc2d2d5fd31ad3f2c37496dad843824ba4fdf2d"],
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.platform, "linux");
assert.equal(process.env.SHOTS_MODE, "bare");
const a = process.argv.indexOf("--out");
assert.ok(a >= 0 && process.argv[a+1]);
const out = path.resolve(process.argv[a+1]);
assert.equal(out,path.resolve("shots"));
const git = (...args) => execFileSync("git",args,{encoding:"utf8",timeout:5000}).trim();
const app = git("rev-parse","HEAD");
assert.ok(Object.hasOwn(PINS,app));
const [phase, leaf] = PINS[app];
const fixed = phase === "candidate";
const helperFile = fileURLToPath(import.meta.url), helperRel = path.relative(process.cwd(),helperFile);
const helper = git("rev-parse", process.env.GITHUB_SHA + "^{commit}");
assert.equal(git("hash-object",helperFile),git("rev-parse",helper+":"+helperRel));
const root = path.resolve("apps/metre-web");
const basePath = "apps/metre-web/src/components/notifications/";
for(const [p,blob] of [[basePath+"metre-notification-center.ts",leaf],[basePath+"notification-store.ts","d433d5cdd60b3ebc7460b2484613a8060a96450f"],["apps/metre-web/vite.config.ts","b52114061121f0e6aafcda67e31d169d106422eb"]]){
  assert.equal(git("rev-parse",app+":"+p),blob); assert.equal(git("hash-object",p),blob);
}
git("diff","--quiet","HEAD","--","apps/metre-web");
await mkdir(out,{recursive:true});
const server=await createServer({root,configFile:path.join(root,"vite.config.ts"),server:{host:"127.0.0.1",port:0,hmr:false}});
let browser;
const denied=[],errors=[],receipts=[],shots={};
try {
  await server.listen();
  const address=server.httpServer?.address();assert.ok(address&&typeof address==="object"&&address.address==="127.0.0.1");
  const origin="http://127.0.0.1:"+address.port, fixture=origin+"/metre/__notification_action_owner.html";
  browser=await chromium.launch();
  for(const width of [390,820]) {
    const ctx=await browser.newContext({viewport:{width,height:720},locale:"zh-CN",serviceWorkers:"block"});
    try{
      await ctx.route("**/*",async route=>{
        const u=new URL(route.request().url());
        if(u.origin!==origin||!["GET","HEAD"].includes(route.request().method())){denied.push("external-or-write");return route.abort();}
        if(u.href===fixture) return route.fulfill({contentType:"text/html; charset=utf-8",body:
          '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=icon href="data:,"><title>Notification focus fixture</title>'+
          '<style>body{font:16px system-ui;margin:14px;background:#f6f5f2;color:#202020}main{max-width:436px;--metre-line:#ddd;--metre-card:#fff;--metre-text:#252525;--metre-muted:#696969;--metre-accent:#355caa;--metre-accent-soft:#f4f6fb}h1{font-size:18px}</style>'+
          '<h1>通知 · 键盘操作</h1><main id=fixture></main>'});
        if(!["/metre/src/","/metre/node_modules/","/metre/@id/","/metre/@fs/","/metre/@vite/"].some(prefix=>u.pathname.startsWith(prefix))){denied.push("unexpected-loopback");return route.abort();}
        return route.continue();
      });
      await ctx.routeWebSocket("**/*",async ws=>{denied.push("websocket");await ws.close();});
      await ctx.addInitScript(()=>{
        window.__forbidden=0;
        const block=()=>{window.__forbidden++;throw new Error("fixture prohibits runtime requests");};
        for(const k of ["fetch","XMLHttpRequest","WebSocket","EventSource"])Object.defineProperty(window,k,{value:block});
        Object.defineProperty(navigator,"sendBeacon",{value:block});
      });
      for(const [mutation,label,type,key] of [
        ["unchanged","清除","notification-clear","Enter"],
        ["prepend","清除","notification-clear","Enter"],
        ["prepend","标为已读","notification-mark-read","Space"],
        ["remove","清除","notification-clear","Enter"],
      ]) {
        const page=await ctx.newPage();
        try{
          page.setDefaultTimeout(6000);
          page.on("pageerror",()=>errors.push("pageerror"));
          await page.goto(fixture);
          await page.evaluate(async initial=>{
            const leaf="/metre/src/components/notifications/metre-notification-center.ts";
            const store="/metre/src/components/notifications/notification-store.ts";
            await import(leaf);
            const {enqueueNotification,clearNotification}=await import(store);
            const make=id=>({id,kind:"task_complete",threadId:"fixture:"+id,title:"通知 "+id,summary:"",createdAt:{A:1,B:2,C:3}[id],read:false,count:1});
            const el=document.createElement("metre-notification-center");
            el.classList.add("notification-dropdown");el.items=(initial==="remove"?["A","B","C"]:["A","B"]).map(make);
            const host=document.querySelector("#fixture");host.append(el);await el.updateComplete;
            // Event sink only. Neither pressing a key nor clicking ever changes a fixture item.
            const events=[],clicks=[],keys=[];
            for(const name of ["notification-mark-read","notification-clear","notification-mark-all-read","notification-clear-all"]){
              host.addEventListener(name,e=>events.push([name,e.detail?.id??null]));
            }
            const root=el.shadowRoot;
            const owner=b=>b?.closest("li")?.getAttribute("aria-label")??null;
            const capture=(e,field)=>{const b=e.composedPath()[0];field.push([e.isTrusted,e.type,e.key??null,owner(b instanceof Element?b:null)]);};
            document.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" ")capture(e,keys);},true);
            host.addEventListener("click",e=>capture(e,clicks),true);
            let original;
            window.__focusAudit={
              snap:()=>({owner:owner(root.activeElement),action:root.activeElement?.getAttribute("aria-label")??null,same:!!original&&root.activeElement===original,
                originalConnected:original?.isConnected??false,items:el.items.map(x=>x.id),unread:el.items.filter(x=>!x.read).length,
                rows:[...root.querySelectorAll("li")].map(x=>x.getAttribute("aria-label")),events:[...events],keys:[...keys],clicks:[...clicks],forbidden:window.__forbidden}),
              latch:()=>{original=root.activeElement;},
              deliver:async which=>{
                if(which==="prepend")el.items=enqueueNotification({items:el.items},make("C")).items;
                if(which==="remove")el.items=clearNotification({items:el.items},"B").items;
                await el.updateComplete;
              },
            };
          },mutation);
          const snap=()=>page.evaluate(()=>window.__focusAudit.snap());
          for(let i=0;i<11;i++){const q=await snap();if(q.owner==="通知 B"&&q.action===label)break;await page.keyboard.press("Tab");}
          await page.evaluate(()=>window.__focusAudit.latch());
          const before=await snap();
          assert.equal(before.owner,"通知 B");assert.equal(before.action,label);assert.equal(before.same,true);
          assert.deepEqual(before.events,[]);assert.deepEqual(before.keys,[]);assert.deepEqual(before.clicks,[]);
          await page.evaluate(which=>window.__focusAudit.deliver(which),mutation);
          const delivered=await snap();
          const want=mutation==="unchanged"?"B":mutation==="prepend"?(fixed?"B":"A"):(fixed?null:"C");
          assert.equal(delivered.owner,want===null?null:"通知 "+want);assert.equal(delivered.action,want===null?null:label);
          assert.equal(delivered.same,want!==null);assert.equal(delivered.originalConnected,want!==null);
          const order=mutation==="unchanged"?["A","B"]:mutation==="prepend"?["C","A","B"]:["A","C"];
          assert.deepEqual(delivered.items,order);assert.deepEqual(delivered.rows,order.map(id=>"通知 "+id));assert.deepEqual(delivered.events,[]);
          const file="notification-action-"+width+"-"+mutation+"-"+(type==="notification-clear"?"clear":"read")+"-"+phase+".png";
          const bytes=await page.screenshot({path:path.join(out,file),animations:"disabled"});
          shots[file]=createHash("sha256").update(bytes).digest("hex");
          await page.keyboard.press(key);
          const after=await snap();assert.deepEqual(after.items,order);assert.equal(after.unread,order.length);
          assert.deepEqual(after.keys,[[true,"keydown",key==="Space"?" ":"Enter",want===null?null:"通知 "+want]]);
          assert.deepEqual(after.events,want===null?[]:[[type,want]]);
          assert.deepEqual(after.clicks,want===null?[]:[[true,"click",null,"通知 "+want]]);
          assert.equal(after.forbidden,0);
          receipts.push({width,mutation,label,beforeOwner:before.owner,afterOwner:delivered.owner,keys:after.keys,events:after.events});
        }finally{await page.close();}
      }
    }finally{await ctx.close();}
  }
  assert.deepEqual(denied,[]);assert.deepEqual(errors,[]);
  const result={app,helper,helperFileSha256:createHash("sha256").update(await readFile(helperFile)).digest("hex"),phase,
    chromium:browser.version(),scope:"Synthetic queue in real isolated Lit component. No native shell, notification service or data mutation.",receipts,shots,denied,errors};
  console.log("NOTIFICATION_ACTION_OWNER="+JSON.stringify(result));
  await writeFile(path.join(out,"notification-action-"+phase+".json"),JSON.stringify(result,null,2));
}finally{try{await browser?.close();}finally{await server.close();}}
