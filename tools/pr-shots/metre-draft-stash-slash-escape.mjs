// Hosted-only paired witness: the actual production app renders with an inert synthetic model.
// No RPC port or gateway. Static build reads are fulfilled in Playwright without any HTTP service.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const candidate = "68d67aecaf0682d6ce8c5ed3f81618346674edf3";
const helper = "tools/pr-shots/metre-draft-stash-slash-escape.mjs";
const dir = "apps/metre-web/src/components/composer/metre-draft-stash";
const files = [dir + ".ts", dir + ".test.ts"];
const pins = [
  ["31f74280bae81d73a1a925f20cb5bd46fb595c3d","84d430e92bfe5317266341bdbdc741f5d14ec3b7"],
  ["9bc6167b89f743709f5c0cc8feee82a584be9727","0c25ad39c293cd493b0463e45b8cc86c61a21188"],
];
const env = process.env;
assert.equal(process.platform, "linux"); assert.equal(env.GITHUB_ACTIONS, "true");
assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted"); assert.equal(env.SHOTS_MODE, "bare");
assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch"); assert.ok(!process.argv.includes("--skip-build"));
const dispatch = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8")).inputs;
const head = git("rev-parse", "HEAD"), green = head === candidate, side = green ? "candidate" : "baseline";
assert.ok(green || head === stock); assert.equal(dispatch.sha, head); assert.equal(dispatch.script, helper);
assert.equal(dispatch.mode, "bare");
const helperSha = env.GITHUB_SHA; assert.match(helperSha, /^[a-f0-9]{40}$/);
assert.equal(git("rev-list","--parents","-n","1",helperSha), helperSha+" "+stock);
assert.equal(git("diff","--name-only",stock,helperSha), helper);
const helperBlob = git("rev-parse", helperSha+":"+helper);
assert.equal(git("hash-object","--no-filters",helper), helperBlob);
assert.equal(git("status","--porcelain","--untracked-files=all","--","apps/metre-web"), "");
for (const [i,f] of files.entries()) assert.equal(git("rev-parse",head+":"+f),pins[+green][i]);
if (green) {
  assert.equal(git("rev-list","--parents","-n","1",candidate), candidate+" "+stock);
  assert.deepEqual(git("diff","--name-only",stock,candidate).split("\n").sort(),[...files].sort());
}
const outAt = process.argv.indexOf("--out"); assert.ok(outAt >= 0);
const out = path.resolve(process.argv[outAt+1]); assert.equal(out,path.join(root,"shots"));
fs.mkdirSync(out,{recursive:true});
const dist = fs.mkdtempSync(path.join(os.tmpdir(),"stash-slash-"));
execFileSync(process.execPath, [path.join(root,"node_modules/vite/bin/vite.js"),"build","--outDir",dist],
  {cwd:path.join(root,"apps/metre-web"),stdio:"inherit"});
const origin = "https://stash-slash.invalid";
const sk = "agent:metre:synthetic-stash-focus";
const key = "pinkie.metreStash.v1:"+sk;
const seed = JSON.stringify([{id:"fixture-row",text:"Synthetic saved draft",at:1700000000000}]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const blocked = [], errors = [], records = [];
const mime = {".js":"text/javascript",".css":"text/css",".html":"text/html",".svg":"image/svg+xml",
  ".woff":"font/woff",".woff2":"font/woff2",".png":"image/png",".ico":"image/x-icon",".json":"application/json"};
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:1440,height:900},reducedMotion:"reduce",
  colorScheme:"light",serviceWorkers:"block",locale:"zh-CN"});
const provenance = {head,side,stock,candidate,helperSha,helperBlob,run:env.GITHUB_RUN_ID,
  attempt:env.GITHUB_RUN_ATTEMPT,browser:browser.version(),seedSha256:sha256(seed)};
