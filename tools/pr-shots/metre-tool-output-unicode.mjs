#!/usr/bin/env node
// Hosted-only production tool-call truncation probe. Synthetic data, no real gateway or clipboard.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-tool-output-unicode.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "7836189ec43f7062144e860f47a0b47e6eb9d7d9";
const candidate = "5ee6d55baecd75148380d312bd9a361f45236b53";
const tree = "b1bfa49721b082b99dfe4a6e24b2d414cb6b20ba";
const product = {
  "apps/metre-web/src/components/tool-cards/tool-card-state.ts": "b11320598bbafa0fdb169c547a5062c34c8bcf3d",
  "apps/metre-web/src/components/tool-cards/tool-card-state.test.ts": "5e6d4c3ea90053abe9f2d96ffa8588a9471c9c7f",
};
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"));
for (const v of [candidate, tree, ...Object.values(product)]) assert.match(v, /^[0-9a-f]{40}$/);
const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(dispatch.inputs?.script, script);
const appPin = dispatch.inputs.sha, helper = process.env.GITHUB_SHA;
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
assert.ok(appPin === baseline || appPin === candidate);
const phase = appPin === baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
assert.equal(git("rev-parse","HEAD"),appPin);
assert.equal(git("rev-parse",baseline+"^{tree}"),"19307a83de935152b03b2b49c50727e4f3927114");
assert.equal(git("rev-list","--parents","-n","1",helper), [helper,baseline].join(" "));
assert.equal(git("diff","--no-renames","--name-only",baseline,helper),script);
const helperBlob = git("rev-parse",helper+":"+script);
assert.equal(git("hash-object","--no-filters",script),helperBlob);
assert.equal(git("rev-parse",appPin+":.github/workflows/pr-shots.yml"),"b253e7f045362eb642041dd27b5e2374ef8cfe12");
assert.equal(git("status","--porcelain","--untracked-files=all","--","apps/metre-web","pnpm-lock.yaml"),"");
if (phase === "candidate") {
  assert.equal(git("rev-list","--parents","-n","1",candidate), [candidate,"849fcea65e5f0b35760e9f1e69e3cebb2c21c2bd",baseline].join(" "));
  assert.equal(git("rev-parse",candidate+"^{tree}"),tree);
  assert.deepEqual(git("diff","--name-only","--no-renames",baseline,candidate).split("\n").sort(),Object.keys(product).sort());
  for(const [file,blob] of Object.entries(product)) assert.equal(git("ls-tree",candidate,"--",file),"100644 blob "+blob+"\t"+file);
}
const outIndex = process.argv.indexOf("--out");
assert.ok(outIndex === -1 || process.argv[outIndex + 1], "missing output directory");
const out = path.resolve(outIndex === -1 ? "pr-shots" : process.argv[outIndex + 1]);
fs.mkdirSync(out, { recursive: true });

