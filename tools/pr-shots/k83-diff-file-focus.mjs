// Hosted only. Real diff renderer, in-memory ASCII-only patch refresh, trusted Tab and Enter/Space.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "f650e30065993a103cb9f99e489bf1eedd9ffd66";
const candidate = "eb454c7fe6d1c2f45662ad580913434aca932b1f";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/diff/metre-diff-tree.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "a3f2ac4c09acc0b77c130377952c1397c4f8ecd5" : "4eba6a97a5077a3bc97a9203ea9dcf7bd8f899bf");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-diff-roster-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://diff-roster-fixture.invalid";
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

  const patch=names=>names.map(key=>["diff --git a/"+key+" b/"+key,"--- a/"+key,"+++ b/"+key,
    "@@ -1 +1 @@","-"+key+": before","+"+key+": after",""].join("\n")).join("");
  for (const label of ["root-insert","nested-insert","removed","unchanged"]) {
    const removing=label==="removed", unchanged=label==="unchanged", prefix=label==="nested-insert"?"src/":"";
    const [a,b,c,d]=["a.txt","b.txt","c.txt","d.txt"].map(x=>prefix+x);
    const initial=removing?[a,b,d]:[b,c];
    const after=removing?[a,c,d]:unchanged?initial:[a,b,c];
    const anchor=removing?a:b, target=removing?b:c;
    const page=await context.newPage();
    page.on("pageerror",err=>errors.push(String(err)));
    await page.goto(origin+"/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
    const panel=page.locator('metre-diff-panel[data-testid="diff-panel"]');
    assert.equal(await panel.count(),1);
    await panel.waitFor({state:"visible"});
    await panel.evaluate(async(el,text)=>{
      const tree=el.shadowRoot.querySelector("metre-diff-tree"), view=el.shadowRoot.querySelector("metre-diff-view");
      if (!tree || !view || !el.diffText) throw Error("missing built-in diff scenario");
      const p={el,tree,view,original:null,clicks:[],keys:[]};window.__diffRowProof=p;
      const file=e=>e.composedPath().find(n=>n instanceof HTMLButtonElement && n.matches("button.file-row"));
      tree.shadowRoot.addEventListener("keydown",e=>{
        const r=file(e);if(r) p.keys.push({title:r.title,key:e.key,trusted:e.isTrusted});
      },true);
      tree.shadowRoot.addEventListener("click",e=>{
        const r=file(e);if(r) p.clicks.push({title:r.title,detail:e.detail,trusted:e.isTrusted});
      },true);
      el.diffText=text; await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
    },patch(initial));
    const inspect=()=>panel.evaluate(async el=>{
      const {tree,view,original,clicks,keys}=window.__diffRowProof;
      await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
      if(window.__diffRowProof.el!==el || tree!==el.shadowRoot.querySelector("metre-diff-tree") ||
         view!==el.shadowRoot.querySelector("metre-diff-view")) throw Error("replaced diff panel");
      const current=tree.shadowRoot.activeElement;
      const rows=Array.from(tree.shadowRoot.querySelectorAll("button.file-row"));
      return {active:current?.title??null,originalConnected:original?.isConnected??null,
        sameButton:original!==null && current===original,rows:rows.map(r=>r.title),
        selected:rows.filter(r=>r.getAttribute("aria-current")==="true").map(r=>r.title),
        header:view.shadowRoot.querySelector(".path-header")?.textContent.trim(),
        changed:Array.from(view.shadowRoot.querySelectorAll("tr.del .content,tr.add .content"),n=>n.textContent),
        clicks:[...clicks],keys:[...keys]};
    });
    const observe=async(stage,expectedRows,active,chosen)=>{
      const s=await inspect();
      assert.deepEqual(s.rows,expectedRows,label+" "+stage+" rows");
      assert.equal(s.active,active,label+" "+stage+" focus"); assert.deepEqual(s.selected,[chosen]);
      assert.equal(s.header,chosen); assert.deepEqual(s.changed,[chosen+": before",chosen+": after"]);
      assert.ok(s.clicks.every(ev=>ev.trusted)); assert.ok(s.keys.every(ev=>ev.trusted));
      evidence.push({label,stage,...s});return s;
    };
    const capture=name=>page.screenshot({path:path.join(out,label+"-"+name+".png"),animations:"disabled"});
    // Enter the file tree with a genuine pointer click, then reach the target by the real tab order.
    await panel.locator('button.file-row[title="'+anchor+'"]').click();
    await page.mouse.move(1400,850);
    let state=await observe("pointer-anchor",initial,anchor,anchor);
    assert.deepEqual(state.clicks,[{title:anchor,detail:1,trusted:true}]);
    await page.keyboard.press("Tab");
    state=await observe("tab-to-target",initial,target,anchor);
    assert.deepEqual(state.keys.at(-1),{title:anchor,key:"Tab",trusted:true});
    await page.keyboard.press("Enter");
    state=await observe("activate-original",initial,target,target);
    assert.equal(state.clicks.length,2);assert.deepEqual(state.clicks.at(-1),{title:target,detail:0,trusted:true});
    assert.deepEqual(state.keys.at(-1),{title:target,key:"Enter",trusted:true});
    await capture("before");
    const next=unchanged?patch(after)+"\n":patch(after); // same paths/content in the unchanged control, new input bytes
    await panel.evaluate(async(el,txt)=>{
      const p=window.__diffRowProof;p.original=p.tree.shadowRoot.activeElement;
      if(!p.original?.matches("button.file-row")) throw Error("pre-update target is not focused");
      el.diffText=txt;await el.updateComplete; await Promise.all([p.tree.updateComplete,p.view.updateComplete]);
    },next);
    const active=unchanged?target:removing?(green?null:c):(green?target:b);
    const defaultSelection=removing?a:target;
    const refreshed=await observe("refresh",after,active,defaultSelection);
    assert.equal(refreshed.originalConnected,!(green && removing));
    assert.equal(refreshed.sameButton,!(green && removing)); // stock recycles its connected button for another path
    assert.deepEqual(refreshed.clicks,state.clicks);
    await capture("refresh");
    const physical=unchanged?"Space":"Enter", key=unchanged?" ":"Enter";
    await page.keyboard.press(physical);
    const chosen=active??defaultSelection;
    const final=await observe("activation-after-refresh",after,active,chosen);
    if(active===null) {
      assert.deepEqual(final.clicks,refreshed.clicks);assert.deepEqual(final.keys,refreshed.keys);
    } else {
      assert.equal(final.clicks.length,refreshed.clicks.length+1);
      assert.deepEqual(final.clicks.at(-1),{title:active,detail:0,trusted:true});
      assert.equal(final.keys.length,refreshed.keys.length+1);
      assert.deepEqual(final.keys.at(-1),{title:active,key,trusted:true});
    }
    await capture("after");await page.close();
  }
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({head,scope:"Chromium trusted input on the built diff tree; synthetic ASCII patches; no gateway or live repository data",
    browser:browser.version(),blocked,errors,evidence}));
  await context.close();
} finally {await browser.close();}
