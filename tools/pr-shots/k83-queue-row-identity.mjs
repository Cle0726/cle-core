// Hosted-only: exact built app + Chromium; all HTTP is fulfilled from build assets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "a81f909592058360c3b4f3d653beb1bbfbc950a9";
const candidate = "16b3ab0ae821f1ce0feb3c85e325ea45beda85a5";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/composer/metre-queue-strip.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "f36c9fc56276bcf4adc592f0626e39047b23beff" : "cef28bdca151364f1ad27087734f57d371847926");
assert.equal(git("rev-parse",head+":apps/metre-web/src/components/composer/metre-queue-strip.test.ts"),
  green?"d6f245e7aef3ff96e06e87eb618f195d6045b21c":"4f60ce306543a25dbb2b479ac0ec1b170ccb3be5");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-queue-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://queue-fixture.invalid";
const blocked = [];
const errors = [];
const evidence = [];
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml",
  ".woff2":"font/woff2", ".woff":"font/woff", ".png":"image/png", ".ico":"image/x-icon", ".json":"application/json" };
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: {width: 1440, height: 900},
    reducedMotion: "reduce", colorScheme: "light", serviceWorkers: "block" });
  // Fulfill static reads in-process; not even a localhost server is opened.
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method()==="GET" && url.origin===origin && url.pathname==="/favicon.ico") { await route.fulfill({status:204,body:""}); return; }
    const rel = url.pathname === "/metre/" ? "index.html" : decodeURIComponent(url.pathname.slice(7));
    const asset = path.resolve(dist, rel);
    if (req.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/") &&
        asset.startsWith(dist + path.sep) && statSync(asset, {throwIfNoEntry: false})?.isFile()) {
      await route.fulfill({status: 200, contentType: mime[path.extname(asset)] ?? "application/octet-stream",
        body: readFileSync(asset)});
      return;
    }
    blocked.push([req.method(), url.origin, url.pathname]);
    await route.abort();
  });
  await context.routeWebSocket(/.*/, (route) => {
    blocked.push(["websocket", route.url()]);
    return route.close({code: 1000, reason: "fixture is static"});
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(String(err)));
  await page.goto(origin+"/metre/?scenario=mw-side-by-side&theme=day&viewport=1440x900", {waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
  // Work with the shipped queue strip and only synthetic DTOs. No app or
  // transport remains mounted to consume the strip's events.
  const init = await page.evaluate(async () => {
    const old=document.querySelector("metre-app");
    if (!old?.scenarioSnapshot || !customElements.get("metre-queue-strip")) throw Error("expected offline app and registered product");
    const css = getComputedStyle(old), vars={};
    for(const prop of ["--metre-sans","--metre-text","--metre-line-strong","--metre-surface","--metre-muted",
      "--metre-danger","--metre-line","--metre-sidebar-hover","--metre-accent"])
      vars[prop]=css.getPropertyValue(prop);
    old.remove();
    const area=document.createElement("main"); area.id="queue-fixture";area.style.cssText="position:fixed;left:18%;right:18%;top:22%;";
    for(const [k,v] of Object.entries(vars))if(v)area.style.setProperty(k,v);
    const outside=document.createElement("button"); outside.type="button"; outside.id="outside-control";outside.textContent="队列外的控件";
    area.append(outside);document.body.append(area);
    const events=["reorder","remove","edit","steer","clear","resume"];
    const fixture={area,outside,strip:null,log:null,origin:null};
    window.__q=fixture;
    const action=(el)=>el instanceof HTMLButtonElement ? ((el.closest(".row")?.dataset.id??"bar")+":"+el.className) : null;
    const data=ids=>ids.split("").map(id=>({id,text:"排队消息 "+id.toUpperCase()}));
    fixture.mount=async(ids)=>{
      fixture.strip?.remove();
      const s=document.createElement("metre-queue-strip");s.items=data(ids);fixture.strip=s;fixture.origin=null;
      const log={intents:[],keys:[],clicks:[]};fixture.log=log;
      for(const name of events)s.addEventListener("metre-queue-"+name,e=>{
        e.stopPropagation();
        log.intents.push([name,e.detail?.id??null,e.detail?.direction??null]);
        if(name==="reorder") {
          const from=s.items.findIndex(x=>x.id===e.detail.id),to=from+(e.detail.direction==="up"?-1:1);
          if(from<0 || to<0 || to>=s.items.length)throw Error("impossible fixture reorder");
          const next=s.items.slice();[next[from],next[to]]=[next[to],next[from]];s.items=next;
        }
        // Even the old-head wrong cancellation is only recorded: no cancel is carried out.
      });
      area.prepend(s);await s.updateComplete;
      s.shadowRoot.addEventListener("click",e=>log.clicks.push([action(e.composedPath()[0]?.closest?.("button")),e.detail,e.isTrusted]),true);
    };
    document.addEventListener("keydown", e=>{
      if(!fixture.log)return;
      const node=e.composedPath()[0];
      fixture.log.keys.push([e.key,action(node)??node?.localName??null,e.isTrusted]);
    },true);
    fixture.read=()=>{
      const {strip:s,log}=fixture, r=s.shadowRoot, active=r.activeElement;
      return {
        ids:[...r.querySelectorAll(".row")].map(row=>row.dataset.id).join(""),model:s.items.map(item=>item.id).join(""),
        open:r.querySelector(".toggle")?.getAttribute("aria-expanded")??null,focus:action(active),
        doc:document.activeElement===outside?"outside":document.activeElement===s?"strip":document.activeElement?.localName,
        originConnected:fixture.origin?.isConnected??null,originFocused:fixture.origin===null?null:active===fixture.origin,
        currentId:fixture.origin?.closest(".row")?.dataset.id??null,
        intents:structuredClone(log.intents),clicks:structuredClone(log.clicks),keys:structuredClone(log.keys)
      };
    };
    return {appMounts:document.querySelectorAll("metre-app").length,component:customElements.get("metre-queue-strip")!==undefined};
  });
  assert.deepEqual(init,{appMounts:0,component:true});
  const strip=page.locator("#queue-fixture metre-queue-strip"), outside=page.locator("#outside-control");
  const flush=()=>page.evaluate(async()=>{await window.__q.strip.updateComplete;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  const read=async()=>{await flush();return page.evaluate(()=>window.__q.read());};
  const witness=async(name)=>{
    const s=await read();
    assert.ok(s.keys.every(([, ,trusted])=>trusted));assert.ok(s.clicks.every(([, ,trusted])=>trusted));
    evidence.push({name,...s});await page.screenshot({path:path.join(out,name+".png"),animations:"disabled"});return s;
  };
  const mount=async ids=>{
    await page.evaluate(ids=>window.__q.mount(ids),ids);
    await strip.locator(".toggle").click();
    const s=await read();assert.equal(s.open,"true");assert.equal(s.ids,ids);assert.equal(s.focus,"bar:toggle");
    assert.deepEqual(s.clicks,[["bar:toggle",1,true]]);assert.deepEqual(s.intents,[]);
  };
  const tabTo=async(id,cls)=>{
    const target=id+":"+cls;let n=0;
    while(n++<30 && (await read()).focus!==target) await page.keyboard.press("Tab");
    const s=await read();assert.equal(s.focus,target);assert.ok(s.keys.length>0&&s.keys.every(k=>k[0]==="Tab"&&k[2]));
    await page.evaluate(({id,cls})=>{const s=window.__q.strip;const el=s.shadowRoot.activeElement;
      if(el?.closest(".row")?.dataset.id!==id||!el.classList.contains(cls))throw Error("wrong keyboard target");
      window.__q.origin=el;
    },{id,cls});return target;
  };
  await mount("abc");
  await tabTo("b","remove");await witness("01-drain-before");
  await page.evaluate(()=>{const s=window.__q.strip;s.items=s.items.filter(i=>i.id!=="b");});
  let st=await witness("02-drain-updated");
  assert.equal(st.ids,"ac");assert.equal(st.open,"true");assert.equal(st.focus,green?null:"c:remove");
  assert.equal(st.originConnected,!green);assert.equal(st.originFocused,!green);assert.deepEqual(st.intents,[]);
  const preClicks=st.clicks.length,preKeys=st.keys.length;
  await page.keyboard.press("Enter");st=await witness("03-drain-enter");
  assert.deepEqual(st.intents,green?[]:[["remove","c",null]]);
  assert.equal(st.open,"true");assert.equal(st.model,"ac");assert.equal(st.ids,"ac");
  assert.equal(st.keys.length,preKeys+1);assert.equal(st.keys.at(-1)[0],"Enter");
  assert.equal(st.keys.at(-1)[1],green?"body":"c:remove");
  assert.equal(st.clicks.length,preClicks+(green?0:1));if(!green)assert.deepEqual(st.clicks.at(-1),["c:remove",0,true]);
  for(const [label,id,cls,first,firstStockFocus,final,secondStock] of [
    ["04-up","c","up","acbd","b","cabd","b"],["05-down","b","down","acbd","c","acdb","c"]]) {
    await mount("abcd");await tabTo(id,cls);
    await witness(label+"-tab");
    await page.keyboard.press("Enter");const a=await witness(label+"-first");
    assert.equal(a.model,first);assert.equal(a.ids,first);
    assert.deepEqual(a.intents,[["reorder",id,cls]]);
    assert.equal(a.focus,(green?id:firstStockFocus)+":"+cls);assert.deepEqual(a.clicks.at(-1),[id+":"+cls,0,true]);
    await page.keyboard.press("Enter");const b=await witness(label+"-second");
    assert.deepEqual(b.intents,[["reorder",id,cls],["reorder",green?id:secondStock,cls]]);
    assert.equal(b.keys.at(-1)[1],(green?id:secondStock)+":"+cls);
    assert.equal(b.ids,green?final:"abcd");assert.equal(b.model,b.ids);
    assert.deepEqual(b.clicks.at(-1),[(green?id:secondStock)+":"+cls,0,true]);
  }
  await mount("abc");
  await strip.locator('[data-id="b"] .remove').click();const pointer=await witness("06-pointer-control");
  assert.deepEqual(pointer.intents,[["remove","b",null]]);assert.deepEqual(pointer.clicks.at(-1),["b:remove",1,true]);
  assert.equal(pointer.ids,"abc");assert.equal(pointer.open,"true");
  await outside.click();await page.evaluate(()=>{const s=window.__q.strip;s.items=[s.items[2],s.items[0],s.items[1]];});
  const external=await witness("07-outside-focus");assert.equal(external.doc,"outside");
  assert.equal(external.focus,null);assert.equal(external.ids,"cab");assert.deepEqual(external.intents,pointer.intents);
  await mount("abc");await tabTo("b","remove");
  await page.evaluate(()=>{window.__q.strip.sessionRevision++;});
  const session=await witness("08-session-control");assert.equal(session.open,"false");
  assert.equal(session.focus,"bar:toggle");assert.equal(session.ids,"");assert.equal(session.model,"abc");
  assert.deepEqual(session.intents,[]);
  await page.evaluate(()=>{window.__q.strip.items=[];});
  const empty=await read();assert.equal(empty.ids,"");assert.equal(empty.open,null);assert.deepEqual(empty.intents,[]);
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  console.log(JSON.stringify({head,browser:browser.version(),scope:"Real shipped Lit queue strip in hosted Chromium; only synthetic items, local presentation intents; no real queue/controller/provider.",blocked,errors,evidence,empty}));
  await context.close();
} finally {await browser.close();}
