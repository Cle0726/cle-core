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
const stock = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const candidate = "9ae505e6ec7d78f69c969382a4fb3b5ef6872f28";
const leaf = "apps/metre-web/src/components/diff/metre-diff-view.ts";
const helper = "tools/pr-shots/k83-diff-native-hunk-range.mjs";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok([stock, candidate].includes(head), "wrong product head");
const green = head === candidate;
assert.equal(git("rev-parse", head + ":" + leaf), green
  ? "646d905fc7e875ccb08b6e54a2a6ecd543134ebb" : "64cd22222ddabc08dbe0b890368275f8e60f2090");
for (const [file, expected] of [
  ["apps/metre-web/src/components/diff/metre-diff-panel.ts", "cf4245ae5367a53cd3205efa1c947161cb2fc1e5"],
  ["apps/metre-web/src/components/metre-app-scenario.ts", "7f6f8819a3388f7ea87f4df20c4223916308fc2b"],
  ["apps/metre-web/src/components/diff/diff-parser.ts", "1b193aeb93b4a017d46c7c3555d26c29a9af0bf7"],
]) assert.equal(git("rev-parse", head + ":" + file), expected);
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
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-diff-range-"));
const buildEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: os.tmpdir(), CI: "true" };
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit", env: buildEnv });

// Only a fixed entry URL and the ordinary, locally generated Vite assets may be read.
const origin = "https://diff-range-fixture.invalid";
const mime = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff",
  ".svg": "image/svg+xml", ".png": "image/png" };
