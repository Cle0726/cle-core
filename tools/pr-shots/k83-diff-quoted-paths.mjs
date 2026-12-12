// Hosted Chromium, stock renderer. Inject only its public raw Git patch input; real pointer clicks select files.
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
const stock = "bd3054481dfb3f0e6bfdb6162796a7ace003523f";
const candidate = "6fc3716af753e409b71b2fb937f608ce393418b2";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
const file = "apps/metre-web/src/components/diff/diff-parser.ts";
assert.equal(git("rev-parse", head + ":" + file),
  green ? "be428d67817ff903261ce87cc35632c8acf0cd23" : "a990b8ac89430e07658b4e8d4f9348c4ea14a92b");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-diff-path-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://diff-fixture.invalid";
const blocked = [];
const errors = [];
const evidence = [];
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml",
  ".woff2":"font/woff2", ".woff":"font/woff", ".png":"image/png", ".ico":"image/x-icon", ".json":"application/json" };
// Exact stdout of Git 2.53 on disposable synthetic files, LF, default quotePath=true.
// First two are git diff [-- alpha.txt]; the last three are git diff --cached -M100% after git mv.
const fixture = {
  "both": {
    "bytes": 467,
    "sha256": "94a2f95ac41fc73509197c572b76284546e1ad51fcf686f718591435567aed2a",
    "data": "ZGlmZiAtLWdpdCBhL2FscGhhLnR4dCBiL2FscGhhLnR4dAppbmRleCAxYzQ3NmM2Li41NGE1MTgyIDEwMDY0NAotLS0gYS9hbHBoYS50eHQKKysrIGIvYWxwaGEudHh0CkBAIC0xICsxIEBACi1hc2NpaSBiZWZvcmUKK2FzY2lpIGFmdGVyCmRpZmYgLS1naXQgImEvZG9jcy9cMzUwXDI1N1wyNjRcMzQ2XDIzMFwyMTYgXDM0NlwyMjZcMjA3XDM0NlwyNDFcMjQzLm1kIiAiYi9kb2NzL1wzNTBcMjU3XDI2NFwzNDZcMjMwXDIxNiBcMzQ2XDIyNlwyMDdcMzQ2XDI0MVwyNDMubWQiCmluZGV4IDAzNTdhZGUuLmIzODIwNTkgMTAwNjQ0Ci0tLSAiYS9kb2NzL1wzNTBcMjU3XDI2NFwzNDZcMjMwXDIxNiBcMzQ2XDIyNlwyMDdcMzQ2XDI0MVwyNDMubWQiCQorKysgImIvZG9jcy9cMzUwXDI1N1wyNjRcMzQ2XDIzMFwyMTYgXDM0NlwyMjZcMjA3XDM0NlwyNDFcMjQzLm1kIgkKQEAgLTEgKzEgQEAKLW9sZCBkZW1vCituZXcgZGVtbwo="
  },
  "plain": {
    "bytes": 136,
    "sha256": "0705de5e6ac7eb659b09b2646d5e6eb953c0693b8462a75e0c60a27a090e0111",
    "data": "ZGlmZiAtLWdpdCBhL2FscGhhLnR4dCBiL2FscGhhLnR4dAppbmRleCAxYzQ3NmM2Li41NGE1MTgyIDEwMDY0NAotLS0gYS9hbHBoYS50eHQKKysrIGIvYWxwaGEudHh0CkBAIC0xICsxIEBACi1hc2NpaSBiZWZvcmUKK2FzY2lpIGFmdGVyCg=="
  },
  "plainRename": {
    "bytes": 91,
    "sha256": "16116b7ca79db6587b46f234073514e3317055003eb2f19e8085e3f9d5a66dbf",
    "data": "ZGlmZiAtLWdpdCBhL2Zyb20udHh0IGIvdG8udHh0CnNpbWlsYXJpdHkgaW5kZXggMTAwJQpyZW5hbWUgZnJvbSBmcm9tLnR4dApyZW5hbWUgdG8gdG8udHh0Cg=="
  },
  "toUnicode": {
    "bytes": 207,
    "sha256": "c91b34ade1c8b9cad7a4e9870972fca17df39b922ecbf7c0b07b1df8c05fbe0d",
    "data": "ZGlmZiAtLWdpdCBhL2RvY3MvZnJvbS50eHQgImIvZG9jcy9cMzUwXDI1N1wyNjRcMzQ2XDIzMFwyMTYgXDM0NlwyMjZcMjA3XDM0NlwyNDFcMjQzLm1kIgpzaW1pbGFyaXR5IGluZGV4IDEwMCUKcmVuYW1lIGZyb20gZG9jcy9mcm9tLnR4dApyZW5hbWUgdG8gImRvY3MvXDM1MFwyNTdcMjY0XDM0NlwyMzBcMjE2IFwzNDZcMjI2XDIwN1wzNDZcMjQxXDI0My5tZCIK"
  },
  "fromUnicode": {
    "bytes": 203,
    "sha256": "3cdaf0d207247b27284133d444825b2ebb8055a88a2ac65069323b8d38b7d13f",
    "data": "ZGlmZiAtLWdpdCAiYS9kb2NzL1wzNTBcMjU3XDI2NFwzNDZcMjMwXDIxNiBcMzQ2XDIyNlwyMDdcMzQ2XDI0MVwyNDMubWQiIGIvZG9jcy90by50eHQKc2ltaWxhcml0eSBpbmRleCAxMDAlCnJlbmFtZSBmcm9tICJkb2NzL1wzNTBcMjU3XDI2NFwzNDZcMjMwXDIxNiBcMzQ2XDIyNlwyMDdcMzQ2XDI0MVwyNDMubWQiCnJlbmFtZSB0byBkb2NzL3RvLnR4dAo="
  }
};
const patches = Object.fromEntries(Object.entries(fixture).map(([k,f]) => {
  const bytes=Buffer.from(f.data,"base64");
  assert.equal(bytes.length,f.bytes); assert.equal(createHash("sha256").update(bytes).digest("hex"),f.sha256);
  return [k,bytes.toString("utf8")];
}));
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

  const unicode = "docs/说明 文档.md";
  const ascii = "alpha.txt";
  const bodyPair = (before,after) => [["del",before],["add",after]];
  const asciiHunk = bodyPair("ascii before","ascii after");
  const unicodeHunk = bodyPair("old demo","new demo");
  const quotedNew = patches.both.split("\n").find(line=>line.startsWith('+++ "')).slice(1);
  const quotedOld = patches.both.split("\n").find(line=>line.startsWith('--- "')).slice(1);
  const stockContamination = [...asciiHunk,["del",quotedOld],["add",quotedNew],...unicodeHunk];
  for (const label of Object.keys(patches)) {
    const page = await context.newPage();
    page.on("pageerror", err=>errors.push(String(err)));
    await page.goto(origin+"/metre/?scenario=mw-diff-panel&theme=day&viewport=1440x900",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>Boolean(window.Pinkie?.metreWeb?.ready));
    const panel=page.locator('metre-diff-panel[data-testid="diff-panel"]');
    assert.equal(await panel.count(),1);
    await panel.waitFor({state:"visible"});
    await panel.evaluate(async(el, patch)=>{
      const tree=el.shadowRoot.querySelector("metre-diff-tree"), view=el.shadowRoot.querySelector("metre-diff-view");
      if (!tree || !view || typeof el.diffText !== "string" || !el.diffText) throw Error("missing stock scenario");
      const probe={el,tree,view,clicks:[]};
      tree.shadowRoot.addEventListener("click", e=>{
        const row=e.composedPath().find(n=>n instanceof HTMLButtonElement && n.matches("button.file-row"));
        if(row) probe.clicks.push({key:row.title,trusted:e.isTrusted});
      },true);
      window.__pathProof=probe;
      el.diffText=patch;
      await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
    },patches[label]);
    const inspect = ()=>panel.evaluate(async el=>{
      const {tree,view,clicks}=window.__pathProof;
      if(window.__pathProof.el!==el || el.shadowRoot.querySelector("metre-diff-tree")!==tree ||
         el.shadowRoot.querySelector("metre-diff-view")!==view) throw Error("replaced diff surface");
      await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
      const p=el.shadowRoot,t=tree.shadowRoot,v=view.shadowRoot;
      const texts=(root,sel)=>Array.from(root.querySelectorAll(sel),n=>n.textContent.trim());
      return {summary:texts(p,".summary>span"), rows:Array.from(t.querySelectorAll("button.file-row"),r=>({
          key:r.title, leaf:r.querySelector(".name").textContent.trim(), selected:r.getAttribute("aria-current")==="true",
          stats:texts(r,".stat>span"), badges:texts(r,".badge"), role:r.getAttribute("role"),
          visible:r.getBoundingClientRect().width>0 && r.getBoundingClientRect().height>0
        })), path:texts(v,".path-header>span"), hunkCount:v.querySelectorAll("tr.hunk-header").length,
        // Do not trim content: the Git trailing tab on the corrupted stock metadata row matters.
        lines:Array.from(v.querySelectorAll("tr.add,tr.del,tr.context"),r=>[r.className,r.querySelector(".content").textContent]),
        empty:texts(v,".empty"), rename:texts(v,".rename-note"), clicks:[...clicks]};
    });
    async function observe(stage) {
      const state=await inspect();
      assert.ok(state.rows.every(r=>r.visible && r.role==="treeitem"),"actual visible file buttons");
      assert.equal(state.rows.filter(r=>r.selected).length,state.rows.length?1:0);
      evidence.push({label,stage,...state}); return state;
    }
    const select=async key=>{
      const row=panel.locator('button.file-row[title="'+key+'"]');
      assert.equal(await row.count(),1);
      const prior=(await inspect()).clicks.length;
      await row.click();
      const state=await observe("pointer-"+key);
      assert.equal(state.clicks.length,prior+1);
      assert.deepEqual(state.clicks.at(-1),{key,trusted:true});
      assert.equal(state.rows.find(r=>r.selected)?.key,key);
      return state;
    };
    const capture=(name)=>page.screenshot({path:path.join(out,name+".png"),animations:"disabled"});
    const rowState=(s,key,plus,minus,badges)=>{
      const row=s.rows.find(r=>r.key===key); assert.ok(row,key);
      assert.equal(row.leaf,key.split("/").at(-1)); assert.deepEqual(row.stats,[plus,minus]); assert.deepEqual(row.badges,badges);
    };
    const view=(state,key,lines,hunks)=>{
      assert.deepEqual(state.path,[key]); assert.deepEqual(state.lines,lines);
      assert.equal(state.hunkCount,hunks); assert.deepEqual(state.empty,[]); assert.deepEqual(state.rename,[]);
    };
    const initial=await observe("mounted");
    if(label==="both" || label==="plain"){
      const mixed=label==="both";
      const two=mixed && green;
      const count=two?2:1, delta=mixed?(green?2:3):1;
      assert.deepEqual(initial.summary,["共 "+count+" 个文件","+"+delta,"-"+delta]);
      assert.deepEqual(initial.rows.map(r=>r.key).sort(),two?[ascii,unicode].sort():[ascii]);
      rowState(initial,ascii,mixed && !green?"+3":"+1",mixed && !green?"-3":"-1",[]);
      if (two) rowState(initial,unicode,"+1","-1",[]);
      const a=await select(ascii);
      view(a,ascii,mixed && !green?stockContamination:asciiHunk,mixed && !green?2:1);
      await capture(label+"-ascii");
      if(two) {
        const u=await select(unicode); view(u,unicode,unicodeHunk,1); await capture("both-unicode");
        const back=await select(ascii); view(back,ascii,asciiHunk,1); await capture("both-return-ascii");
      } else if(mixed) {
        assert.equal(await panel.locator('button.file-row[title="'+unicode+'"]').count(),0);
        await capture("both-no-unicode-row");
      }
    } else {
      const [from,to] = label==="plainRename"?["from.txt","to.txt"]:label==="toUnicode"?["docs/from.txt",unicode]:[unicode,"docs/to.txt"];
      if(label==="plainRename" || green) {
        assert.deepEqual(initial.summary,["共 1 个文件","+0","-0"]);
        assert.deepEqual(initial.rows.map(r=>r.key),[to]);
        rowState(initial,to,"+0","-0",["改名"]);
        const selected=await select(to);
        assert.deepEqual(selected.path,[from,"→",to]); assert.deepEqual(selected.lines,[]);
        assert.equal(selected.hunkCount,0); assert.deepEqual(selected.rename,["纯改名，无内容改动。"]); assert.deepEqual(selected.empty,[]);
      } else {
        assert.deepEqual(initial.summary,["共 0 个文件","+0","-0"]); assert.deepEqual(initial.rows,[]);
        assert.deepEqual(initial.path,[]); assert.deepEqual(initial.lines,[]); assert.equal(initial.hunkCount,0);
        assert.deepEqual(initial.empty,["选一个文件查看差异"]); assert.deepEqual(initial.rename,[]);
      }
      await capture(label);
    }
    await page.close();
  }
  assert.deepEqual(blocked,[]); assert.deepEqual(errors,[]);
  console.log(JSON.stringify({head,scope:"Built Metre diff scenario, public patch input, real Chromium file buttons; no provider or live Git data",
    fixtureHashes:Object.fromEntries(Object.entries(fixture).map(([k,v])=>[k,v.sha256])),browser:browser.version(),blocked,errors,evidence}));
  await context.close();
} finally { await browser.close(); }