try {
  await context.route("**/*",async route=>{
    const req=route.request(), u=new URL(req.url());
    if (req.method()==="GET" && u.origin===origin && u.pathname==="/favicon.ico") {
      await route.fulfill({status:204,body:""}); return;
    }
    const rel=u.pathname==="/metre/"?"index.html":decodeURIComponent(u.pathname.slice(7));
    const asset=path.resolve(dist,rel);
    if(req.method()==="GET" && u.origin===origin && u.pathname.startsWith("/metre/") &&
      asset.startsWith(dist+path.sep) && fs.statSync(asset,{throwIfNoEntry:false})?.isFile()) {
      await route.fulfill({status:200,contentType:mime[path.extname(asset)]??"application/octet-stream",
        body:fs.readFileSync(asset)}); return;
    }
    blocked.push([req.method(),u.pathname]); await route.abort();
  });
  await context.routeWebSocket(/.*/,async route=>{
    blocked.push(["WS",new URL(route.url()).pathname]); await route.close({code:1000,reason:"offline fixture"});
  });
  await context.addInitScript(({key,seed})=>{
    const attempts=[], local=new Map([[key,seed]]), session=new Map();
    for (const [name,values] of [["localStorage",local],["sessionStorage",session]]) {
      const deny=method=>()=>{attempts.push([name,method]);throw Error("read-only synthetic storage");};
      const store=Object.freeze({get length(){return values.size;},key:i=>Array.from(values.keys())[i]??null,
        getItem:k=>values.get(String(k))??null,setItem:deny("setItem"),removeItem:deny("removeItem"),clear:deny("clear")});
      Object.defineProperty(window,name,{value:store,configurable:false});
    }
    window.__stashEvidence={actions:[],keys:[],inputEvents:[],clicks:[],targetEsc:0,attempts,
      storage:()=>[...local],session:()=>[...session]};
    for(const name of ["metre-composer-submit","metre-send-message","metre-abort-turn","metre-composer-abort",
      "metre-draft-stash-change","slash-select"])
      window.addEventListener(name,()=>window.__stashEvidence.actions.push(name),true);
  },{key,seed});
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push(String(e)));
  await page.goto(origin+"/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900",{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
  const app=page.locator("metre-app"); assert.equal(await app.count(),1);
  await app.evaluate(async (el,sk)=>{
    if(!el.scenarioSnapshot||el.hasAttribute("data-live-dock-viewport"))throw Error("not offline scenario bootstrap");
    history.replaceState(null,"","/metre/");
    el.model={sessions:[{key:sk,label:"Synthetic session"}],selectedKey:sk,connection:"connected",rpc:null,
      composerLive:{sendKey:"enter",tempoTier:"off",queuedItems:[],attachments:{entries:[]},quotedReply:null,
        slashCommands:[{id:"help",label:"help"}]}};
    el.scenarioSnapshot=null; await el.updateComplete;
    const composer=el.shadowRoot.querySelector("metre-composer-bar");
    const stash=composer.querySelector("metre-draft-stash");
    await Promise.all([composer.updateComplete,stash.updateComplete]);
    const input=composer.shadowRoot.querySelector("textarea");
    if(!el.hasAttribute("data-live-dock-viewport")||el.model.rpc||input.disabled||input.value||stash.sessionKey!==sk||
      stash.storage!==window.localStorage)throw Error("missing genuine production composer and read-only fixture");
    const e=window.__stashEvidence;
    const who=node=>node===input?"input":node===stash.shadowRoot.querySelector(".count")?"badge":
      node===stash.shadowRoot.querySelector(".take")?"take":node===stash.shadowRoot.querySelector(".rest")?"rest":"other";
    const focus=()=>{let n=document.activeElement;while(n?.shadowRoot?.activeElement)n=n.shadowRoot.activeElement;return who(n);};
    window.addEventListener("keydown",ev=>{
      if(ev.key==="Tab"||ev.key==="Escape") e.keys.push({event:ev,key:ev.key,shift:ev.shiftKey,
        trusted:ev.isTrusted,origin:who(ev.composedPath()[0]),focus:focus()});
    },true);
    window.addEventListener("click",ev=>e.clicks.push({trusted:ev.isTrusted,origin:who(ev.composedPath()[0])}),true);
    input.addEventListener("keydown",ev=>{if(ev.key==="Escape")e.targetEsc++;});
    input.addEventListener("input",ev=>e.inputEvents.push({trusted:ev.isTrusted,value:input.value}));
    e.snap=async()=>{
      await el.updateComplete;await composer.updateComplete;await stash.updateComplete;
      const slash=composer.shadowRoot.querySelector("metre-slash-menu-view");await slash?.updateComplete;
      return {focus:focus(),stash:!!stash.shadowRoot.querySelector('[role="dialog"]'),count:stash.shadowRoot.querySelector(".count").textContent.trim(),
        expanded:stash.shadowRoot.querySelector(".count").getAttribute("aria-expanded"),
        slash:!!slash?.shadowRoot.querySelector('[role="listbox"]'),
        choices:[...slash?.shadowRoot.querySelectorAll('[role="option"]')??[]].map(n=>n.textContent.trim()),
        input:input.value,hostDraft:stash.draft,sameMount:el.isConnected&&input.isConnected&&stash.isConnected&&
          composer===el.shadowRoot.querySelector("metre-composer-bar")&&stash===composer.querySelector("metre-draft-stash"),
        attempts:[...e.attempts],storage:e.storage(),session:e.session(),actions:[...e.actions],clicks:[...e.clicks],
        keys:e.keys.map(({event,...rest})=>({...rest,prevented:event.defaultPrevented})),targetEsc:e.targetEsc,
        inputEvents:[...e.inputEvents]};
    };
  },sk);
  const stash=app.locator("metre-composer-bar metre-draft-stash"), badge=stash.locator("button.count");
  const snap=()=>page.evaluate(()=>window.__stashEvidence.snap());
  const capture=async (phase,s)=>{
    assert.ok(s.sameMount);assert.deepEqual(s.storage,[[key,seed]]);assert.deepEqual(s.session,[]);
    assert.deepEqual(s.attempts,[]);assert.deepEqual(s.actions,[]);assert.equal(s.count,"1");
    const name="draft-stash-slash-"+side+"-"+phase+".png";
    const image=await page.screenshot({path:path.join(out,name),animations:"disabled"});
    records.push({phase,name,sha256:sha256(image),...s,storage:[{entries:s.storage.length,seedSha256:sha256(s.storage[0][1])}]});
  };
  const open=async()=>{await badge.click();const s=await snap();
    assert.equal(s.focus,"take");assert.equal(s.stash,true);assert.equal(s.expanded,"true");};
  await open(); await page.keyboard.press("Escape");
  const inside=await snap();
  assert.equal(inside.focus,"badge");assert.equal(inside.stash,false);assert.equal(inside.slash,false);
  assert.deepEqual(inside.keys,[{key:"Escape",shift:false,trusted:true,origin:"take",focus:"take",prevented:true}]);
  assert.equal(inside.targetEsc,0); await capture("inside-control",inside);
  await open();
  let nav=await snap(),steps=0;
  while(nav.focus!=="input"&&steps<12){await page.keyboard.press("Shift+Tab");steps++;nav=await snap();assert.equal(nav.stash,true);}
  assert.equal(nav.focus,"input");assert.ok(steps>=1);
  const tabs=nav.keys.filter(x=>x.key==="Tab");
  assert.equal(tabs.length,steps);assert.ok(tabs.every(x=>x.trusted&&x.shift));
  assert.equal(tabs[0].origin,"take");assert.deepEqual(nav.clicks,[{trusted:true,origin:"badge"},{trusted:true,origin:"badge"}]);
  await page.keyboard.type("/he");
  const before=await snap();
  assert.equal(before.focus,"input");assert.equal(before.input,"/he");assert.equal(before.hostDraft,"/he");
  assert.equal(before.stash,true);assert.equal(before.slash,true);assert.deepEqual(before.choices,["help"]);
  assert.deepEqual(before.inputEvents,[{trusted:true,value:"/"},{trusted:true,value:"/h"},{trusted:true,value:"/he"}]);
  await capture("both-open",before);
  await page.keyboard.press("Escape");
  const after=await snap();
  assert.equal(after.input,"/he");assert.equal(after.hostDraft,"/he");assert.equal(after.slash,!green);
  assert.equal(after.stash,green);assert.equal(after.expanded,String(green));assert.equal(after.focus,green?"input":"badge");
  assert.deepEqual(after.choices,green?[]:["help"]);assert.equal(after.targetEsc,green?1:0);
  assert.equal(after.keys.filter(x=>x.key==="Escape").length,2);
  assert.deepEqual(after.keys.at(-1),{key:"Escape",shift:false,trusted:true,origin:"input",focus:"input",prevented:true});
  assert.deepEqual(after.inputEvents,before.inputEvents);assert.deepEqual(after.clicks,nav.clicks);
  await capture("outside-escape",after);
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  const result={...provenance,steps,records,blocked,errors,scope:"hosted Chromium, synthetic offline model; no live gateway, service, account, or native OS"};
  fs.writeFileSync(path.join(out,"draft-stash-slash-"+side+".json"),JSON.stringify(result,null,2)+"\n");
  console.log("STASH_SLASH_PROOF "+JSON.stringify(result));
} finally {
  console.log("STASH_SLASH_IO "+JSON.stringify({...provenance,blocked,errors,phases:records.map(r=>r.phase)}));
  await context.close();await browser.close();
}
