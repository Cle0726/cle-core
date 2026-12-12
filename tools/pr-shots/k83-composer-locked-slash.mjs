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
const stock = "08e074e27b086d7a2ad83d1b62c50f5565aff1b3";
const candidate = "9c91b1d44bfe0bc4868031a6ed2be688735389da";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/composer/metre-composer-bar.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "136d8e512cf8582977ba7bf4f20e079b88d4215f" : "b2caee2769d88dab6cb508bd96209e860b65b212");
assert.equal(git("rev-parse",head+":apps/metre-web/src/components/composer/metre-composer-bar.test.ts"),
  green?"c363223809276a34a30e81ece7273157d8837ba5":"4c8cc1d86c6db7a8a25300b1cfe5437f4180743a");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-slash-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://slash-fixture.invalid";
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
  // Prototype is the actual shipped composer and slash list, registered by
  // the built offline Metre entry. No app controller/transport consumes intents.
  const before=page.locator("#slash-start"),bar=page.locator("#slash-fixture metre-composer-bar");
  const input=bar.getByRole("textbox",{name:"消息输入框",exact:true});
  const option=bar.getByRole("option",{name:"Alpine 示例",exact:true});
  await page.evaluate(()=>{
    const old=document.querySelector("metre-app");
    if(!old?.scenarioSnapshot || !customElements.get("metre-composer-bar") || !customElements.get("metre-slash-menu-view"))
      throw Error("expected offline static app and registered production elements");
    old.remove();
    const area=document.createElement("main");area.id="slash-fixture";
    area.style.cssText="position:fixed;left:16%;right:16%;top:9%";
    const before=document.createElement("button");before.id="slash-start";before.type="button";before.textContent="输入区前一个控件";
    area.append(before);document.body.append(area);
    const w={area,bar:null,log:null,arm:false};
    window.__slashProof=w;
    w.mount=async streaming=>{
      w.bar?.remove();w.arm=false;
      const c=document.createElement("metre-composer-bar");w.bar=c;c.streaming=streaming;
      c.slashCommands=[{id:"alpha",label:"Alpha 示例"},{id:"alpine",label:"Alpine 示例"}];
      const log={draft:[],forbidden:[],keys:[],pointer:[],select:[],stale:[]};w.log=log;
      c.addEventListener("metre-composer-input",e=>{log.draft.push(e.detail.value);e.stopPropagation();});
      for(const n of ["metre-composer-submit","metre-composer-abort","metre-composer-attach","metre-queue-steer","metre-queue-remove","metre-queue-reorder","metre-queue-edit","metre-queue-clear","metre-queue-resume"])
        c.addEventListener(n,e=>{log.forbidden.push(n);e.stopPropagation();});
      c.addEventListener("click",e=>{
        const row=e.composedPath().find(x=>x instanceof Element && x.matches('[role="option"]'));
        if(row)log.pointer.push({target:row.querySelector(".label").textContent,detail:e.detail,trusted:e.isTrusted});
      },true);
      // The actual option's trusted click dispatches the product's composed
      // slash-select. Change only the public lock property during capture,
      // before the existing host-level target listener processes this same event.
      c.addEventListener("slash-select",e=>{
        log.select.push(e.detail.command.id);
        if(!w.arm)return;
        w.arm=false;
        const view=c.shadowRoot.querySelector("metre-slash-menu-view");
        const row=view?.shadowRoot.querySelector('[role="option"][aria-selected="true"]');
        c.disabled=true;
        log.stale.push({lastPointer:log.pointer.at(-1),locked:c.disabled,prePaintTextareaDisabled:c.shadowRoot.querySelector("textarea").disabled,
          originalMounted:Boolean(view?.isConnected&&row?.isConnected),selection:row?.querySelector(".label")?.textContent});
      },true);
      c.addEventListener("keydown",e=>{const first=e.composedPath()[0];log.keys.push({key:e.key,target:first?.localName,trusted:e.isTrusted});},true);
      area.append(c);await c.updateComplete;
    };
    w.read=()=>{
      const c=w.bar,r=c.shadowRoot,ta=r.querySelector("textarea"),view=r.querySelector("metre-slash-menu-view");
      return {value:c.value,text:ta.value,disabled:c.disabled,nativeDisabled:ta.disabled,streaming:c.streaming,
        focus:r.activeElement?.localName??null,labels:[...(view?.shadowRoot?.querySelectorAll('[role="option"] .label')??[])].map(n=>n.textContent),
        selected:view?.shadowRoot?.querySelector('[role="option"][aria-selected="true"] .label')?.textContent??null,
        submitDisabled:r.querySelector(".submit").disabled,sendButton:r.querySelector(".submit").getAttribute("aria-label"),
        noApp:document.querySelectorAll("metre-app").length===0,log:structuredClone(w.log)};
    };
  });
  const read=async()=>{await page.evaluate(async()=>{const w=window.__slashProof;await w.bar.updateComplete;
    await w.bar.shadowRoot.querySelector("metre-slash-menu-view")?.updateComplete;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    return page.evaluate(()=>window.__slashProof.read());};
  const shot=async name=>{const s=await read();assert.ok(s.noApp);assert.equal(s.value,s.text);
    assert.deepEqual(s.log.forbidden,[]);assert.ok(s.log.keys.every(e=>e.trusted));assert.ok(s.log.pointer.every(e=>e.trusted));
    evidence.push({name,...s});await page.screenshot({path:path.join(out,name+".png"),animations:"disabled"});return s;};
  const setLock=async flag=>{await bar.evaluate((c,value)=>{c.disabled=value;},flag);};
  const opened=async (streaming=false)=>{
    await page.evaluate(v=>window.__slashProof.mount(v),streaming);
    await before.click();await page.keyboard.press("Tab");
    assert.equal(await bar.evaluate(c=>c.shadowRoot.activeElement?.className),"attach");
    await page.keyboard.press("Tab");assert.equal((await read()).focus,"textarea");
    await page.keyboard.type("/");await option.waitFor({state:"visible"});
    let s=await read();assert.deepEqual(s.labels,["Alpha 示例","Alpine 示例"]);assert.equal(s.selected,"Alpha 示例");
    await page.keyboard.press("ArrowDown");s=await read();assert.equal(s.focus,"textarea");assert.equal(s.selected,"Alpine 示例");
    assert.deepEqual(s.log.keys.at(-1),{key:"ArrowDown",target:"textarea",trusted:true});
    assert.deepEqual(s.log.draft,["/"]);assert.deepEqual(s.log.select,[]);assert.deepEqual(s.log.pointer,[]);
  };
  const alpineClick={target:"Alpine 示例",detail:1,trusted:true};
  await opened();await shot("01-before-lock");
  await setLock(true);
  let s=await shot("02-disabled-render");assert.ok(s.disabled&&s.nativeDisabled&&s.submitDisabled);
  assert.equal(s.value,"/");assert.deepEqual(s.log.draft,["/"]);assert.equal(s.selected,green?null:"Alpine 示例");
  assert.equal(await option.count(),green?0:1);
  if(!green) {await option.click();} // Candidate has no click target; do not click through the absent control.
  s=await shot("03-disabled-result");assert.equal(s.value,green?"/":"/alpine ");
  assert.deepEqual(s.log.draft,green?["/"]:["/","/alpine "]);assert.deepEqual(s.log.pointer,green?[]:[alpineClick]);
  assert.deepEqual(s.log.select,green?[]:["alpine"]);
  await opened();await setLock(true);s=await read();assert.equal(s.selected,green?null:"Alpine 示例");
  await setLock(false);s=await shot("04-restored");assert.equal(s.selected,"Alpine 示例");assert.equal(s.nativeDisabled,false);
  await option.click();s=await shot("05-restored-pointer");assert.equal(s.value,"/alpine ");assert.deepEqual(s.log.select,["alpine"]);
  assert.deepEqual(s.log.pointer,[alpineClick]);assert.deepEqual(s.log.draft,["/","/alpine "]);
  await opened();await page.evaluate(()=>{window.__slashProof.arm=true;});await option.click();
  s=await shot("06-stale-pointer");assert.deepEqual(s.log.pointer,[alpineClick]);assert.deepEqual(s.log.select,["alpine"]);
  assert.deepEqual(s.log.stale,[{lastPointer:alpineClick,locked:true,prePaintTextareaDisabled:false,originalMounted:true,selection:"Alpine 示例"}]);
  assert.ok(s.disabled&&s.nativeDisabled);assert.equal(s.value,green?"/":"/alpine ");assert.deepEqual(s.log.draft,green?["/"]:["/","/alpine "]);
  await opened(true);s=await shot("07-editable-during-stream");assert.ok(s.streaming&&!s.disabled&&!s.nativeDisabled);
  assert.equal(s.sendButton,"停止");await option.click();s=await shot("08-stream-pointer");
  assert.equal(s.value,"/alpine ");assert.deepEqual(s.log.pointer,[alpineClick]);assert.deepEqual(s.log.draft,["/","/alpine "]);
  await opened();await page.keyboard.press("Enter");s=await shot("09-keyboard-control");
  assert.equal(s.value,"/alpine ");assert.deepEqual(s.log.keys.at(-1),{key:"Enter",target:"textarea",trusted:true});
  assert.deepEqual(s.log.pointer,[]);assert.deepEqual(s.log.draft,["/","/alpine "]);assert.equal(s.focus,"textarea");
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  console.log(JSON.stringify({head,browser:browser.version(),scope:"Real hosted Chromium and standalone production composer. Synthetic draft inputs and trusted option clicks; controlled pre-render lock during propagation. No execution, provider, model, queue or send.",evidence,errors,blocked}));
  await context.close();
} finally {await browser.close();}
