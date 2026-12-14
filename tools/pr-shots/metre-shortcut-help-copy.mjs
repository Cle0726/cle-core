#!/usr/bin/env node
// Hosted-only: exercise the live shortcut-help panel in an offline, synthetic shell.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const BASE = "97ebf176c238a772eaf176ab1ba05509be239b7b";
const FIX = "a55a8d20b303f2909273afd9b8b076edbe4c6074";
const SCRIPT = "tools/pr-shots/metre-shortcut-help-copy.mjs";
const WORKFLOW = ".github/workflows/pr-shots.yml";
const WORKFLOW_BLOB = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const APP = "apps/metre-web";
const ENTRY = APP + "/src/components/metre-app.ts";
const HELP = APP + "/src/components/shortcuts-help/metre-shortcuts-help.ts";
const FILE = APP + "/src/components/search/shortcut-cheat-sheet.ts";
const TEST = FILE.replace(/\.ts$/, ".test.ts");
const PINS = new Map([
  [BASE, ["b1bfa49721b082b99dfe4a6e24b2d414cb6b20ba", "12fd19375ac16f2bfdadc883750e0728dedcd08f", "29ab255a6c20a6a54dda092be364f38deec866f3", "ce7c158f77ca052407b1966dbbe68a7f6a2d53e9"]],
  [FIX, ["8ab6426f6431fb41413dc381ae814a93c9e4ebff", "b5ebbb3b2a9d71f8edb4d1f8b17467a22fbef0d5", "57a75faa8998a66d59b68d2b3545838f13030afb", "c3be720cd87c7751252c1e0b8ce8eafeaa058ff5"]],
]);
const COMMON = [
  [ENTRY, "d2bd1cd9cbe1efa9d7544342e56999293881a29d"],
  [HELP, "a1cba70a9f2b39cffb304fed6e40ccedc66dc2ad"],
  ["pnpm-lock.yaml", "bf3b9ff2ceccbdd1b29a58b0d30b6439694b3ae9"],
];
const here = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(here), "../..");
const git = (...args) => execFileSync("git", args, {cwd:repo, encoding:"utf8"});
const rev = spec => git("rev-parse", "--verify", spec).trim();
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const origin = "http://127.0.0.1:18137";
const out = path.join(repo, "shots");

function provenance() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.RUNNER_OS, "Linux");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const head = rev("HEAD"), helper = process.env.GITHUB_SHA;
  assert(PINS.has(head) && event.inputs.sha === head && event.inputs.mode === "bare" && event.inputs.script === SCRIPT);
  assert.match(helper ?? "", /^[a-f0-9]{40}$/);
  assert.equal(rev(helper + ":" + WORKFLOW), WORKFLOW_BLOB);
  assert.equal(rev(head + ":" + WORKFLOW), WORKFLOW_BLOB);
  assert.equal(git("rev-list", "--parents", "-n", "1", helper).trim(), helper + " " + BASE);
  assert.equal(git("diff", "--no-renames", "--name-only", BASE, helper).trim(), SCRIPT);
  const helperBlob = rev(helper + ":" + SCRIPT);
  assert.equal(git("hash-object", "--no-filters", SCRIPT).trim(), helperBlob);
  assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", APP, "pnpm-lock.yaml").trim(), "");
  if (head === FIX) {
    assert.equal(git("rev-list", "--parents", "-n", "1", head).trim(), head + " b8b57982b1aa55aef8896da6e77fe21fd5459aee " + BASE);
    assert.deepEqual(git("diff", "--name-only", "--no-renames", BASE, head).trim().split("\n").sort(), [FILE, TEST].sort());
  }
  for (const ref of new Set([BASE, head])) {
    const [tree, appTree, src, test] = PINS.get(ref);
    assert.equal(rev(ref + "^{tree}"), tree);
    assert.equal(rev(ref + ":" + APP), appTree);
    for (const [file, id] of [[FILE,src], [TEST,test], ...COMMON]) {
      assert.equal(rev(ref + ":" + file), id);
      if (ref === head) assert.equal(git("hash-object", "--no-filters", file).trim(), id);
    }
  }
  assert.match(process.env.GITHUB_RUN_ID ?? "", /^\d+$/);
  return {head, helper, helperBlob, helperSHA256:hash(fs.readFileSync(here)), workflow:WORKFLOW_BLOB, pins:PINS.get(head), runId:process.env.GITHUB_RUN_ID};
}

