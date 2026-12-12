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
const stock = "4da83ef8db0dd1b6226fc5597d3498cffbf822d2";
const src = "apps/metre-web/src/components/diff/";
const product = src + "metre-diff-view.ts";
const test = src + "metre-diff-empty-state.test.ts";
const head = git("rev-parse", "HEAD");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.SHOTS_MODE, "bare");
const candidate = "1984869df3d8177dadf1b0b61278eff1efdd2b89";
assert.ok(head === stock || head === candidate, "only the exact stock and candidate commits");
const green = head === candidate;
if (green) {
  assert.equal(git("rev-parse", head + "^1"), stock, "unexpected candidate parent");
  assert.deepEqual(git("diff", "--name-only", stock, head).split("\n").sort(), [product, test].sort());
  assert.equal(git("rev-parse", head + ":" + test), "a2afa86ba064b69c96e7685fe910f2ff3416ec41");
}
assert.equal(git("rev-parse", head + ":" + product),
  green ? "64cd22222ddabc08dbe0b890368275f8e60f2090" : "045f57ea34344b6980c769bc1208c28c620100eb");
assert.equal(git("rev-parse", head + ":" + src + "diff-parser.ts"), "a990b8ac89430e07658b4e8d4f9348c4ea14a92b");
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
const outArg = process.argv.indexOf("--out");
assert.ok(outArg >= 0 && process.argv[outArg + 1], "missing output directory");
const out = path.resolve(process.argv[outArg + 1]);
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-diff-nohunks-"));
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit" });
const origin = "https://diff-empty.invalid";
const blocked = [];
const errors = [];
const evidence = [];
const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml",
  ".woff2":"font/woff2", ".woff":"font/woff", ".png":"image/png", ".ico":"image/x-icon", ".json":"application/json" };
// Output of git diff --no-ext-diff --no-textconv --no-color --no-rename-empty -M100% --abbrev=7 on two synthetic trees.
const patch = "diff --git a/added.txt b/added.txt\nnew file mode 100644\nindex 0000000..e69de29\ndiff --git a/deleted.txt b/deleted.txt\ndeleted file mode 100644\nindex e69de29..0000000\ndiff --git a/mode.sh b/mode.sh\nold mode 100644\nnew mode 100755\ndiff --git a/pixel.bin b/pixel.bin\nindex e7be1ea..f9e371f 100644\nBinary files a/pixel.bin and b/pixel.bin differ\ndiff --git a/from.txt b/to.txt\nsimilarity index 100%\nrename from from.txt\nrename to to.txt\n";
const patchSha = createHash("sha256").update(patch).digest("hex");
assert.equal(patchSha, "0a8408bbf3b7d9f243b88683ea5483334ef51abea368d27e9fead15743ff708f");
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
  const panel = page.locator('metre-diff-panel[data-testid="diff-panel"]');
  await panel.waitFor({state:"visible"});
  await panel.evaluate(async (el, raw) => {
    const tree = el.shadowRoot.querySelector("metre-diff-tree"), view = el.shadowRoot.querySelector("metre-diff-view");
    if (!tree || !view || !el.diffText) throw Error("missing real mounted diff panel");
    window.__diffNoteProof = {tree,view,clicks:[]};
    tree.shadowRoot.addEventListener("click", e => {
      const row = e.composedPath().find(n => n instanceof HTMLButtonElement && n.matches("button.file-row"));
      if (row) window.__diffNoteProof.clicks.push([row.title,e.isTrusted]);
    }, true);
    el.diffText = raw;
    await el.updateComplete;
    await Promise.all([view.updateComplete, tree.updateComplete]);
  }, patch);
  const rowList=panel.locator("metre-diff-tree button.file-row");
  assert.equal(await rowList.count(),5);
  const rename = "纯改名，无内容改动。";
  const cases = [
    ["add","added.txt","已新增文件，未显示文本差异。",["added.txt"]],
    ["delete","deleted.txt","已删除文件，未显示文本差异。",["deleted.txt"]],
    ["mode","mode.sh","未显示文本差异。",["mode.sh"]],
    ["binary","pixel.bin","二进制文件，不显示内容差异。",["pixel.bin"]],
    ["rename","to.txt",rename,["from.txt","→","to.txt"]],
  ];
  for(const [kind,name,note,headers] of cases) {
    await panel.locator('metre-diff-tree button.file-row[title="'+name+'"]').click();
    const msg = panel.locator("metre-diff-view p");
    await msg.waitFor({state:"visible"});
    const state = await panel.evaluate(async el => {
      const {tree,view,clicks} = window.__diffNoteProof;
      if(tree !== el.shadowRoot.querySelector("metre-diff-tree") || view !== el.shadowRoot.querySelector("metre-diff-view")) throw Error("diff surface was remounted");
      await el.updateComplete; await Promise.all([tree.updateComplete,view.updateComplete]);
      const v=view.shadowRoot, t=tree.shadowRoot;
      return {
        summary:[...el.shadowRoot.querySelectorAll(".summary>span")].map(n=>n.textContent.trim()),
        selected:[...t.querySelectorAll('button.file-row[aria-current="true"]')].map(n=>n.title),
        headers:[...v.querySelectorAll(".path-header>span")].map(n=>n.textContent.trim()),
        note:v.querySelector("p")?.textContent.trim(), table:!!v.querySelector("table"),
        lastClick:clicks.at(-1), clickCount:clicks.length,
      };
    });
    assert.deepEqual(state.summary,["共 5 个文件","+0","-0"]);
    assert.deepEqual(state.selected,[name]); assert.deepEqual(state.headers,headers);
    assert.equal(state.note,green || kind==="binary" || kind==="rename" ? note : rename);
    assert.equal(state.table,false);
    assert.deepEqual(state.lastClick,[name,true]); assert.equal(state.clickCount,evidence.length+1);
    assert.ok(await msg.isVisible());
    const shot = "diff-no-hunks-"+(green?"candidate":"stock")+"-"+kind+".png";
    const bytes=await panel.screenshot({path:path.join(out,shot),animations:"disabled"});
    evidence.push({kind,shot,sha256:createHash("sha256").update(bytes).digest("hex"),...state});
  }
  assert.deepEqual(blocked,[]); assert.deepEqual(errors,[]);
  console.log(JSON.stringify({product:head,stock,phase:green?"candidate":"stock",patchSha,browser:browser.version(),scope:"hosted Chromium real app scenario and parser; synthetic Git only",blocked,errors,evidence}));
  await context.close();
} finally { await browser.close(); }
