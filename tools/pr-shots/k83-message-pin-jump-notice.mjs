/* Hosted proof only. No gateway, repository diff, live sockets or local HTTP server. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "6b8b5767449e1796cd762cb459e7edeb38dac9a1";
const candidate = "7a5b4bb5f0a25dfcbec2d97fd0036409e2be1c7a";
const leaf = "apps/metre-web/src/components/pin-bar/metre-message-pins.ts";
const helper = "tools/pr-shots/k83-message-pin-jump-notice.mjs";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok([stock, candidate].includes(head), "wrong product head");
const green = head === candidate;
if (green) assert.equal(git("rev-parse", head + "^{tree}"), "fbd05027965f647e736ad91c360d9ecd0bd491bd");
assert.equal(git("rev-parse", head + ":" + leaf), green
  ? "3ab067846cfd6ee2686bcd8749ff03650851b574" : "5704fe251db8f79c4176e44afb59706318c4a389");
for (const [file, blob] of [
  ["apps/metre-web/src/components/metre-app.ts", "d2bd1cd9cbe1efa9d7544342e56999293881a29d"],
  ["apps/metre-web/src/components/thread/metre-timeline.ts", green
    ? "a468655116dd4bb5f381db5c82d7df8d642a70ea" : "12d5b6856973b2c4c73e0f2e312697706a25a674"],
  ["apps/metre-web/src/components/pin-bar/metre-message-pins.test.ts", green
    ? "457dd42204fbd19edb184a1024f7f1155b4d8288" : "21134b592ce0d635f08b43778fca78a807ec3742"],
  ["apps/metre-web/src/main.ts", "107d5ba58a2be6ad4bced3442a50e505a38bafae"],
]) assert.equal(git("rev-parse", head + ":" + file), blob);
const workflowHead = process.env.GITHUB_SHA;
assert.match(workflowHead, /^[a-f0-9]{40}$/);
assert.equal(git("rev-parse", workflowHead + ":.github/workflows/pr-shots.yml"),
  "b253e7f045362eb642041dd27b5e2374ef8cfe12");
const helperBlob = git("rev-parse", workflowHead + ":" + helper);
assert.equal(git("hash-object", "--no-filters", helper), helperBlob);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
const out = path.join(root, "shots");
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-pin-notice-"));
const buildEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: os.tmpdir(), CI: "true" };
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit", env: buildEnv });

// Only a fixed entry URL and the ordinary, locally generated Vite assets may be read.
const origin = "https://pin-notice-fixture.invalid";
const mime = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff",
  ".svg": "image/svg+xml", ".png": "image/png" };
const assets = new Map();
for (const entry of readdirSync(path.join(dist, "assets"), { withFileTypes: true })) {
  if (entry.isFile() && /^[A-Za-z0-9_.-]+$/.test(entry.name) && mime[path.extname(entry.name)]) {
    assets.set("/metre/assets/" + entry.name, path.join(dist, "assets", entry.name));
  }
}
const blocked = [], errors = [], shots = [], evidence = [], boundaryFailures = [];
const A="agent:metre:pin-notice-a", B="agent:metre:pin-notice-b", prefix="pinkie.metre.pins:";
const miss="Earlier fixture", user="Alpha fixture", reply="Reply fixture", other="Other fixture";
const warning="这条不在已经加载的记录里，往上翻能找到。";
const browser=await chromium.launch({headless:true,env:buildEnv});
try {
  for(const [width,height] of [[1024,700],[1440,900]]) {
    const size=width+"x"+height,entryUrl=origin+"/metre/?scenario=mw-home-recap&theme=day&viewport="+size;
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:"no-preference",
      colorScheme:"light",locale:"zh-CN",serviceWorkers:"block",acceptDownloads:false});
    await context.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() === "GET" && req.isNavigationRequest() && req.url() === entryUrl) {
        return route.fulfill({ contentType: "text/html", body: readFileSync(path.join(dist, "index.html")) });
      }
      const asset = assets.get(url.pathname);
      if (req.method() === "GET" && url.origin === origin && !url.search && asset && !req.isNavigationRequest()) {
        return route.fulfill({ contentType: mime[path.extname(asset)], body: readFileSync(asset) });
      }
      if (req.method() === "GET" && req.url() === origin + "/favicon.ico" && !req.isNavigationRequest()) {
        return route.fulfill({ status: 204, body: "" });
      }
      blocked.push({ method: req.method(), type: req.resourceType(), path: url.pathname });
      return route.abort();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      blocked.push({ type: "websocket" });
      return socket.close({ code: 1000, reason: "static fixture" });
    });
    await context.addInitScript(()=>{
      const denied=[];window.__denied=denied;
      const no=(k)=>function(){denied.push(k);throw Error("fixture denied: "+k);};
      for(const k of ["fetch","XMLHttpRequest","WebSocket","EventSource"])Object.defineProperty(window,k,{value:no(k)});
      Object.defineProperty(navigator,"sendBeacon",{value:no("beacon")});
      for(const k of ["setItem","removeItem","clear"])Object.defineProperty(Storage.prototype,k,{value:no("storage:"+k)});
      // No source from real Web Storage, including the default pin store during bootstrap.
      const empty=Object.freeze({length:0,key:()=>null,getItem:()=>null,setItem:no("storage:setItem"),
        removeItem:no("storage:removeItem"),clear:no("storage:clear")});
      for(const k of ["localStorage","sessionStorage"])Object.defineProperty(window,k,{get:()=>empty});
    });
    for(const mode of ["unpin","switch","shared-id"]) {
      const shared=mode==="shared-id", sharedText="Same ID, loaded in B";
      const page=await context.newPage();page.on("pageerror",e=>errors.push(String(e)));
      await page.goto(entryUrl,{waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
      const app=page.locator("metre-app"),tl=app.locator("metre-timeline"),bar=tl.locator("metre-message-pins");
      await app.evaluate(async(el,f)=>{
        if(!el.scenarioSnapshot||el.model.rpc)throw Error("expected isolated bootstrap");
        history.replaceState(null,"","/metre/");el.scenarioSnapshot=null;
        const sessions=[{key:f.A,label:"Fixture A"},{key:f.B,label:"Fixture B"}];
        const model=k=>({sessions,selectedKey:k,connection:"connected"});
        const rows=(k)=>{const vals=k===f.A?[["a-user","user_message",f.user],["a-reply","assistant_message",f.reply]]:
          [["b-user","user_message",f.other],...(f.shared?[["a-missing","assistant_message",f.sharedText]]:[])];
          return vals.map(([id,kind,payload],i)=>({type:"event",id:"ev-"+(i+1),sequence:i+1,threadId:k,kind,
            envelope:{id,sequence:i+1,threadId:k,kind,payload}}));};
        // Deliver model and synthetic rows through the same owner. Lit, not the fixture,
        // binds metre-app.items to the real timeline; never write to the child timeline.items.
        const setProjection=k=>{el.items=rows(k);el.model=model(k);};
        setProjection(f.A);await el.updateComplete;
        const t=el.shadowRoot.querySelector("metre-timeline");await t.updateComplete;
        const pin=(id,role,text,at)=>({id,role,text,at});
        const data=new Map([[f.prefix+f.A,JSON.stringify([pin("a-missing","assistant",f.miss,1),
          pin("a-user","user",f.user,2),pin("a-reply","assistant",f.reply,3)])],
          [f.prefix+f.B,JSON.stringify([pin("b-user","user",f.other,4),
            ...(f.shared?[pin("a-missing","assistant",f.sharedText,5)]:[])])]]);
        const writes=[],clicks=[],switches=[],flash=[];
        const valid=(key)=>{if(key!==f.prefix+f.A && key!==f.prefix+f.B)throw Error("unexpected Map key");};
        const mem={getItem:k=>{valid(k);return data.get(k)??null;},setItem:(k,v)=>{
          valid(k);writes.push({key:k,ids:JSON.parse(v).map(p=>p.id)});data.set(k,v);
        },removeItem:()=>{throw Error("unexpected Map key removal");}};
        t.pinStorage=mem;await t.updateComplete;
        const b=t.shadowRoot.querySelector("metre-message-pins");await b.updateComplete;
        const selectedTurns=()=>[...t.shadowRoot.querySelectorAll("metre-turn-item")];
        await Promise.all(selectedTurns().map(turn=>turn.updateComplete));
        for(const turn of selectedTurns())new MutationObserver(records=>{
          for(const rec of records)if(rec.target.matches?.(".event.pin-flash")&&!flash.includes(turn.pinId))flash.push(turn.pinId);
        }).observe(turn.shadowRoot,{subtree:true,attributes:true,attributeFilter:["class"]});
        b.shadowRoot.addEventListener("click",e=>{
          const btn=e.composedPath().find(n=>n instanceof HTMLButtonElement);
          if(btn)clicks.push({kind:btn.className,text:btn.closest("li")?.querySelector(".text")?.textContent??"",trusted:e.isTrusted});
        },true);
        const sb=el.shadowRoot.querySelector("metre-sidebar-panel");await sb.updateComplete;
        sb.shadowRoot.addEventListener("click",e=>{
          const row=e.composedPath().find(n=>n instanceof HTMLElement&&n.matches('[role="option"][data-key]'));
          if(row)clicks.push({kind:"thread",text:row.dataset.key,trusted:e.isTrusted});
        },true);
        // The real sidebar and app emit this normal navigation signal. A fixture-only port paints
        // the requested synthetic model/rows in place; there is no gateway client or actual storage.
        el.addEventListener("metre-session-jump",e=>{
          const k=e.detail?.key;if(k!==f.A && k!==f.B)throw Error("invalid fixture session jump");
          e.stopImmediatePropagation();switches.push(k);setProjection(k);
        });
        window.__pinProof={el,t,b,mem,data,writes,clicks,switches,flash};
      },{A,B,prefix,miss,user,reply,other,shared,sharedText});
      const read=(stage,requested)=>app.evaluate(async(el,{A,B,prefix,stage,requested})=>{
        const p=window.__pinProof;
        for(let i=0;i<3;i++){
          await el.updateComplete;await p.t.updateComplete;await p.b.updateComplete;
          await Promise.all([...p.t.shadowRoot.querySelectorAll("metre-turn-item")].map(t=>t.updateComplete));
        }
        const mounted=el.shadowRoot.querySelector("metre-timeline"),
          mountedBar=mounted?.shadowRoot.querySelector("metre-message-pins");
        const checks={sameApp:el===p.el&&el.isConnected,noRpc:!el.model.rpc,noScenario:!el.scenarioSnapshot,
          sameTimeline:mounted===p.t&&p.t.isConnected,fixturePinStorage:mounted?.pinStorage===p.mem,
          sameBar:mountedBar===p.b&&p.b.isConnected,selected:el.model.selectedKey===requested,
          timelineKey:mounted?.sessionKey===requested,appRowsBound:mounted?.items===el.items,
          requestedRows:el.items.length>0&&el.items.every(row=>row.threadId===requested)};
        const failed=Object.keys(checks).filter(k=>!checks[k]);
        if(failed.length)throw Error("PIN_NOTICE_OWNER "+JSON.stringify({stage,requested,checks,failed,
          appKey:el.model.selectedKey,timelineKey:mounted?.sessionKey,appRows:el.items.length,
          timelineRows:mounted?.items?.length,oldBarConnected:p.b.isConnected,liveBarPresent:!!mountedBar,
          // Nonempty projected rows and pins in both fixtures must keep the bar mounted.
          // A genuine detach/remount is a different lifecycle, never a passing same-bar proof.
          lifecycle:!mountedBar?"bar-absent":mountedBar===p.b?"original-bar":"bar-remounted"}));
        const root=p.b.shadowRoot,active=root.activeElement;const key=el.model.selectedKey;
        const sb=el.shadowRoot.querySelector("metre-sidebar-panel").shadowRoot;
        const sidebar=[...sb.querySelectorAll('[role="option"][aria-selected="true"]')].map(x=>x.dataset.key);
        const ids=k=>JSON.parse(p.data.get(prefix+k)).map(it=>it.id);
        return {session:key,timelineKey:p.t.sessionKey,sidebar,pins:[...root.querySelectorAll(".text")].map(x=>x.textContent),
          messages:[...p.t.shadowRoot.querySelectorAll("metre-turn-item")].map(n=>n.pinId),
          expanded:root.querySelector(".toggle").getAttribute("aria-expanded"),
          status:root.querySelector(".status")?.textContent??null,focused:{kind:active?.className??"",
            text:active?.closest("li")?.querySelector(".text")?.textContent??""},
          storedA:ids(A),storedB:ids(B),clicks:[...p.clicks],writes:[...p.writes],switches:[...p.switches],
          flash:[...p.flash],denied:[...window.__denied]};
      },{A,B,prefix,stage,requested});
      const inspect=async(stage,session,pins,status)=>{
        const s=await read(stage,session);assert.equal(s.session,session);assert.equal(s.timelineKey,session);
        assert.deepEqual(s.sidebar,[session]);assert.equal(s.expanded,"true");assert.deepEqual(s.pins,pins);
        // A session-scoped pin can reuse an ID: it is absent in A but visibly loaded in B.
        // Preserve that product failure separately, so both ordinary widths still run.
        if(shared && (stage==="other-thread"||stage==="return-thread") && s.status!==status){
          const failure={size,mode,stage,predicate:"status",expected:status,actual:s.status,session,messages:s.messages};
          boundaryFailures.push(failure);console.log("PIN_NOTICE_SEMANTIC_MISMATCH="+JSON.stringify(failure));
        }else assert.equal(s.status,status);
        assert.deepEqual(s.denied,[]);assert.deepEqual(s.storedB,shared?["b-user","a-missing"]:["b-user"]);
        assert.deepEqual(s.messages,session===A?["a-user","a-reply"]:shared?["b-user","a-missing"]:["b-user"]);
        assert.ok(s.clicks.every(c=>c.trusted));const row={size,mode,stage,...s};evidence.push(row);
        console.log("PIN_NOTICE_STEP="+JSON.stringify(row));return s;
      };
      const capture=async(stage)=>{
        const filename=size+"-"+mode+"-"+stage+".png";
        const bytes=await page.screenshot({path:path.join(out,filename),animations:"disabled",caret:"hide"});
        const digest=sha256(bytes);assert.equal(sha256(readFileSync(path.join(out,filename))),digest);
        assert.equal(bytes.readUInt32BE(16),width);assert.equal(bytes.readUInt32BE(20),height);
        const record={filename,size:bytes.length,sha256:digest};shots.push(record);console.log("PIN_NOTICE_SHOT="+JSON.stringify(record));
      };
      const action=(text,cls)=>bar.locator("li.item").filter({hasText:text}).locator("button."+cls).click();
      await bar.locator("button.toggle").click();
      let s=await inspect("open",A,[miss,user,reply],"");assert.deepEqual(s.writes,[]);
      await action(miss,"go");s=await inspect("missing",A,[miss,user,reply],warning);
      assert.deepEqual(s.flash,[]);assert.deepEqual(s.writes,[]);await capture("missing");
      if(mode==="unpin"){
        await action(user,"unpin");s=await inspect("unrelated-removed",A,[miss,reply],warning);
        assert.deepEqual(s.writes,[{key:prefix+A,ids:["a-missing","a-reply"]}]);await capture("unrelated");
        await action(miss,"unpin");s=await inspect("owner-removed",A,[reply],green?"":warning);
        assert.deepEqual(s.focused,{kind:"unpin",text:reply});assert.deepEqual(s.storedA,["a-reply"]);
        const expected=[{key:prefix+A,ids:["a-missing","a-reply"]},{key:prefix+A,ids:["a-reply"]}];
        assert.deepEqual(s.writes,expected);assert.deepEqual(s.switches,[]);assert.deepEqual(s.flash,[]);await capture("owner");
        await action(reply,"go");await page.waitForFunction(()=>window.__pinProof.flash.includes("a-reply"));
        s=await inspect("remaining-jump",A,[reply],"");assert.deepEqual(s.flash,["a-reply"]);assert.deepEqual(s.writes,expected);
        assert.deepEqual(s.clicks.map(e=>[e.kind,e.text]),[["toggle",""],["go",miss],["unpin",user],["unpin",miss],["go",reply]]);
        await capture("loaded-jump");
      }else{
        for(const [k,stage] of [[B,"other-thread"],[A,"return-thread"]]){
          await app.locator('metre-sidebar-panel [role="option"][data-key="'+k+'"]').click();
          s=await inspect(stage,k,k===A?[miss,user,reply]:shared?[other,sharedText]:[other],green?"":warning);
          assert.deepEqual(s.writes,[]);assert.deepEqual(s.flash,[]);assert.deepEqual(s.storedA,["a-missing","a-user","a-reply"]);
          assert.deepEqual(s.switches,k===B?[B]:[B,A]);await capture(stage);
        }
        assert.deepEqual(s.clicks.map(e=>[e.kind,e.text]),[["toggle",""],["go",miss],["thread",B],["thread",A]]);
      }
      await page.close();
    }
    await context.close();
  }
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);assert.equal(shots.length,20);
  assert.deepEqual(boundaryFailures,[],"session-owned status, including a shared ID across threads");
  console.log("PIN_NOTICE_RECEIPT="+JSON.stringify({head,workflowHead,helperBlob,browser:browser.version(),
    blocked,errors,shots,scope:"Real built live-stage timeline and sidebar; fixed synthetic rows and Map-only pin storage, no real session, persistent storage mutation or RPC."}));
}finally{await browser.close();}
