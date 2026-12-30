import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
const dir = path.resolve(process.argv[2]);
const product = path.resolve(process.argv[3]);
const tmp = path.join(dir, "split");
fs.mkdirSync(tmp, { recursive: true });
const { unit } = await import(
  pathToFileURL(path.join(product, "scripts/chat-ui-harness/smooth-fixture.mjs")).href
);
const raw = (repo, sha, file, target) => {
  const out = path.join(tmp, target);
  if (!fs.existsSync(out))
    execFileSync(
      "curl",
      [
        "-fsSL",
        "--retry",
        "2",
        "--max-time",
        "30",
        "https://raw.githubusercontent.com/" + repo + "/" + sha + "/" + file,
        "-o",
        out,
      ],
      { windowsHide: true },
    );
  return fs.readFileSync(out, "utf8");
};
const cline = raw(
  "cline/cline",
  "9989d14323e87ca176c90916100e9437751b9129",
  "apps/vscode/webview-ui/src/components/common/MarkdownBlock.tsx",
  "cline.tsx",
);
for (const [rel, file] of [
  ["parts/splitMarkdown.ts", "split.ts"],
  ["markdown/artifact.ts", "artifact.ts"],
]) {
  const code = raw(
    "LibreChat-AI/LibreChat",
    "1587bdc6226d5f812e98844c5f25fcec46e3d11a",
    "packages/chat/src/core/" + rel,
    "orig-" + file,
  );
  fs.writeFileSync(path.join(tmp, file), code.replace("../markdown/artifact", "./artifact"));
}
const lexer = cline.match(/function parseMarkdownIntoBlocks[\s\S]+?\n}/)[0];
const bundle = await build({
  bundle: true,
  write: false,
  minify: true,
  format: "iife",
  platform: "browser",
  loader: { ".css": "empty" },
  alias: fs.existsSync(path.join(dir, "package/dist/katex.mjs"))
    ? {
        "katex/contrib/mhchem": path.join(dir, "package/dist/contrib/mhchem.mjs"),
        "katex/dist/katex.min.css": path.join(dir, "package/dist/katex.min.css"),
        katex: path.join(dir, "package/dist/katex.mjs"),
      }
    : {},
  stdin: {
    resolveDir: import.meta.dirname,
    loader: "ts",
    contents: `
    import {marked} from "marked";
    import {createMarkdownSplitter} from ${JSON.stringify(path.join(tmp, "split.ts"))};
    import {html,render} from "lit";
    import {unsafeHTML} from "lit/directives/unsafe-html.js";
    import {toStreamingMarkdownParts, toSanitizedMarkdownHtml} from "../../src/components/markdown.ts";
    import {loadKatex} from "../../src/lib/rich-math/render-markdown-math.ts";
    const unit = ${JSON.stringify(unit)};
    ${lexer}
    window.compare=async (mode,n)=>{
      await loadKatex();
      const target=document.createElement("div");
      document.body.append(target);
      const split=createMarkdownSplitter(),text=unit.repeat(Math.ceil(n/unit.length)).slice(0,n);
      const cost=[],blocks=[];
      let previous=[],changed=0;
      for(let i=1;i<=20;i++){
        const full=text.slice(0,i*n/20);
        const t=performance.now();
        let parts;
        if(mode==="cle")parts=toStreamingMarkdownParts(full);
        else{
          const raw=mode==="cline"?parseMarkdownIntoBlocks(full):split(full).map(b=>b.raw);
          parts=raw.map((s,j)=>{if(previous[j]?.s===s)return previous[j].value;
            const value=toSanitizedMarkdownHtml(s);
            previous[j]={s,value};changed+=s.length;return value;
          });
          previous.length=parts.length;
        }
        render(parts.map(s=>unsafeHTML(s)),target);
        cost.push(performance.now()-t);
        blocks.push(parts.length);
        await new Promise(requestAnimationFrame);
      }
      return {changed,blocks,cost,total:cost.reduce((a,b)=>a+b,0),len:target.textContent.length,formulas:target.querySelectorAll('.katex').length,code:target.querySelectorAll('pre').length};
    };
  `,
  },
});
const cpu = () =>
  os
    .cpus()
    .reduce(
      ([i, t], c) => [i + c.times.idle, t + Object.values(c.times).reduce((a, b) => a + b)],
      [0, 0],
    );
async function sample() {
  const [i, t] = cpu();
  await wait(300);
  const [j, u] = cpu();
  return Math.round(100 * (1 - (j - i) / (u - t)));
}
const browser = await chromium.launch({
  headless: true,
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  args: ["--headless=new", "--enable-gpu"],
});
try {
  for (let rep = 0; rep < 3; rep++)
    for (const n of [2000, 10000, 50000])
      for (let j = 0; j < 3; j++) {
        const mode = ["cle", "cline", "libre"][(j + rep) % 3];
        const page = await browser.newPage({ serviceWorkers: "block" });
        await page.route("**/*", (r) =>
          r.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html lang="zh-CN"><body></body></html>',
          }),
        );
        await page.goto("http://127.0.0.1:19643/");
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const before = await sample();
        const data = await page.evaluate(([mode, n]) => window.compare(mode, n), [mode, n]);
        const after = await sample();
        console.log(mode, n, rep, Math.round(data.total), data.formulas, data.code, before, after);
        fs.appendFileSync(
          path.join(dir, "parts.jsonl"),
          JSON.stringify({ mode, n, rep, ...data, before, after }) + "\n",
        );
        await page.close();
      }
} finally {
  await browser.close();
}
