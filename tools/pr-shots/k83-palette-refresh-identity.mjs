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
const stock = "85a7b5d22b701228fa5f3521496287339fc4eebc";
const candidate = "17e94040b32b70d45390bf3a687fb7e3d6e5546d";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/search/metre-command-palette.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "f5e45450a581114ed0ba04b664ab1c41a55dc052" : "f7e2e074c575882a3430092cca619bd98bd1e50d");
assert.equal(git("rev-parse",head+":apps/metre-web/src/components/search/metre-command-palette.test.ts"),
  green?"e75e6ebd880fb1218cc87ca52ea05e1b8a6e2fde":"2df8538bff654c4cb6f6effbdc653c32841aeb77");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-palette-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://palette-fixture.invalid";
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
  // Only the shipped palette is mounted on an inert page after offline registration.
  // The application controller that routes commands or selects real sessions is removed.
  const setup=await page.evaluate(()=>{
    const old=document.querySelector("metre-app");if(!old?.scenarioSnapshot||!customElements.get("metre-command-palette"))throw Error("expected offline production palette");
    old.remove();const area=document.createElement("main");area.id="palette-fixture";document.body.append(area);
    const before=document.createElement("button");before.type="button";before.id="palette-opener";before.textContent="打开命令面板";area.append(before);
    const source=[
      {id:"fixture:alpha",kind:"session",label:"Alpha 会话"},
      {id:"fixture:beta",kind:"action",label:"Beta 操作"},
      {id:"fixture:gamma",kind:"session",label:"Gamma 会话"}];
    const added={id:"fixture:inserted",kind:"session",label:"新到的会话"};
    const w={area,c:null,log:null,source,added,originalInput:null};window.__paletteProof=w;
    w.mount=async()=>{
      w.c?.remove();const c=document.createElement("metre-command-palette");c.candidates=source.map(i=>({...i}));w.c=c;
      const log={intents:[],close:0,keys:[],clicks:[]};w.log=log;
      c.addEventListener("metre-command-run",e=>{
        e.stopImmediatePropagation();e.preventDefault();log.intents.push(e.detail.commandId);
      });
      c.addEventListener("metre-command-close",e=>{e.stopImmediatePropagation();log.close++;c.open=false;});
      c.addEventListener("keydown",e=>log.keys.push([e.key,e.composedPath()[0]?.localName,e.isTrusted]),true);
      c.addEventListener("click",e=>{const row=e.composedPath().find(n=>n instanceof Element&&n.matches('[role="option"]'));
        if(row)log.clicks.push([row.querySelector(".label")?.textContent,e.detail,e.isTrusted]);},true);
      area.append(c);await c.updateComplete;
    };
    before.addEventListener("click",()=>{w.c.open=true;});
    w.replace=(mode)=>{
      let items=source;
      if(mode==="insert")items=[added,...source];
      else if(mode==="remove")items=[source[0],source[2]];
      else if(mode==="empty")items=[];
      else if(mode==="rename")items=[source[0],{...source[1],label:"Renamed 操作"},source[2]];
      else if(mode!=="fresh")throw Error("unknown mutation");
      w.c.candidates=items.map(i=>({...i}));
    };
    w.snapshot=()=>{
      const c=w.c,r=c.shadowRoot,input=r.querySelector("input"),id=input?.getAttribute("aria-activedescendant")??null;
      const list=input?.getAttribute("aria-controls")??null, active=id?r.getElementById(id):null;
      const rows=[...r.querySelectorAll('[role="option"]')];
      return {open:c.open,focus:r.activeElement?.localName??null,sameInput:input===w.originalInput,query:input?.value??null,active:id,
        selected:rows.filter(row=>row.getAttribute("aria-selected")==="true").map(row=>[row.id,row.querySelector(".label").textContent]),
        target:active?.querySelector(".label")?.textContent??null,
        listBound:Boolean(list&&r.getElementById(list)?.getAttribute("role")==="listbox"),empty:r.querySelector('[role="status"]')?.textContent?.trim()??null,
        labels:rows.map(row=>row.querySelector(".label").textContent),ids:c.candidates.map(i=>i.id),log:structuredClone(w.log),
        apps:document.querySelectorAll("metre-app").length};
    };
    // The palette only dispatches UI intents; even its surrounding fixture must never receive them.
    w.leaks=[];area.addEventListener("metre-command-run",e=>w.leaks.push(e.detail.commandId));return area.id;
  });assert.equal(setup,"palette-fixture");
  const opener=page.locator("#palette-opener"),pal=page.locator("#palette-fixture metre-command-palette");
  const input=pal.getByRole("combobox");
  const read=async()=>{await page.evaluate(async()=>{
    const w=window.__paletteProof;await w.c.updateComplete;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    return page.evaluate(()=>window.__paletteProof.snapshot());};
  const shot=async(name,target,dangling=null)=>{
    const s=await read();assert.ok(s.open&&s.sameInput);assert.equal(s.apps,0);
    assert.equal(s.target,target);assert.deepEqual(s.selected,target===null?[]:[[s.active,target]]);
    if(target===null)assert.equal(s.active,dangling);
    if(s.labels.length)assert.ok(s.listBound);
    assert.ok(s.log.keys.every(k=>k[2]));assert.ok(s.log.clicks.every(k=>k[2]));
    assert.equal(s.log.close,0);evidence.push({name,...s});
    await page.screenshot({path:path.join(out,name+".png"),animations:"disabled"});return s;
  };
  const open=async()=>{
    await page.mouse.move(1,1);await page.evaluate(()=>window.__paletteProof.mount());await opener.click();
    await input.waitFor({state:"visible"});await page.mouse.move(1,1);
    await input.evaluate(i=>{window.__paletteProof.originalInput=i;});
    const s=await read();assert.equal(s.focus,"input");assert.equal(s.target,"Alpha 会话");assert.deepEqual(s.log.intents,[]);
  };
  const repl=mode=>page.evaluate(m=>window.__paletteProof.replace(m),mode);
  const down=()=>page.keyboard.press("ArrowDown");
  const captureEnter=async(expected)=>{
    await page.keyboard.press("Enter");const s=await read();assert.equal(s.focus,"input");
    assert.deepEqual(s.log.keys.at(-1),["Enter","input",true]);assert.deepEqual(s.log.intents,expected);
  };
  await open();await down();let s=await shot("01-selected","Beta 操作");assert.deepEqual(s.log.keys.at(-1),["ArrowDown","input",true]);
  await repl("insert");s=await shot("02-insert",green?"Beta 操作":"Alpha 会话");assert.equal(s.focus,"input");
  assert.deepEqual(s.labels,["新到的会话","Alpha 会话","Beta 操作","Gamma 会话"]);assert.deepEqual(s.log.intents,[]);
  await captureEnter([green?"fixture:beta":"fixture:alpha"]);await shot("03-insert-enter",green?"Beta 操作":"Alpha 会话");
  await open();await down();await repl("remove");s=await shot("04-removed",green?null:"Gamma 会话");
  assert.equal(s.focus,"input");assert.deepEqual(s.labels,["Alpha 会话","Gamma 会话"]);assert.deepEqual(s.log.intents,[]);
  await captureEnter(green?[]:["fixture:gamma"]);await shot("05-removed-enter",green?null:"Gamma 会话");
  await page.keyboard.press("ArrowUp");s=await shot("06-key-recover",green?"Gamma 会话":"Alpha 会话");assert.equal(s.focus,"input");
  await repl("empty");s=await shot("07-empty",null,green?null:"metre-command-option-0");assert.equal(s.empty,"没有匹配的命令");
  await open();await input.fill("Beta");s=await shot("08-filter","Beta 操作");assert.equal(s.query,"Beta");
  await repl("rename");s=await shot("09-filter-rename",null,green?null:"metre-command-option-0");assert.equal(s.query,"Beta");assert.equal(s.empty,"没有匹配的命令");
  await repl("fresh");s=await shot("10-filter-reappears",green?null:"Beta 操作");assert.deepEqual(s.labels,["Beta 操作"]);assert.deepEqual(s.log.intents,[]);
  await down();await captureEnter(["fixture:beta"]);await shot("11-filter-keyboard","Beta 操作");
  await open();
  // Match the actual visible label (with category badge separate), then assert
  // the unique real option before clicking it rather than guessing coordinates.
  const gammaRow=pal.getByRole("option").filter({hasText:"Gamma 会话"});
  assert.equal(await gammaRow.count(),1);await gammaRow.hover();s=await shot("12-pointer-hover","Gamma 会话");assert.deepEqual(s.log.intents,[]);
  await gammaRow.click();s=await shot("13-pointer-control","Gamma 会话");
  assert.deepEqual(s.log.clicks,[["Gamma 会话",1,true]]);assert.deepEqual(s.log.intents,["fixture:gamma"]);
  assert.deepEqual(await page.evaluate(()=>window.__paletteProof.leaks),[]);
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  console.log(JSON.stringify({head,browser:browser.version(),scope:"Hosted Chromium: real standalone Metre palette, synthetic session/action data only, captured intents never connected to a command handler; same focused input across passive refreshes; no gateway.",evidence,errors,blocked}));
  await context.close();
} finally {await browser.close();}
