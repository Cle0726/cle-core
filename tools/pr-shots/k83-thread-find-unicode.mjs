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
const stock = "1c887f18982f0bf658e6d05a6d9c40ea87a8ec88";
const candidate = "04c542c7ef81a31294f3b73f94144a43e7f495c9";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/search/thread-find-engine.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "7445898670e5a3870ab0e1461146964bed578f2d" : "c27e94449020518d8e94659c7561ab655bc928d2");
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
  const mixed = "\u0130\u{1F680} MATCH next Match";
  const plain = "ASCII Needle";
  const registration = await page.evaluate(async ({mixed,plain}) => {
    if (!window.CSS?.highlights || !window.Highlight) throw Error("native Custom Highlight API required");
    const old = document.querySelector("metre-app");
    if (!old?.scenarioSnapshot) throw Error("expected offline scenario bootstrap");
    old.remove();
    history.replaceState(null,"","/metre/");
    const thread="agent:metre:unicode-find-witness";
    const app=document.createElement("metre-app");
    const log={reads:[],denied:[],input:[],keys:[]};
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
  await input.evaluate((el)=>{
    const w=window.__findWitness;
    w.input=el;
    el.addEventListener("input",e=>w.log.input.push([el.value,e.isTrusted]));
    el.addEventListener("keydown",e=>w.log.keys.push([e.key,e.isTrusted]));
  });
  const take=async(stage,term,expected,currentIndex)=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const receipt=await bar.evaluate(async(el, {mixed,plain})=>{
      await el.updateComplete;
      const w=window.__findWitness;
      const timeline=w.app.shadowRoot.querySelector("metre-timeline");
      const turnItems=[...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
      const originals=[mixed,plain].map(value=>{
        const all=[];
        for(const row of turnItems){
          const walker=document.createTreeWalker(row.shadowRoot,NodeFilter.SHOW_TEXT);
          while(walker.nextNode()) if(walker.currentNode.textContent===value) all.push(walker.currentNode);
        }
        if(all.length!==1)throw Error("original fixture text node missing or duplicated");
        return all[0];
      });
      if(w.nodes && !originals.every((n,i)=>w.nodes[i]===n))throw Error("source nodes changed");
      w.nodes=originals;
      const unpack=(name)=>[...(CSS.highlights.get(name)??[])].map(range=>{
        const i=originals.indexOf(range.startContainer);
        if(i===-1||range.endContainer!==originals[i]) throw Error("paint not owned by original fixture node");
        const root=range.startContainer.getRootNode();
        const painted=root.adoptedStyleSheets.some(sheet=>[...sheet.cssRules].some(rule=>
          rule.selectorText?.includes("::highlight("+name+")")));
        const rect=range.getBoundingClientRect();
        if(!painted||!(rect.width>0&&rect.height>0))throw Error("unpaintable highlight");
        return {hit:[i,range.startOffset,range.endOffset,range.toString()],
          rect:[rect.x,rect.y,rect.width,rect.height], viewport:[innerWidth,innerHeight]};
      });
      const active=unpack("metre-find-current"), rest=unpack("metre-find");
      return {active,rest,values:originals.map(n=>n.data),label:el.shadowRoot.querySelector(".find-count").textContent,
        focused:el.shadowRoot.activeElement===w.input,query:w.input.value,state:el.getState(),
        nextDisabled:el.shadowRoot.querySelector('[data-find="next"]').disabled};
    },{mixed,plain});
    assert.equal(receipt.focused,true);
    assert.equal(receipt.query,term);
    assert.deepEqual(receipt.values,[mixed,plain]);
    const sorted=[...receipt.active,...receipt.rest].map(r=>r.hit).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    assert.deepEqual(sorted,expected,stage+" exact original DOM ranges");
    const label=expected.length ? (currentIndex+1)+"/"+expected.length : "无匹配";
    assert.equal(receipt.label,label); assert.equal(receipt.state.label,label);
    assert.equal(receipt.nextDisabled,!expected.length);
    assert.deepEqual(receipt.active.map(r=>r.hit),expected.length?[expected[currentIndex]]:[]);
    if(receipt.active.length){
      const {rect:[x,y,w,h],viewport:[vw,vh]}=receipt.active[0];
      assert.ok(x>=0 && y>=0 && x+w<=vw+1 && y+h<=vh+1,"active range not visible");
    }
    evidence.push({stage,...receipt});
    await page.screenshot({path:path.join(out,stage+".png"),animations:"disabled"});
  };
  const matches=[[0,4,9,"MATCH"],[0,15,20,"Match"]];
  await input.fill("match");
  await take("01-mixed-first","match",green?matches:[],green?0:-1);
  await input.press("Enter");
  await take("02-mixed-next","match",green?matches:[],green?1:-1);
  await input.press("Shift+Enter");
  await take("03-mixed-previous","match",green?matches:[],green?0:-1);
  await input.fill("needle");
  await take("04-ascii-control","needle",[[1,6,12,"Needle"]],0);
  await input.fill("\u{1F680}");
  await take("05-emoji-control","\u{1F680}",[[0,1,3,"\u{1F680}"]],0);
  await input.fill("next");
  await take("06-neighbor-control","next",[[0,10,14,"next"]],0);
  await input.press("Escape");
  await bar.waitFor({state:"detached"});
  const log=await page.evaluate(()=>{
    if(CSS.highlights.has("metre-find-current")||CSS.highlights.has("metre-find"))throw Error("stale highlights");
    return window.__findWitness.log;
  });
  assert.deepEqual(log.denied,[]);
  assert.ok(log.reads.includes("thread.events.replay"));
  assert.deepEqual(log.input,[["match",true],["needle",true],["\u{1F680}",true],["next",true]]);
  assert.ok(log.keys.filter(([key,trusted])=>key==="Enter"&&trusted).length===2);
  assert.deepEqual(blocked,[]); assert.deepEqual(errors,[]);
  console.log(JSON.stringify({head,scope:"Hosted Chromium, normal mounted app with fixture-only reads; real find bar and CSS Highlights",
    browser:browser.version(),blocked,errors,log,evidence}));
  await context.close();
} finally {
  await browser.close();
}
