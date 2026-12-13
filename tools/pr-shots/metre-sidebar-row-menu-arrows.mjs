#!/usr/bin/env node
// Hosted A/B: arrow navigation in actual sidebar row action menus; never activate an action.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-sidebar-row-menu-arrows.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "51b30e84417e00864838655d7ff15674ab4e65b7";
const candidate = "45485888d4b95143ba0a05dab83e3d101c2b4b26";
const product = {
  "apps/metre-web/src/components/sidebar/metre-sidebar-panel.test.ts": "1b5605ec3724bbafdcf9d09366f8fcf7222a2e03",
  "apps/metre-web/src/components/sidebar/metre-sidebar-panel.ts": "c8ede8aff1603ca9faf94560ff93f8e11267af8d",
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
const origin = "http://127.0.0.1:48259";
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
    const page=await ctx.newPage(); page.on("pageerror",()=>{++faults;});
    page.on("console",msg=>{if(msg.type()==="error")++faults;});
    await page.goto(origin+"/metre/?scenario=mw-split-board&theme=day");
    await page.waitForFunction(()=>window.Pinkie?.metreWeb?.ready===true);
    await page.bringToFront();
    await page.evaluate(async()=>{
      const old=document.querySelector("metre-app");
      if(!old?.scenarioSnapshot) throw Error("stock offline bootstrap missing");
      old.remove(); history.replaceState(null,"","/metre/");
      const host=document.createElement("metre-app"), active="agent:sample:active", archived="agent:sample:archived";
      const w=window.__menuProof={host,active,archived,blockedIntents:[],blockedActionClicks:0,blockedPorts:0,
        openerClicks:[],keys:[],outerArrows:0};
      const deny=()=>{++w.blockedPorts;throw Error("fixture action port is forbidden");};
      host.model=Object.freeze({sessions:[{key:active,label:"合成进行中",updatedAt:200},
        {key:archived,label:"合成已归档",updatedAt:100}],selectedKey:active,connection:"disconnected",
        sidebarActions:{filter:"all",metaByKey:new Map([[archived,{archived:true}]]),
          pendingKeys:new Set(),lastErrorByKey:new Map(),setFilter:deny,togglePin:deny,toggleArchive:deny,
          renameSession:deny,deleteSession:deny}});
      for(const name of ["metre-sidebar-select","metre-sidebar-new","metre-sidebar-toggle-pin","metre-sidebar-toggle-archive",
        "metre-sidebar-rename","metre-sidebar-delete","metre-composer-submit","metre-composer-abort"]){
        host.addEventListener(name,e=>{w.blockedIntents.push(name);e.preventDefault();e.stopImmediatePropagation();},true);
      }
      document.body.append(host);await host.updateComplete;
      const panel=host.shadowRoot.querySelector("metre-sidebar-panel");await panel.updateComplete;
      if(!host.shadowRoot.querySelector(".live-shell") || host.model.rpc!=null || host.scenarioSnapshot!=null)
        throw Error("normal disconnected shell required");
      const root=panel.shadowRoot;
      // Guard the actual button, not a retargeted host. Even accidental activation cannot reach a menu action.
      root.addEventListener("click",e=>{
        const target=e.composedPath()[0];
        if(target?.closest?.('[role="menuitem"]')){
          ++w.blockedActionClicks;e.preventDefault();e.stopImmediatePropagation();return;
        }
        const opener=target?.closest?.(".more-btn");
        if(opener)w.openerClicks.push({key:opener.dataset.key,trusted:e.isTrusted,detail:e.detail});
      },true);
      root.addEventListener("keydown",e=>{
        const item=e.target.closest?.('[role="menuitem"]');
        if(!item)return;
        w.keys.push({event:e,key:e.key,shift:e.shiftKey,trusted:e.isTrusted,at:item.textContent.trim()});
      },true);
      panel.addEventListener("keydown",e=>{
        if((e.key==="ArrowDown"||e.key==="ArrowUp") && e.composedPath()[0]?.matches?.('[role="menuitem"]'))++w.outerArrows;
      });
    });
    const panel=page.locator("metre-app metre-sidebar-panel");
    const labels={active:["置顶","归档","重命名"],archived:["置顶","取消归档","重命名","删除"]};
    async function tabToOpener(which){
      if(which==="archived"){
        const group=panel.getByRole("button",{name:/已归档/});
        if(await group.getAttribute("aria-expanded")!=="true")await group.click(); // only expands a fixture group
      }
      const key="agent:sample:"+which;
      const opener=panel.locator('.more-btn[data-key="'+key+'"]');
      const row=panel.locator('.row-main[data-key="'+key+'"]');
      await row.hover({position:{x:12,y:6}});
      // No programmatic focus. Only the tab sequence and row hover may expose/enter the opener.
      let tabs=0;
      while(tabs<90 && !await opener.evaluate(x=>x.getRootNode().activeElement===x)){
        await page.keyboard.press("Tab");++tabs;
      }
      assert.equal(await opener.evaluate(x=>document.hasFocus() && x.getRootNode().activeElement===x),true,which+" native Tab to opener");
      await page.keyboard.press("Enter");
      await panel.getByRole("menu",{name:"会话操作菜单"}).waitFor({state:"visible"});
      return key;
    }
    async function snap(stage,which,idx,expectedCount,withImage=true){
      const result=await panel.evaluate(async(el,which)=>{
        await el.updateComplete; await new Promise(r=>requestAnimationFrame(r));
        const root=el.shadowRoot,menu=root.querySelector('.context-menu'), w=window.__menuProof;
        const buttons=[...menu.querySelectorAll('button[role="menuitem"]')],now=root.activeElement;
        const key="agent:sample:"+which,opener=root.querySelector('.more-btn[data-key="'+key+'"]');
        const fg=document.hasFocus() && document.activeElement===w.host && w.host.shadowRoot.activeElement===el;
        const box=menu.getBoundingClientRect();const hit=buttons.map(button=>{
          const b=button.getBoundingClientRect();const target=root.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
          return !!target && (target===button || button.contains(target));
        });
        return {labels:buttons.map(b=>b.textContent.trim()),index:buttons.indexOf(now),openerFocus:opener===now,
          expanded:opener.getAttribute("aria-expanded"),fg,enabled:buttons.filter(b=>!b.disabled).length,
          fits:box.left>=0&&box.top>=0&&box.right<=innerWidth&&box.bottom<=innerHeight,hit,
          armed:!!root.querySelector(".context-menu-item.armed"),editing:!!root.querySelector(".rename-input"),
          actions:[w.blockedIntents.length,w.blockedActionClicks,w.blockedPorts],
          keys:w.keys.map(({event,...rest})=>({...rest,prevented:event.defaultPrevented})),outerArrows:w.outerArrows,
          openerClicks:[...w.openerClicks],noRpc:w.host.model.rpc==null&&w.host.model.connection==="disconnected"};
      },which);
      const rec={stage,which,...result};
      if(withImage){
        const name=which+"-"+stage+".png";
        const bytes=await page.screenshot({path:path.join(out,name),animations:"disabled"});
        Object.assign(rec,{name,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")});
      }
      console.log(JSON.stringify({app:appPin,helper,helperBlob,phase,checkpoint:rec}));marks.push(rec);
      assert.deepEqual(rec.labels,labels[which]);assert.equal(rec.index,idx);assert.equal(rec.enabled,expectedCount);
      assert.equal(rec.expanded,"true");assert.ok(rec.fg&&rec.fits&&rec.noRpc);
      if(expectedCount>0)assert.ok(rec.hit.every(Boolean));
      assert.deepEqual([rec.armed,rec.editing,...rec.actions],[false,false,0,0,0]);return rec;
    }
    for(const which of ["active","archived"]){
      const key=await tabToOpener(which), count=labels[which].length;
      const start=await snap("open",which,0,count);
      assert.deepEqual(start.openerClicks.at(-1),{key,trusted:true,detail:0});
      for(const [stage,nav,expectIdx,pic] of [["down","ArrowDown",1,true],["up","ArrowUp",0,false],
          ["wrap-last","ArrowUp",count-1,true],["wrap-first","ArrowDown",0,false]]){
        await page.keyboard.press(nav);
        const r=await snap(stage,which,fixed?expectIdx:0,count,pic);
        const last=r.keys.at(-1);
        assert.ok(last.trusted && last.key===nav && last.prevented===fixed);
      }
      const wrap=marks.at(-1);
      assert.equal(wrap.outerArrows-start.outerArrows,fixed?0:4);
      await page.keyboard.press("Tab");
      const tab=await snap("native-tab",which,1,count);
      assert.deepEqual(tab.keys.at(-1),{key:"Tab",shift:false,trusted:true,at:labels[which][0],prevented:false});
      await page.keyboard.press("Shift+Tab");
      const back=await snap("native-backtab",which,0,count,false);
      assert.deepEqual(back.keys.at(-1),{key:"Tab",shift:true,trusted:true,at:labels[which][1],prevented:false});
      await page.keyboard.press("Escape");await panel.getByRole("menu").waitFor({state:"detached"});
      await page.waitForFunction(key=>{
        const el=window.__menuProof.host.shadowRoot.querySelector("metre-sidebar-panel");
        return document.hasFocus() && el.shadowRoot.activeElement?.matches?.('.more-btn[data-key="'+key+'"]');
      },key);
    }
    // All-pending is a genuine UI input: menu still opens, but not a single item is enabled.
    await page.evaluate(async()=>{
      const w=window.__menuProof,h=w.host,s=h.model.sidebarActions;
      h.model=Object.freeze({...h.model,sidebarActions:{...s,pendingKeys:new Set([w.active])}});
      await h.updateComplete;
    });
    await tabToOpener("active");
    const pending=await snap("pending-open","active",-1,0);
    assert.equal(pending.openerFocus,true);
    await page.keyboard.press("ArrowDown");
    const after=await snap("pending-arrow","active",-1,0,false);
    assert.ok(after.openerFocus && after.keys.length===pending.keys.length);
    await page.keyboard.press("Escape");await panel.getByRole("menu").waitFor({state:"detached"});
    assert.deepEqual([blocked,sockets,faults],[0,0,0]);
    console.log(JSON.stringify({app:appPin,helper,helperBlob,phase,chromium:browser.version(),marks,blocked,sockets,faults,
      scope:"Desktop sidebar on a disconnected production shell; trusted keyboard input, read-only synthetic rows, guarded action controls. No actual tool, session or model."}));
  } finally {await ctx.close();}
} finally {await browser.close();}