const assets = new Map();
for (const entry of readdirSync(path.join(dist, "assets"), { withFileTypes: true })) {
  if (entry.isFile() && /^[A-Za-z0-9_.-]+$/.test(entry.name) && mime[path.extname(entry.name)]) {
    assets.set("/metre/assets/" + entry.name, path.join(dist, "assets", entry.name));
  }
}
const blocked = [], errors = [], shots = [], evidence = [];
const early = "@@ -2 +2 @@\n-before first\n+after first\n";
const tail = "@@ -20 +20 @@\n-before anchor\n+keep this exact phrase here\n";
const prefix = "keep ", phrase = "this exact phrase", full = prefix + phrase + " here";
const from = prefix.length, to = from + phrase.length;
const patch = (file, hunks) => ["diff --git a/"+file+" b/"+file, "--- a/"+file, "+++ b/"+file, hunks].join("\n");
const cases = [
  ["insert", "one.txt", tail, "one.txt", early+tail],
  ["remove", "one.txt", early+tail, "one.txt", tail],
  ["other-file", "one.txt", tail, "two.txt", tail],
  ["stable", "one.txt", tail, "one.txt", tail+"\n"],
];
const mismatches = [];
const browser = await chromium.launch({ headless:true, env:buildEnv });
try {
  for (const [width,height] of [[1024,700],[1440,900]]) {
    const size=width+"x"+height;
    const entryUrl=origin+"/metre/?scenario=mw-diff-panel&theme=day&viewport="+size;
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,
      reducedMotion:"reduce",colorScheme:"light",serviceWorkers:"block",acceptDownloads:false});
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
    await context.addInitScript(() => {
      window.__denied = [];
      for (const name of ["fetch","XMLHttpRequest","WebSocket","EventSource"]) {
        Object.defineProperty(window,name,{value:function(){window.__denied.push(name);throw Error("disabled: "+name);}});
      }
      Object.defineProperty(navigator,"sendBeacon",{value:()=>{window.__denied.push("beacon");return false;}});
    });
    for (const [mode,aName,aText,bName,bText] of cases) {
      const page=await context.newPage();
      page.on("pageerror",e=>errors.push(String(e)));
      await page.goto(entryUrl,{waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
      const panel=page.locator('metre-diff-panel[data-testid="diff-panel"]');
      assert.equal(await panel.count(),1);
      const target=await panel.evaluate(async(el,{txt,full,from,to})=>{
        if(!el.diffText)throw Error("expected existing shipped diff scenario");
        el.diffText=txt;await el.updateComplete;
        const view=el.shadowRoot.querySelector("metre-diff-view");await view.updateComplete;
        const cell=[...view.shadowRoot.querySelectorAll("tr.add td.content")].find(c=>c.textContent===full);
        const text=[...cell.childNodes].find(n=>n.nodeType===Node.TEXT_NODE && n.textContent===full);
        const roots=[];
        for(let n=text;n;){const r=n.getRootNode();if(!(r instanceof ShadowRoot))break;roots.push(r);n=r.host;}
        if(roots.length<2 || !roots.includes(view.shadowRoot) || !roots.includes(el.shadowRoot))throw Error("missing actual roots");
        const pointer=[], selectionChanges=[], selected=window.getSelection();
        const root=view.shadowRoot;
        for(const type of ["mousedown","mousemove","mouseup"]){
          root.addEventListener(type,e=>{
            if(type==="mousemove" && e.buttons!==1)return;
            pointer.push({type,button:e.button,buttons:e.buttons,trusted:e.isTrusted,onTarget:e.composedPath().includes(cell)});
          },true);
        }
        document.addEventListener("selectionchange",e=>selectionChanges.push({trusted:e.isTrusted}));
        window.__proof={el,view,root,originalCell:cell,originalText:text,roots,pointer,selectionChanges};
        if(!selected || typeof selected.getComposedRanges!=="function")throw Error("browser cannot inspect composed selection");
        if(selected.toString()!=="")throw Error("unexpected initial selection");
        // These unattached collapsed ranges measure caret positions only. They are never attached to Selection.
        const measure=(offset)=>{
          const r=document.createRange();r.setStart(text,offset);r.collapse(true);
          const b=r.getBoundingClientRect(),x=b.x+0.1,y=b.top+b.height/2;
          if(b.height<=0 || x<=0 || y<=0 || x>=innerWidth || y>=innerHeight || !cell.contains(root.elementFromPoint(x,y)))
            throw Error("cannot hit-test source substring");
          return {x,y};
        };
        return {start:measure(from),end:measure(to)};
      },{txt:patch(aName,aText),full,from,to});
      const snap=()=>panel.evaluate(async(el,full)=>{
        const p=window.__proof;await el.updateComplete;await p.view.updateComplete;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(p.el!==el || el.shadowRoot.querySelector("metre-diff-view")!==p.view)throw Error("panel/view replaced");
        const current=[...p.root.querySelectorAll("tr.add td.content")].find(c=>c.textContent===full);
        if(!current)throw Error("expected target code in current preview");
        const text=[...current.childNodes].find(n=>n.nodeType===Node.TEXT_NODE && n.textContent===full);
        const selection=window.getSelection(),ranges=selection.getComposedRanges({shadowRoots:p.roots});
        const observations=ranges.map(r=>{
          // Read only the browser-selected endpoints; do not replace or adjust the live selection.
          const readBack=document.createRange();readBack.setStart(r.startContainer,r.startOffset);readBack.setEnd(r.endContainer,r.endOffset);
          return {text:readBack.toString(),begin:r.startOffset,end:r.endOffset,collapsed:r.collapsed,
            inViewRoot:r.startContainer.getRootNode()===p.root && r.endContainer.getRootNode()===p.root,
            startOriginal:r.startContainer===p.originalText,endOriginal:r.endContainer===p.originalText,
            startCurrent:r.startContainer===text,endCurrent:r.endContainer===text};
        });
        return {selected:selection.toString(),collapsed:selection.isCollapsed,count:selection.rangeCount,
          observations,sameText:text===p.originalText,originalConnected:p.originalText.isConnected,
          path:p.root.querySelector(".path-header").textContent.trim(),
          hunk:current.closest("tbody").querySelector(".hunk-header").textContent.trim(),
          visibleContent:current.textContent,hunkRows:p.root.querySelectorAll("tr.hunk-header").length,
          pointer:[...p.pointer],selectionChanges:[...p.selectionChanges],denied:[...window.__denied]};
      },full);
      // The document-level isCollapsed is logged above; Chromium can retarget it at a shadow host.
      const nativeMatch=(s)=>s.selected===phrase && s.count===1 && s.observations.length===1 &&
        s.observations[0].inViewRoot && s.observations[0].text===phrase && !s.observations[0].collapsed &&
        s.observations[0].begin===from &&
        s.observations[0].end===to && s.observations[0].startCurrent && s.observations[0].endCurrent;
      const capture=async(stage,s)=>{
        const filename=size+"-"+mode+"-"+stage+".png";
        const bytes=await page.screenshot({path:path.join(out,filename),animations:"disabled",caret:"hide"});
        assert.equal(bytes.readUInt32BE(16),width);assert.equal(bytes.readUInt32BE(20),height);
        const hash=sha256(bytes);assert.equal(sha256(readFileSync(path.join(out,filename))),hash);
        const item={filename,size:bytes.length,sha256:hash};shots.push(item);
        const sample={size,mode,stage,...s};evidence.push(sample);
        console.log("HUNK_RANGE_SHOT="+JSON.stringify(item));
        console.log("HUNK_RANGE_OBSERVATION="+JSON.stringify(sample));
      };
      // Trusted Chromium mouse drag is the sole Selection producer. No keyboard copy, clipboard, or OS calls.
      await page.mouse.move(target.start.x,target.start.y);await page.mouse.down({button:"left"});
      await page.mouse.move(target.end.x,target.end.y,{steps:12});await page.mouse.up({button:"left"});
      const before=await snap();
      await capture("before",before);
      const drag=before.pointer;
      assert.ok(drag.length>=3 && drag.every(e=>e.trusted && e.onTarget) && drag[0].type==="mousedown" &&
        drag[0].buttons===1 && drag.at(-1).type==="mouseup" && drag.at(-1).buttons===0 &&
        drag.some(e=>e.type==="mousemove" && e.buttons===1),"unproven drag");
      assert.ok(nativeMatch(before) && before.originalConnected && before.sameText &&
        before.observations[0].startOriginal && before.observations[0].endOriginal,"cannot prove precise initial native range");
      assert.equal(before.path,aName);assert.equal(before.hunkRows,mode==="remove"?2:1);assert.deepEqual(before.denied,[]);
      await panel.evaluate(async(el,diff)=>{el.diffText=diff;await el.updateComplete;},patch(bName,bText));
      const after=await snap();await capture("after",after);
      assert.equal(after.path,bName);assert.equal(after.hunkRows,mode==="insert"?2:1);assert.equal(after.visibleContent,full);assert.ok(after.hunk.startsWith("@@ -20,1 +20,1 @@"));
      assert.deepEqual(after.pointer,drag);assert.deepEqual(after.denied,[]);
      const kept=nativeMatch(after) && after.sameText && after.originalConnected &&
        after.observations[0].startOriginal && after.observations[0].endOriginal;
      let agrees;
      if(mode==="other-file") {
        agrees=green ? !after.originalConnected && after.selected==="" && !nativeMatch(after) : kept;
      } else if(mode==="stable" || green) {
        agrees=kept;
      } else {
        // A stock difference counts only if the user's actual text or composed endpoints have changed.
        // Replaced node identity alone isn't a loss when the same phrase is still selected on the new node.
        agrees=!nativeMatch(after);
      }
      if(!agrees)mismatches.push({size,mode,phase:green?"candidate":"stock",selected:after.selected,
        range:after.observations,kept});
      await page.close();
    }
    await context.close();
  }
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);assert.equal(shots.length,16);
  console.log("HUNK_RANGE_RECEIPT="+JSON.stringify({head,workflowHead,helperBlob,browser:browser.version(),
    blocked,errors,mismatches,shots,
    scope:"Native Chromium mouse selection on the real built Lit Diff panel; synthetic ASCII only. DOM coordinates measured, selection never scripted; no clipboard or OS device."}));
  assert.deepEqual(mismatches,[],"actual native selection did not substantiate every proposed comparison");
}finally{await browser.close();}