async function bundle() {
  const {build} = await import("esbuild");
  const result = await build({
    absWorkingDir:repo, entryPoints:[ENTRY], bundle:true, write:false, format:"iife", platform:"browser",
    conditions:["browser","production"], define:{"process.env.NODE_ENV":'"production"'}, loader:{".css":"text"},
    target:"es2022", tsconfig:APP+"/tsconfig.json", sourcemap:false, logLevel:"silent", metafile:true,
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert([ENTRY,HELP,FILE,APP+"/src/a11y/shortcut-router.ts"].every(file=>inputs.includes(file)));
  assert(!inputs.includes(APP+"/src/main.ts"));
  assert(inputs.every(file=>file.startsWith(APP+"/")||file.includes("node_modules/")));
  assert.equal(result.outputFiles.length,1);
  const bytes=result.outputFiles[0].contents;
  console.log("HELP_COPY_BUNDLE",JSON.stringify({sha256:hash(bytes),bytes:bytes.length,inputCount:inputs.length}));
  return result.outputFiles[0].text;
}

function expectedLabels(fixed) {
  return [
    ["导航", ["打开命令面板", "新建会话", "在会话中查找", "跳过隐藏行，切到第 N 个可见会话", "切到下一个会话", "切到上一个会话", "切换主侧栏显示"]],
    ["输入与发送", ["按发送偏好发送或换行（运行中入队）", "在跑时停本轮；空闲且有字时连按两次清空输入框"]],
    ["帮助", fixed ? ["非输入态下打开快捷键一览", "打开快捷键一览（输入时也可用）"] : ["非输入态下打开/关闭本快捷键一览", "任意态打开/关闭本快捷键一览"]],
    ["关闭与取消", ["关闭当前最顶层浮层/弹窗，焦点归还触发锚点"]],
  ];
}

const styles = ["tokens","app-surface","layout-shell","motion","theme-accessibility"].map(f=>fs.readFileSync(path.join(repo,APP,"src/styles",f+".css"),"utf8")).join("\n");
const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>快捷键一览</title><style>' +
  styles + '</style></head><body><metre-app></metre-app><script src="/metre-app.js"></script></body></html>';

async function runCase(browser, receipt, code, width) {
  const context = await browser.newContext({
    viewport:{width,height:900}, deviceScaleFactor:1, colorScheme:"light", locale:"zh-CN", reducedMotion:"reduce",
    serviceWorkers:"block", acceptDownloads:false, permissions:[],
  });
  context.setDefaultTimeout(8000);
  try {
    const loads=[], blocked=[], errors=[], socket=[], downloads=[];
    const allowed=new Map([[origin+"/metre/",["text/html; charset=utf-8",html]],[origin+"/metre-app.js",["application/javascript; charset=utf-8",code]]]);
    await context.routeWebSocket(/.*/, ws=>{socket.push("attempt");return ws.close({code:1008,reason:"offline test"});});
    await context.route("**/*", async route=>{
      const req=route.request(), val=allowed.get(req.url());
      if(req.method()!=="GET"||!val){blocked.push([req.method(),req.url()]);return route.abort();}
      loads.push(req.url());
      return route.fulfill({status:200,contentType:val[0],body:val[1],
        headers:{"Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'"}});
    });
    await context.addInitScript(()=>{
      const trace=window.helpCopyTrace={keys:[],inputs:[],actions:[],csp:[],clipboard:[]};
      const deny=name=>()=>{trace.clipboard.push(name);throw Error("clipboard disabled");};
      Object.defineProperty(Navigator.prototype,"clipboard",{value:Object.freeze({read:deny("read"),readText:deny("readText"),write:deny("write"),writeText:deny("writeText")}),configurable:false});
      Object.defineProperty(Document.prototype,"execCommand",{value:deny("execCommand")});
      window.addEventListener("keydown",e=>trace.keys.push([e.key,e.isTrusted,e.ctrlKey,e.composedPath()[0]?.localName??null]),true);
      window.addEventListener("input",e=>trace.inputs.push([e.composedPath()[0]?.value??null,e.isTrusted]),true);
      for(const name of ["submit","metre-composer-submit","metre-send-message","metre-abort-turn","metre-new-session","metre-session-jump","metre-submit","metre-compare-start","metre-compare-abort","metre-compare-reset","metre-topbar-pane-select","metre-topbar-settings","metre-topbar-notifications","ask-answer","ask-skip"]) {
        window.addEventListener(name,()=>trace.actions.push(name),true);
      }
      window.addEventListener("securitypolicyviolation",e=>trace.csp.push(e.violatedDirective));
    });
    const page=await context.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    page.on("download",()=>downloads.push("download"));
    await page.goto(origin+"/metre/",{waitUntil:"load"});
    const app=page.locator("metre-app");
    const help=app.locator("metre-shortcuts-help");
    const panel=help.getByRole("dialog",{name:"快捷键一览",exact:true});
    await app.locator("metre-live-layout").waitFor({state:"attached"});
    assert(await app.evaluate(el=>el.scenarioSnapshot===null && el.model.selectedKey===null && el.model.sessions.length===0 && !el.model.rpc));
    assert.equal(await help.count(),0);
    const results=[];
    const composer=app.locator("metre-composer-bar").getByRole("textbox",{name:"消息输入框"});
    for(const [name,key] of [["question","?"],["control-slash","Control+Slash"]]) {
      if(name==="control-slash") {
        // Enable the real input using only the synthetic host state, never an RPC or socket.
        await app.evaluate(async el=>{el.model={sessions:[],selectedKey:null,connection:"connected"};await el.updateComplete;});
        assert(await app.evaluate(el=>!el.model.rpc&&el.model.selectedKey===null));
        assert.equal(await composer.inputValue(),"");
        await composer.focus();
        await page.keyboard.press("?");
        assert.equal(await composer.inputValue(),"?");
        assert.equal(await help.count(),0);
      }
      await page.keyboard.press(key);
      await panel.waitFor({state:"visible"});
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
      const same=await help.elementHandle();
      const labels=await panel.locator(".group").evaluateAll(groups=>groups.map(group=>[
        group.querySelector("h3").textContent,
        [...group.querySelectorAll(".description")].map(e=>e.textContent),
      ]));
      assert.deepEqual(labels,expectedLabels(receipt.head===FIX));
      const keys=await panel.locator(".group").nth(2).locator(".entry").evaluateAll(entries=>entries.map(entry=>[...entry.querySelectorAll("kbd")].map(key=>key.textContent)));
      assert.deepEqual(keys,[["?"],["Ctrl","/"]]);
      const escaped=await panel.locator(".group").last().locator("kbd").allTextContents();
      assert.deepEqual(escaped,["Esc"]);
      const title=await panel.locator("h2").textContent(), closeLabel=await panel.getByRole("button",{name:"关闭",exact:true}).textContent();
      assert.equal(title,"快捷键一览");assert.equal(closeLabel.trim(),"关闭");
      const image=(receipt.head===BASE?"stock":"candidate")+"-shortcut-help-copy-"+width+"-"+name+".png";
      const png=await panel.screenshot({path:path.join(out,image),animations:"disabled"});
      await page.keyboard.press("?");
      assert(await help.evaluate((el,original)=>el===original,same));
      await page.keyboard.press("Control+Slash");
      assert(await help.evaluate((el,original)=>el===original,same));
      await page.keyboard.press("Escape");
      await help.waitFor({state:"detached"});
      assert.equal(page.url(),origin+"/metre/");
      if(name==="control-slash") {
        assert.equal(await composer.inputValue(),"?");
        await composer.focus();
        await page.keyboard.press("Backspace");
        assert.equal(await composer.inputValue(),"");
      }
      results.push({openedWith:name,openedWhileTyping:name==="control-slash",labels,keys,escaped,stayedOpenOnBoth:true,closedWithEscape:true,image,sha256:hash(png)});
    }
    const audit=await page.evaluate(()=>window.helpCopyTrace);
    const keys=audit.keys.filter(([key])=>key!=="Shift"&&key!=="Control");
    assert.deepEqual(keys.map(key=>key.slice(0,3)),[
      ["?",true,false], ["?",true,false], ["/",true,true], ["Escape",true,false],
      ["?",true,false], ["/",true,true], ["?",true,false], ["/",true,true], ["Escape",true,false], ["Backspace",true,false],
    ]);
    assert.deepEqual(keys.slice(4,6).map(key=>key[3]),["textarea","textarea"]);
    assert(audit.keys.every(([,trusted])=>trusted));
    assert.deepEqual(audit.inputs,[["?",true],["",true]]);
    assert.deepEqual(audit.actions,[]);assert.deepEqual(audit.csp,[]);assert.deepEqual(audit.clipboard,[]);
    assert.deepEqual(loads,[...allowed.keys()]);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    assert.deepEqual(socket,[]);assert.deepEqual(downloads,[]);
    console.log("HELP_COPY_RECEIPT",JSON.stringify({...receipt,width,browser:browser.version(),results,audit,loads,blocked,errors,socket,downloads}));
  } finally {await context.close();}
}

const receipt=provenance();
fs.mkdirSync(out,{recursive:true});
const code=await bundle();
const {chromium}=await import("playwright");
const browser=await chromium.launch({headless:true});
try {for(const width of [820,1440]) await runCase(browser,receipt,code,width);}
finally {await browser.close();}
