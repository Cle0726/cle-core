// Hosted paired proof for the real diff parser and panel, entirely synthetic Git text.
import { createHash } from "node:crypto";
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
const candidate = "c125d634fd1f454ea77958a5d20f53be1d7803b4";
const src = "apps/metre-web/src/components/diff/";
const product = src+"diff-parser.ts", test=src+"diff-parser.test.ts";
const head=git("rev-parse","HEAD"), green=head===candidate;
assert.equal(process.env.GITHUB_ACTIONS,"true"); assert.equal(process.env.SHOTS_MODE,"bare");
assert.ok(green || head===stock,"unexpected checkout");
if(green){
  assert.equal(git("rev-parse",head+"^1"),stock);
  assert.deepEqual(git("diff","--name-only",stock,head).split("\n").sort(),[product,test].sort());
}
for(const [file,sha] of [[product,green?"1b193aeb93b4a017d46c7c3555d26c29a9af0bf7":"be428d67817ff903261ce87cc35632c8acf0cd23"],
  [test,green?"89989230d187b5e79d14682a7e7fadde4fad6d08":"03744392f99af1ac3578bca26a1545a1d7715bc8"],
  [src+"metre-diff-panel.ts","5c2bc33712a2701572f7aeb715c7e472b12c1f60"]]){
  assert.equal(git("rev-parse",head+":"+file),sha);
}
assert.equal(git("status","--porcelain","--untracked-files=all","--","apps/metre-web"),"");
// The workflow already loads tsx. Directly inspect the actual parser, never a rewritten comparator.
const {parseUnifiedDiff,DEFAULT_MAX_DIFF_BYTES:cap} = await import("../../apps/metre-web/src/components/diff/diff-parser.ts");
assert.equal(cap,2_000_000);
const tinyPrefix="diff --git a/a b/a\n@@ -0,0 +1,2 @@\n+中文";
const tinyInput=tinyPrefix+"\n+🙂\n";
const tinyBudget=Buffer.byteLength(tinyPrefix);
const tiny=parseUnifiedDiff(tinyInput,{maxBytes:tinyBudget});
assert.equal(tiny.truncated,true); assert.equal(tiny.files[0].additions,green?1:2);
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-diff-cap-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://diff-cap.invalid";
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
    if (req.method() === "GET" && url.origin === origin && url.pathname === "/favicon.ico") {
      await route.fulfill({status: 204, body: ""});
      return;
    }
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
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(origin + "/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900", {waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
  const app = page.locator("metre-app");
  assert.equal(await app.count(),1);
  // Keep browser fixture bytes inside the synthetic application. Only a tiny first file is ever selected.
  await app.evaluate(async el=>{
    if(!el.scenarioSnapshot || el.hasAttribute("data-live-dock-viewport")) throw Error("not isolated scenario bootstrap");
    history.replaceState(null,"","/metre/");
    el.model={sessions:[],selectedKey:null,connection:"disconnected",diffText:""};
    el.scenarioSnapshot=null; await el.updateComplete;
    const layout=el.shadowRoot.querySelector("metre-live-layout"), top=el.shadowRoot.querySelector("metre-topbar");
    if(!layout||!top) throw Error("production shell missing"); await Promise.all([layout.updateComplete,top.updateComplete]);
    if(!el.hasAttribute("data-live-dock-viewport")||layout.splitMode!=="dock"||layout.workbenchOpen||el.model.rpc) throw Error("not disconnected default dock");
  });
  const diffButton=app.locator("metre-topbar").getByRole("button",{name:"差异",exact:true});
  assert.equal(await diffButton.getAttribute("aria-pressed"),"false");
  await diffButton.evaluate(el=>el.addEventListener("click",e=>window.__capTrusted=e.isTrusted,{once:true}));
  await diffButton.click();
  const panel=app.locator('metre-live-layout .workbench-slot[slot="workbench"] > metre-diff-panel');
  await panel.waitFor({state:"visible"});
  assert.equal(await diffButton.getAttribute("aria-pressed"),"true");
  let bounds=null;
  for(const phase of ["small","unicode","partial-header","small-restored"]){
    const input=await app.evaluate(async(el,{phase,cap})=>{
      const header=n=>"diff --git a/"+n+" b/"+n+"\n@@ -0,0 +1 @@\n";
      const first=header("a-visible.txt")+"+visible control row";
      let raw=first; // Deliberately complete without a trailing LF.
      const before=first+"\n"+header("y-padding.txt")+"+";
      if(phase==="unicode") raw=before+"猫".repeat(Math.ceil((cap-before.length)/3)+2);
      if(phase==="partial-header"){
        const partial="diff --git a/z-complete.txt b/z-";
        const pad=cap-before.length-1-partial.length;
        if(pad<0) throw Error("bad size");
        raw=before+"x".repeat(pad)+"\n"+partial+"complete.txt\nnew file mode 100644\n";
      }
      const bytes=new TextEncoder().encode(raw);
      if(bytes.length>cap+100 || raw.length>cap+100) throw Error("fixture exceeded hard limit");
      el.model={...el.model,diffText:raw}; await el.updateComplete;
      return {units:raw.length,bytes:bytes.length,sha256:[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("")};
    },{phase,cap});
    const ui=await panel.evaluate(async el=>{
      const root=el.shadowRoot, tree=root.querySelector("metre-diff-tree"), view=root.querySelector("metre-diff-view");
      await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const slot=el.parentElement, app=el.getRootNode().host, layout=slot.parentElement;
      if(!window.__capTrusted||slot.assignedSlot?.name!=="workbench"||!layout.workbenchOpen||!app.hasAttribute("data-live-dock-viewport")||
         app.model.diffText!==el.diffText||app.model.rpc) throw Error("not genuine model-fed dock");
      const v=view.shadowRoot,t=tree.shadowRoot,p=el.getBoundingClientRect(),note=root.querySelector(".truncated-note");
      const renderedLength=v.textContent.length+t.textContent.length+root.textContent.length;
      if(renderedLength>60_000) throw Error("unexpected materialized padding");
      const visible=n=>{const b=n.getBoundingClientRect();return b.width>0&&b.height>0&&b.x>=p.x-1&&b.right<=p.right+1&&b.y>=p.y-1&&b.bottom<=p.bottom+1;};
      return {summary:[...root.querySelectorAll(".summary > span")].map(s=>s.textContent.trim()),note:note?.textContent.trim()??null,
        summaryVisible:visible(root.querySelector(".summary")),noteVisible:note?visible(note):false,
        rows:[...t.querySelectorAll(".file-row")].map(b=>b.title),
        selected:[...t.querySelectorAll('.file-row[aria-current="true"]')].map(b=>b.title),
        lines:[...v.querySelectorAll("tr.add .content")].map(n=>n.textContent),path:v.querySelector(".path-header")?.textContent.trim(),
        box:[p.x,p.y,p.width,p.height],renderedLength};
    });
    const isU=phase==="unicode", isH=phase==="partial-header";
    if(isU) {assert.ok(input.bytes>cap&&input.units<cap);}
    if(isH) {assert.ok(input.bytes>cap);assert.equal(input.units,input.bytes);}
    const rows=isU?["a-visible.txt","y-padding.txt"]:isH?(green?["a-visible.txt","y-padding.txt"]:["a-visible.txt","y-padding.txt","z-"]):["a-visible.txt"];
    const showNote=isH||(isU&&green);
    assert.deepEqual(ui.rows,rows); assert.ok(ui.summaryVisible);
    assert.deepEqual(ui.summary,["共 "+rows.length+" 个文件","+"+(isH||isU&&!green?2:1),"-0"]);
    assert.equal(ui.note,showNote?"差异过大，已截断显示。":null); assert.equal(ui.noteVisible,showNote);
    assert.deepEqual(ui.selected,["a-visible.txt"]);assert.deepEqual(ui.lines,["visible control row"]);assert.equal(ui.path,"a-visible.txt");
    if(!bounds)bounds=ui.box;else assert.deepEqual(ui.box,bounds,"viewport/dock moved");
    const name="diff-byte-cap-"+(green?"candidate":"stock")+"-"+phase+".png";
    const bytes=await panel.screenshot({path:path.join(out,name),animations:"disabled"});
    evidence.push({phase,input,ui,shot:name,sha256:createHash("sha256").update(bytes).digest("hex")});
  }
  assert.equal(evidence[0].sha256,evidence[3].sha256,"short control should restore byte-for-byte");
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({product:head,stock,phase:green?"candidate":"stock",browser:browser.version(),cap,
    tiny:{budget:tinyBudget,additions:tiny.files[0].additions,truncated:tiny.truncated},evidence,blocked,errors,
    scope:"exact parser plus real disconnected product dock; one short line rendered, all padding synthetic in an unselected file; no actual files/services"}));
  await context.close();
} finally {console.log("DIFF_CAP_IO "+JSON.stringify({blocked,errors}));await browser.close();}
