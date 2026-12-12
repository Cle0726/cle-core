import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-timeline-unread-owner.mjs";
const pins = {
  baseline: "d0a7e3614783941d6172e267584214e6711c138e", candidate: "d666463f450735f519159a18809327d892800853",
  product: {
    "apps/metre-web/src/components/thread/metre-timeline-session-unread.test.ts": "600ea5aed399df5659aaf6b8c399c1d6ac5f28d5",
    "apps/metre-web/src/components/thread/metre-timeline.ts": "12d5b6856973b2c4c73e0f2e312697706a25a674",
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

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distRoot, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distRoot, "index.html")}`);
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

let port = 0;
const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    operations.push(req.method);
    res.writeHead(405).end("read-only fixture");
    return;
  }
  const url = new URL(req.url, "http://fixture");
  if (url.pathname === "/metre/control-ui-config.json") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
      }),
    );
    return;
  }
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end("only /metre/* is served");
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distRoot, relative);
  if (file !== distRoot && !file.startsWith(distRoot + path.sep)) {
    res.writeHead(403);
    res.end("path escapes dist root");
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end(`missing ${relative}`);
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});


const A = "agent:main:receipt-a", B = "agent:main:receipt-b";
const operations = [], outside = [], errors = [];
const received = [], emitted = [], clients = new Set();
const now = 1710000000000;
let activeCase, handshakes = 0;
const sessions = [
  {key:A, label:"原会话", updatedAt:now, model:"fixture", hasActiveRun:false},
  {key:B, label:"目标会话", updatedAt:now-1000, model:"fixture", hasActiveRun:false},
];
function history(key, count) {
  const name=key===A ? "甲" : "乙";
  return Array.from({length:count}, (_,i)=>({
    id:name+"-hist-"+i, role:i%2 ? "assistant":"user",
    timestamp:now+i*2000, content:[{type:"text",text:name+" · 已有记录 "+(i+1)+"。这是一行独立的合成对话。"}],
  }));
}
const wss = new WebSocketServer({server,path:"/"});
wss.on("connection",socket=>{
  clients.add(socket);
  socket.once("close",()=>clients.delete(socket));
  const send=frame=>socket.send(JSON.stringify(frame));
  send({type:"event",event:"connect.challenge",payload:{nonce:"unread-owner-test"}});
  socket.on("message",raw=>{
    const req=JSON.parse(String(raw));
    if(req.type!=="req")return;
    let ok=true, value;
    const p=req.params||{};
    const key=p.sessionKey??p.threadId??null;
    received.push({method:req.method,key: key===A?"A":key===B?"B":null});
    switch(req.method) {
      case "connect": handshakes++;value={type:"hello-ok",protocol:4,policy:{tickIntervalMs:600000}};break;
      case "sessions.list":value={sessions:p.archived?[]:sessions};break;
      case "chat.history":
        if(key!==A && key!==B) {operations.push("unexpected history session");ok=false;break;}
        value={sessionKey:key,messages:history(key,key===A?28:activeCase.bCount)};break;
      case "thread.events.replay":{
        if(key!==A && key!==B){operations.push("unexpected replay session");ok=false;break;}
        const events=activeCase.events.get(key);
        value={threadId:key,mode:"snapshot",events:[...events],lastSequence:events.at(-1)?.sequence??0,synchronized:true};
        break;
      }
      case "thread.pending.list":value={threadId:key,pending:[]};break;
      case "thread.background.list":value={threadId:key,jobs:[]};break;
      case "exec.approvals.get":value={exists:true,hash:"fixture",file:{version:1,agents:{}}};break;
      case "pinkie.guard.metreStatus":case "pinkie.guard.status":value={locked:false};break;
      case "pinkie.metre.memory":
        if(p.action!=="list"){operations.push("non-list memory");ok=false;break;}
        value={ok:true,items:[]};break;
      case "metre.board.snapshot":value={generatedAt:now,voices:[],plan:[],pending:[],changes:[],measures:[],errors:[],usage:{inputTokens:0,outputTokens:0,totalTokens:0,points:0},rawCount:0,lastSequence:0};break;
      case "metre.board.pendingCount":value={count:0};break;
      case "metre.board.externalVoices":value={voices:[]};break;
      case "commands.list":
        if(p.scope!=="text"||Object.keys(p).length!==1)operations.push("unexpected command criteria");
        ok=false;break;
      case "sessions.usage":case "agents.bridge.availability":case "agents.bridge.catalog":
      case "agents.bridge.listSessions":case "agents.bridge.getSession":case "pinkie.engines.status":
        ok=false;break;
      default:operations.push(req.method);ok=false;
    }
    send(ok?{type:"res",id:req.id,ok:true,payload:value}:{type:"res",id:req.id,ok:false,error:{code:"unavailable",message:"read-only local fixture"}});
  });
});
function addLive(key){
  const peers=[...clients].filter(c=>c.readyState===1);assert.equal(peers.length,1);
  const events=activeCase.events.get(key);
  assert.equal(events.length,0);
  const name=key===A?"甲":"乙";
  const payload={threadId:key,sequence:1,kind:"assistant_message",at:now+300000,
    payload:{messageId:name+"-only-live",role:"assistant",text:name+" · 刚到的唯一一条新回复"}};
  events.push(payload);emitted.push({key,sequence:1});
  peers[0].send(JSON.stringify({type:"event",event:"thread.event",payload}));
}

await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
port=server.address().port;
const origin="http://127.0.0.1:"+port;
const screenshots={};

async function exercise(browser,caseId,bCount){
  activeCase={bCount,events:new Map([[A,[]],[B,[]]])};
  const from=received.length, beforeEmit=emitted.length, beforeHandshake=handshakes;
  const context=await browser.newContext({viewport:{width:1440,height:900},colorScheme:"light",
    locale:"zh-CN",reducedMotion:"reduce",deviceScaleFactor:1,serviceWorkers:"block"});
  try{
    await context.route("**/*",async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin===origin&&url.pathname==="/favicon.ico"&&req.method()==="GET") return route.fulfill({status:204,body:""});
      if(url.origin===origin&&url.pathname.startsWith("/metre/")&&["GET","HEAD"].includes(req.method())) return route.continue();
      outside.push("outside HTTP");await route.abort("blockedbyclient");
    });
    await context.routeWebSocket("**/*",async ws=>{
      if(ws.url()===origin.replace(/^http:/,"ws:")+"/")return ws.connectToServer();
      outside.push("outside websocket");await ws.close({code:1008,reason:"fixture only"});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(11000);
    page.on("pageerror",()=>errors.push("pageerror"));
    await page.addInitScript(()=>localStorage.setItem("pk.metre.theme.mode","day"));
    await page.goto(origin+"/metre/?theme=day&session="+encodeURIComponent(B));
    const tl=page.locator("metre-timeline");
    const scope=tl.locator(".scroll");
    const sidebar=page.locator("metre-sidebar-panel");
    const item=key=>sidebar.locator('button.row-main[data-key="'+key+'"]');
    const sidebarToggle=page.locator("metre-topbar").getByRole("button",{name:"切换侧边栏",exact:true});
    if(await sidebarToggle.getAttribute("aria-expanded")!=="true")await sidebarToggle.click();
    const waitRows=(key,count)=>page.waitForFunction(({key,count})=>{
      const a=document.querySelector("metre-app");
      const t=a?.shadowRoot?.querySelector("metre-timeline");
      const rows=t?.shadowRoot?.querySelectorAll("metre-turn-item");
      return a?.model?.selectedKey===key && t?.sessionKey===key && rows?.length===count &&
        Array.from(rows).every(r=>r.item?.threadId===key&&r.shadowRoot?.childElementCount>0&&r.hasUpdated);
    },{key,count});
    await waitRows(B,bCount);
    const same=await tl.elementHandle();
    try{
      // Preserve an actual ElementHandle across both navigation steps. No model,
      // rows, scroll offsets, events, or badge state are assigned in the page.
      const snapshot=()=>page.evaluate(ref=>{
        const a=document.querySelector("metre-app");
        const t=a.shadowRoot.querySelector("metre-timeline");
        const r=t.shadowRoot, surface=r.querySelector(".scroll");
        const rows=[...r.querySelectorAll("metre-turn-item")];
        return {
          same:ref===t&&t.isConnected, selected:a.model.selectedKey,route:new URL(location.href).searchParams.get("session"),
          owners:[...new Set(rows.map(row=>row.item.threadId))], count:rows.length,
          history:rows.filter(row=>row.item?.envelope?.payload?.source==="history").length,
          positive:rows.filter(row=>row.item?.sequence>0).length,
          lastText:rows.at(-1)?.item?.envelope?.payload?.text??null,
          badge:r.querySelector(".unread-badge")?.textContent?.trim()||null,
          button:Boolean(r.querySelector(".back-to-bottom")),
          away:surface.scrollHeight-surface.clientHeight-surface.scrollTop,
          top:surface.scrollTop, height:surface.scrollHeight, client:surface.clientHeight,
          lastWheel:window.__seenScrollWheel??null, clicks:[...(window.__navClicks??[])],
        };
      },same);
      const shot=async slug=>{
        const name="timeline-unread-"+proofPhase+"-"+caseId+"-"+slug+".png";
        const bytes=await page.screenshot({path:path.join(out,name),animations:"disabled"});
        screenshots[name]=createHash("sha256").update(bytes).digest("hex");
      };
      const verifyRows=(r,key,count,hist,live)=>{
        assert.equal(r.same,true);assert.equal(r.selected,key);assert.equal(r.route,key);
        assert.deepEqual(r.owners,[key]);assert.equal(r.count,count);assert.equal(r.history,hist);
        assert.equal(r.positive,live);
      };
      await page.evaluate(()=>{
        window.__navClicks=[];
        window.addEventListener("click",e=>{
          const row=e.composedPath().find(x=>x instanceof HTMLElement&&x.matches("button.row-main[data-key]"));
          if(row)window.__navClicks.push({key:row.dataset.key,trusted:e.isTrusted,pointer:e.detail>0});
        },true);
        window.addEventListener("wheel",e=>{
          const surf=e.composedPath().find(x=>x instanceof HTMLElement&&x.classList.contains("scroll")&&x.getRootNode().host?.localName==="metre-timeline");
          if(surf)window.__seenScrollWheel={trusted:e.isTrusted,up:e.deltaY<0};
        },{capture:true,passive:true});
      });
      await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
      const warm=await snapshot();verifyRows(warm,B,bCount,bCount,0);
      await item(A).click();
      await waitRows(A,28);
      assert.equal(await item(A).getAttribute("aria-selected"),"true");
      // Genuine wheel controls: establish bottom and then move back up through the
      // timeline; its own scroll listener, not a mocked metric, sets reading mode.
      // Browser wheel input is asynchronous; a massive downward wheel followed
      // by an immediate opposite wheel races startup already being at bottom.
      // Pick a point actually visible on this scroller, not the un-clipped center
      // (which could hit another panel or a scroller inside a specific message).
      const pickWheelPoint=()=>scope.evaluate(el=>{
        const r=el.getBoundingClientRect();
        const l=Math.max(0,r.left),rr=Math.min(innerWidth,r.right);
        const top=Math.max(0,r.top),b=Math.min(innerHeight,r.bottom);
        if(rr-l<8||b-top<32)throw Error("timeline has no on-screen wheel area");
        const candidates=[];
        for(const xFrac of [.07,.93,.17,.83,.33,.67,.5])for(const yFrac of [.35,.55,.7,.25]){
          const x=Math.floor(l+(rr-l)*xFrac),y=Math.floor(top+(b-top)*yFrac);
          let n=document.elementFromPoint(x,y);
          while(n?.shadowRoot){const child=n.shadowRoot.elementFromPoint(x,y);if(!child||child===n)break;n=child;}
          const leaf=n;let nested=false;
          for(let i=0;n&&i<50;i++){
            if(n===el){
              if(!nested)candidates.push({x,y,plain:leaf===el||leaf.classList?.contains("column")===true});
              break;
            }
            if(n.nodeType===1&&/(auto|scroll)/.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+1)nested=true;
            n=n.assignedSlot||n.parentElement||n.getRootNode()?.host;
          }
        }
        return candidates.find(c=>c.plain)||candidates[0]||null;
      });
      const wheelDiagnostics=()=>scope.evaluate(s=>({
        top:s.scrollTop,height:s.scrollHeight,client:s.clientHeight,
        rect:s.getBoundingClientRect().toJSON(),wheel:window.__seenScrollWheel??null,
        observed:window.__ownedWheelTrace??[],dpr:devicePixelRatio,
        viewport:[innerWidth,innerHeight],
        button:!!s.getRootNode().querySelector(".back-to-bottom")
      }));
      await scope.evaluate(s=>{
        const trace=window.__ownedWheelTrace=[];
        const record=(kind,v)=>{if(trace.length<64)trace.push([kind,...v]);};
        window.addEventListener("wheel",e=>record("wheel",[e.deltaY,e.isTrusted,e.composedPath().includes(s)]),{capture:true,passive:true});
        s.addEventListener("scroll",()=>record("scroll",[s.scrollTop,s.scrollHeight,s.clientHeight]),{passive:true});
      });
      let wheelPoint;
      try{
        wheelPoint=await pickWheelPoint();assert.ok(wheelPoint,"no unobstructed timeline hit point");
        await page.mouse.move(wheelPoint.x,wheelPoint.y);
        const before=await wheelDiagnostics();
        assert.ok(before.height-before.client>500,"A history must really overflow");
        if(before.height-before.client-before.top>24){
          await page.mouse.wheel(0,Math.ceil(before.height));
          await page.waitForFunction(()=>{
            const s=document.querySelector("metre-app").shadowRoot.querySelector("metre-timeline").shadowRoot.querySelector(".scroll");
            return window.__seenScrollWheel?.up===false&&s.scrollHeight-s.clientHeight-s.scrollTop<=24;
          });
        }
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        wheelPoint=await pickWheelPoint();assert.ok(wheelPoint,"no exposed reading surface after placement");
        await page.mouse.move(wheelPoint.x,wheelPoint.y);
        await page.mouse.wheel(0,-450);
        await tl.locator(".back-to-bottom").waitFor({state:"visible"});
      }catch(error){
        console.log("TIMELINE_UNREAD_SCROLL_DIAGNOSTIC "+JSON.stringify({
          appPin,helperSha,proofPhase,caseId,wheelPoint,wheel:await wheelDiagnostics()
        }));
        await shot("reading-precondition-not-met");
        throw error;
      }
      const reading=await snapshot();
      verifyRows(reading,A,28,28,0);assert.ok(reading.away>=120);
      assert.deepEqual(reading.lastWheel,{trusted:true,up:true});
      assert.equal(reading.badge,null);assert.equal(reading.button,true);
      addLive(A);await waitRows(A,29);
      await tl.getByText("甲 · 刚到的唯一一条新回复",{exact:true}).waitFor({state:"attached"});
      const unreadA=await snapshot();
      verifyRows(unreadA,A,29,28,1);assert.equal(unreadA.badge,"1");assert.equal(unreadA.button,true);
      await shot("a-unread-one");
      await item(B).click();
      await waitRows(B,bCount);
      assert.equal(await item(B).getAttribute("aria-selected"),"true");
      const selectedB=await snapshot();verifyRows(selectedB,B,bCount,bCount,0);
      assert.deepEqual(selectedB.clicks,[{key:A,trusted:true,pointer:true},{key:B,trusted:true,pointer:true}]);
      assert.ok(selectedB.away>24 && selectedB.button);
      const stockCount=1+bCount-29;
      assert.equal(selectedB.badge,proofPhase==="candidate"?null:String(stockCount));
      await shot("b-existing-history");
      addLive(B);await waitRows(B,bCount+1);
      await tl.getByText("乙 · 刚到的唯一一条新回复",{exact:true}).waitFor({state:"attached"});
      const plusB=await snapshot();verifyRows(plusB,B,bCount+1,bCount,1);
      assert.equal(plusB.badge,proofPhase==="candidate"?"1":String(stockCount+1));
      assert.ok(plusB.away>24&&plusB.button);
      await shot("b-one-genuine-arrival");
      const calls=received.slice(from);
      assert.ok(calls.some(c=>c.method==="chat.history"&&c.key==="A"));
      assert.ok(calls.some(c=>c.method==="chat.history"&&c.key==="B"));
      assert.equal(handshakes-beforeHandshake,1);
      assert.deepEqual(emitted.slice(beforeEmit),[{key:A,sequence:1},{key:B,sequence:1}]);
      return {caseId,bCount,warm,reading,unreadA,selectedB,plusB,calls};
    }finally{await same?.dispose();}
  }finally{await context.close();}
}

let browser;
try {
  browser=await chromium.launch({headless:true});
  const receipts=[];
  for(const [id,n] of [["equal",29],["longer",33]])receipts.push(await exercise(browser,id,n));
  assert.deepEqual(operations,[]);assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  assert.equal(Object.keys(screenshots).length,6);
  console.log("TIMELINE_UNREAD_RECEIPT "+JSON.stringify({appPin,helperSha,helperBlob,proofPhase,
    chromium:browser.version(),receipts,screenshots,operations,outside,errors,
    realDataOrGateway:false}));
}finally{
  await browser?.close();
  for(const socket of wss.clients)socket.terminate();
  await new Promise(resolve=>wss.close(resolve));
  await new Promise(resolve=>server.close(resolve));
}
