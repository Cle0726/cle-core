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
const stock = "8ad0b8b0dae0b1420a2d8b93caa84285ba6c9b38";
const candidate = "40905eabafaf285e126e133ed7e8157d280189c7";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/search/metre-find-bar.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "c4b55f8810f77d160ecc51ac54924e63b579ba3c" : "97536f23761b9aba1f6e7d6f335507cbce19116a");
assert.equal(git("rev-parse",head+":apps/metre-web/src/components/search/metre-find-bar.test.ts"),
  green?"59937880d158310d6dbb0ba2a490b9ed3d42bc55":"28ab066f0db05bc8678dd0b634054886e5bf7182");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-find-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://find-fixture.invalid";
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
  // Booted stock static assets without contacting a gateway. Mount the normal app
  // with its documented in-memory read port, not a replacement search engine.
  const mixed = "tap alpha tap beta tap";
  const plain = "Unmatched fixture row.";

  const registration = await page.evaluate(async ({mixed,plain}) => {
    if (!window.CSS?.highlights || !window.Highlight) throw Error("native Custom Highlight API required");
    const old = document.querySelector("metre-app");
    if (!old?.scenarioSnapshot) throw Error("expected offline scenario bootstrap");
    old.remove();
    history.replaceState(null,"","/metre/");
    const thread="agent:metre:find-toolbar-witness";
    const app=document.createElement("metre-app");
    const log={reads:[],denied:[],input:[],keys:[],clicks:[]};
    window.__findWitness={app,log};
    const messages=[mixed,plain];
    app.model={connection:"connected", selectedKey:thread, sessions:[{key:thread,label:"Find fixture"}], rpc:{
      async request(method, params) {
        if (method==="chat.history" && params.sessionKey===thread) {
          log.reads.push(method); return {sessionKey:thread,messages:[]};
        }
        if (method==="thread.events.replay" && params.threadId===thread) {
          log.reads.push(method);
          const after=params.afterSequence??0;
          if(!Number.isSafeInteger(after)||after<0||after>2) throw Error("bad cursor");
          return {threadId:thread,mode:after===0?"snapshot":"delta",lastSequence:2,synchronized:true,
            events:messages.map((text,i)=>({sequence:i+1,threadId:thread,kind:"assistant_message",
              at:(i+1)*1000,payload:{role:"assistant",text}})).slice(after)};
        }
        if(method==="sessions.usage") {
          log.reads.push(method); return {sessions:[], totals:{input:0,output:0}};
        }
        log.denied.push(method);
        throw Error("unexpected fixture operation: "+method);
      },
    }};
    document.body.append(app); await app.updateComplete;
    return app.localName;
  },{mixed,plain});
  assert.equal(registration,"metre-app");
  const timeline=page.locator("metre-app metre-timeline");
  await timeline.getByText(mixed,{exact:true}).waitFor({state:"visible"});
  await timeline.getByText(plain,{exact:true}).waitFor({state:"visible"});
  await timeline.getByText(mixed,{exact:true}).scrollIntoViewIfNeeded();
  await page.keyboard.press("Control+f");
  const bar=page.locator("metre-find-bar");
  const input=bar.getByRole("textbox",{name:"在会话中查找"});
  await input.waitFor({state:"visible"});

  await bar.evaluate(el=>{
    const root=el.shadowRoot, log=window.__findWitness.log;
    window.__findWitness.bar=el;
    const identify = node=>node?.matches(".find-input")?"input":node?.dataset?.find??null;
    root.addEventListener("input",e=>log.input.push({value:e.target.value,trusted:e.isTrusted}),true);
    root.addEventListener("keydown",e=>log.keys.push({key:e.key,target:identify(e.target),trusted:e.isTrusted}),true);
    root.addEventListener("click",e=>{
      const node=e.composedPath().find(n=>n instanceof HTMLButtonElement || n instanceof HTMLInputElement);
      log.clicks.push({detail:e.detail,target:identify(node),trusted:e.isTrusted});
    },true);
  });
  const prev=bar.getByRole("button",{name:"上一条（Shift+Enter）",exact:true});
  const next=bar.getByRole("button",{name:"下一条（Enter）",exact:true});
  assert.equal(await prev.count(),1);assert.equal(await next.count(),1);
  const observe=async(stage,active,index,caret)=>{
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const s=await bar.evaluate(async el=>{
      const w=window.__findWitness;
      if(el!==w.bar)throw Error("search surface replaced");
      await el.updateComplete;
      const root=el.shadowRoot, input=root.querySelector("input.find-input"), focused=root.activeElement;
      const current=[...(CSS.highlights.get("metre-find-current")??[])];
      const match=current.map(range=>[range.startContainer.textContent,range.startOffset,range.endOffset,range.toString()]);
      return {focus:focused===input?"input":focused?.dataset.find??null,
        query:input.value,caret:[input.selectionStart,input.selectionEnd],state:el.getState(),match,
        label:root.querySelector(".find-count").textContent,keys:[...w.log.keys],clicks:[...w.log.clicks]};
    });
    assert.equal(s.focus,active,stage+" focus");
    if(index===null) {
      assert.equal(s.query,"tXap"); assert.equal(s.label,"无匹配"); assert.deepEqual(s.match,[]);
    } else {
      assert.equal(s.query,"tap");const off=[0,10,19][index];
      assert.deepEqual(s.match,[[mixed,off,off+3,"tap"]],stage+" current range");
      assert.equal(s.label,(index+1)+"/3");assert.equal(s.state.current,index);
    }
    if(caret!==null)assert.deepEqual(s.caret,caret,stage+" selection");
    assert.ok(s.keys.every(k=>k.trusted));assert.ok(s.clicks.every(c=>c.trusted));
    evidence.push({stage,...s});
    await page.screenshot({path:path.join(out,stage+".png"),animations:"disabled"});
    return s;
  };
  const reset=async()=>{await input.click(); await input.fill("");await input.fill("tap");};
  const checkActivation=async(label,target)=>{
    await reset();let last=await observe(label+"-start","input",0,null);
    await page.keyboard.press("Tab");
    if(target==="next")await page.keyboard.press("Tab");
    const entry=await observe(label+"-tab",target,0,null);
    assert.deepEqual(entry.keys.at(-1),{key:"Tab",target:target==="prev"?"input":"prev",trusted:true});
    const first=target==="prev"?2:1;
    await page.keyboard.press("Enter");last=await observe(label+"-first",green?target:"input",first,null);
    assert.deepEqual(last.keys.at(-1),{key:"Enter",target,trusted:true});
    assert.deepEqual(last.clicks.at(-1),{detail:0,target,trusted:true});
    assert.equal(last.clicks.length,entry.clicks.length+1);
    await page.keyboard.press("Enter");
    const second=target==="prev"?(green?1:0):2;
    const repeat=await observe(label+"-second",green?target:"input",second,null);
    assert.deepEqual(repeat.keys.at(-1),{key:"Enter",target:green?target:"input",trusted:true});
    assert.equal(repeat.clicks.length,last.clicks.length+(green?1:0));
    if(green)assert.deepEqual(repeat.clicks.at(-1),{detail:0,target,trusted:true});
  };
  await checkActivation("01-previous","prev");
  await checkActivation("02-next","next");
  await reset();
  await page.keyboard.press("Home"); await page.keyboard.press("ArrowRight");
  let last=await observe("03-pointer-start","input",0,[1,1]);
  for(const [n,idx] of [["first",2],["second",1]]) {
    await prev.click();
    const state=await observe("03-pointer-"+n,"input",idx,[1,1]);
    assert.equal(state.clicks.length,last.clicks.length+1);
    assert.deepEqual(state.clicks.at(-1),{detail:1,target:"prev",trusted:true});last=state;
  }
  await page.keyboard.insertText("X");
  await observe("04-caret-edit","input",null,[2,2]);
  await page.keyboard.press("Escape");await bar.waitFor({state:"detached"});
  const log=await page.evaluate(()=>window.__findWitness.log);
  assert.deepEqual(log.denied,[]);assert.ok(log.reads.includes("thread.events.replay"));
  assert.ok(log.input.every(e=>e.trusted));assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({head,scope:"Real hosted Chromium focus, Enter activation, pointer and caret. Synthetic read-only app port; no OS/AT claim.",
    browser:browser.version(),blocked,errors,log,evidence}));
  await context.close();
} finally {await browser.close();}