const dist = path.join(root, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: path.join(root, "apps", "metre-web"),
    stdio: "inherit",
  },
);
assert.ok(fs.existsSync(path.join(dist, "index.html")));
const origin = "http://127.0.0.1:48295";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const fixed = phase === "candidate";
const records = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [820, 1440]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: "light",
      locale: "zh-CN", reducedMotion: "reduce", serviceWorkers: "block", permissions: [],
      acceptDownloads: false,
    });
    try {
      const blocked = [], sockets = [], errors = [], writes = [];
      await ctx.route("**/*", async (r) => {
        const req = r.request(), u = new URL(req.url());
        if (req.method() === "GET" && u.origin === origin && u.pathname.startsWith("/metre/")) {
          const f = path.resolve(dist, decodeURIComponent(u.pathname.slice(7)) || "index.html");
          const ext = path.extname(f);
          if (f.startsWith(dist + path.sep) && Object.hasOwn(mime, ext) &&
              fs.existsSync(f) && fs.statSync(f).isFile() &&
              fs.realpathSync(f).startsWith(fs.realpathSync(dist) + path.sep)) {
            await r.fulfill({ path: f, contentType: mime[ext] }); return;
          }
        }
        if (req.method() === "GET" && u.origin === origin && u.pathname === "/favicon.ico") {
          await r.fulfill({ status: 204 }); return;
        }
        blocked.push({ method: req.method(), path: u.pathname });
        await r.abort("blockedbyclient");
      });
      await ctx.routeWebSocket("**", async (ws) => {
        sockets.push("attempt"); await ws.close({ code: 1008, reason: "no gateway" });
      });
      await ctx.addInitScript(() => {
        const p = window.__unicodeCardProof = { denied: [], inputs: [], outputs: [] };
        const nope = kind => () => {p.denied.push(kind); throw Error("disabled in offline display proof");};
        Object.defineProperty(Navigator.prototype,"clipboard",{value:Object.freeze({writeText:nope("clipboard write"),readText:nope("clipboard read"),read:nope("clipboard read"),write:nope("clipboard write")}),configurable:false});
        Object.defineProperty(Document.prototype,"execCommand",{value:nope("execCommand")});
      });
      const page = await ctx.newPage();
      page.on("pageerror",e=>errors.push(String(e)));
      page.on("console",m=>{if(m.type()==="error") errors.push(m.text());});
      page.on("download",()=>writes.push("download"));
      await page.goto(origin+"/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(()=>window.Pinkie?.metreWeb?.ready);
      await page.evaluate(async () => {
        const old = document.querySelector("metre-app");
        if (!old?.scenarioSnapshot) throw Error("missing offline bootstrap");
        old.remove(); history.replaceState(null,"","/metre/");
        const p=window.__unicodeCardProof,key="agent:fixture:unicode";
        const host=document.createElement("metre-app");
        host.model={sessions:[{key,label:"合成对话"}],selectedKey:key,connection:"disconnected"};
        document.body.append(host); await host.updateComplete;
        if (!host.shadowRoot.querySelector(".live-shell") || host.scenarioSnapshot || host.model.rpc) throw Error("not ordinary offline shell");
        const target=host.shadowRoot.querySelector("metre-timeline");
        if (!target || target.sessionKey!==key) throw Error("timeline ownership");
        const prefix=n=>{
          const line="fixture line: ".padEnd(56,".")+"\n", space=n-5;
          return line.repeat(Math.floor(space/line.length))+".".repeat(space%line.length)+"\nEND>";
        };
        const rocket=String.fromCodePoint(0x1f680);
        const bound=prefix(19999), fit=prefix(19998)+rocket;
        p.cases=[
          {step:"split",input:bound+rocket+"TAIL",stock:bound+rocket[0],fixed:bound,trunc:true},
          {step:"pair-fits-at-cut",input:fit+"TAIL",stock:fit,fixed:fit,trunc:true},
          {step:"emoji-exact-fit",input:fit,stock:fit,fixed:fit,trunc:false},
          {step:"ascii-exact-fit",input:bound+"X",stock:bound+"X",fixed:bound+"X",trunc:false},
          {step:"ascii-long",input:bound+"XYZ",stock:bound+"X",fixed:bound+"X",trunc:true},
        ];
        if (bound.length!==19999 || fit.length!==20000 || p.cases.some(c=>c.input.split("\n").length>500 || !c.input.isWellFormed())) throw Error("fixture invalid");
        target.items=p.cases.map(({input,step},i)=>{
          const id="offline-unicode-"+step,sequence=i+1,kind="tool_call";
          return {type:"event",threadId:key,id,sequence,kind,envelope:{threadId:key,sequence,kind,payload:{name:"fixture-display",status:"completed",stdout:input}}};
        });
        await target.updateComplete;
        p.rows=Array.from(target.shadowRoot.querySelectorAll("metre-turn-item"));
        if(p.rows.length!==p.cases.length) throw Error("missing turn rows");
        p.cards=[];
        for(const [i,row] of p.rows.entries()){
          await row.updateComplete;
          const card=row.shadowRoot.querySelector("metre-tool-card");
          if(!card || row.item.kind!=="tool_call" || card.id!==row.item.id || card.payload.stdout!==p.cases[i].input) throw Error("wrong renderer");
          await card.updateComplete;
          const button=card.shadowRoot.querySelector("button.header");
          if(button.getAttribute("aria-expanded")!=="false" || card.shadowRoot.querySelector("pre")) throw Error("not collapsed");
          button.addEventListener("click", e=>{if(!e.isTrusted || e.detail!==1) throw Error("not actual pointer");p.inputs.push(i);},{capture:true});
          p.cards.push(card);
        }
      });
      const cards=page.locator("metre-app metre-timeline metre-turn-item metre-tool-card");
      assert.equal(await cards.count(),5);
      for(let i=0;i<5;i++){
        const card=cards.nth(i), button=card.locator("button.header"), pre=card.locator("pre");
        await button.click();
        await pre.waitFor({state:"visible"});await pre.scrollIntoViewIfNeeded();
        const observe=()=>page.evaluate(async ({i,fixed})=>{
          const p=window.__unicodeCardProof,c=p.cases[i],card=p.cards[i];
          await card.updateComplete;
          const header=card.shadowRoot.querySelector(".header"),pre=card.shadowRoot.querySelector(".body pre");
          if(!pre||!pre.isConnected||!card.isConnected||p.rows[i].shadowRoot.querySelector("metre-tool-card")!==card||
            header.getAttribute("aria-expanded")!=="true"||pre.parentElement.id!==header.getAttribute("aria-controls"))throw Error("panel ownership mismatch");
          const expected=fixed?c.fixed:c.stock, text=pre.textContent;
          if(text!==expected) throw Error("rendered DOM string differs in "+c.step+"; len "+text.length+" end "+text.charCodeAt(text.length-1));
          const note=card.shadowRoot.querySelector(".body .truncated-note")?.textContent?.trim() ?? null;
          if(c.trunc ? note!==("输出已截断（原始 "+c.input.split("\n").length+" 行 / "+c.input.length+" 字符）") : note!==null) throw Error("truncation metadata mismatch: "+note);
          // Check that the real final character is in the pre's visible scrolled area, not just in an off-screen text node.
          pre.scrollTop=pre.scrollHeight;
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          const node=Array.from(pre.childNodes).find(n=>n.nodeType===Node.TEXT_NODE && n.nodeValue===text);
          if(!node) throw Error("not a single rendered output text node");
          const range=document.createRange();range.setStart(node,Math.max(0,text.length-(text.endsWith(String.fromCodePoint(0x1f680))?2:1)));range.setEnd(node,text.length);
          const r=range.getBoundingClientRect(),box=pre.getBoundingClientRect();
          if(pre.scrollHeight<=pre.clientHeight || pre.scrollHeight-pre.clientHeight-pre.scrollTop>1.01 || r.height<=0 || r.width<=0 ||
            r.left<box.left-1 || r.right>box.right+1 || r.top<box.top || r.bottom>box.bottom+1)throw Error("tail not visible");
          const units=Array.from({length:Math.min(7,text.length)},(_,j)=>text.charCodeAt(text.length-7+j));
          const points=Array.from(text.slice(-8),ch=>ch.codePointAt(0));
          return {step:c.step,len:text.length,wellFormed:text.isWellFormed(),units,points,note,originalLength:c.input.length,originalLines:c.input.split("\n").length,
            preWidth:Math.round(box.width),preHeight:Math.round(box.height),tailOffsetY:Math.round(r.top-box.top)};
        },{i,fixed});
        const before=await observe();
        assert.equal(before.wellFormed,fixed||i!==0);
        if(i===0) assert.equal(before.units.at(-1),fixed?62:0xd83d);
        const png=width+"-"+before.step+".png",file=path.join(out,png);
        await pre.screenshot({path:file,animations:"disabled"});
        assert.deepEqual(await observe(),before);
        records.push({width,...before,png,sha256:createHash("sha256").update(fs.readFileSync(file)).digest("hex")});
        await button.click();await pre.waitFor({state:"detached"});
        assert.equal(await button.getAttribute("aria-expanded"),"false");
      }
      const audit=await page.evaluate(()=>({inputs:window.__unicodeCardProof.inputs,denied:window.__unicodeCardProof.denied}));
      assert.deepEqual(audit.inputs,[0,0,1,1,2,2,3,3,4,4]);
      assert.deepEqual([audit.denied,blocked,sockets,errors,writes],[[],[],[],[],[]]);
      records.push({width,audit,blocked,sockets,errors,downloads:writes});
    } finally { await ctx.close(); }
  }
  const receipt={app:appPin,helper,helperBlob,phase,chromium:browser.version(),records,scope:"Synthetic tool_call via ordinary offline timeline and trusted pointer; no gateway, native clipboard or actual command."};
  fs.writeFileSync(path.join(out,"tool-output-unicode-proof.json"),JSON.stringify(receipt,null,2));
  console.log("TOOL_UNICODE_RECEIPT="+JSON.stringify(receipt));
} finally { await browser.close(); }
