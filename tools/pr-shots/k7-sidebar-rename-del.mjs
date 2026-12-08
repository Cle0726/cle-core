#!/usr/bin/env node
// K7: screenshots the metre-web sidebar's inline rename and delete-confirm
// dialog, 1440 and 820 wide x day/night. Builds apps/metre-web, serves dist
// under /metre/, opens the gallery's isolated sidebar section and drives the
// real row buttons (hover -> 重命名 / 删除) so the shots show actual component
// state, not a mock.
//
// Usage: node tools/pr-shots/k7-sidebar-rename-del.mjs --out <dir>

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error("Missing --out directory");
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

const distDir = path.join(repoRoot, "dist", "metre-web");
console.log("k7-sidebar-rename-del: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404).end("only /metre/* is served");
    return;
  }
  const rel = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distDir, rel);
  if (file !== distDir && !file.startsWith(distDir + path.sep)) {
    res.writeHead(403).end("path escapes dist root");
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end(`missing ${rel}`);
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const VIEWPORTS = [
  { label: "1440", width: 1440, height: 900 },
  { label: "820", width: 820, height: 1180 },
];
const THEMES = ["day", "night"];
const errors = [];
const browser = await chromium.launch({ headless: true });

try {
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
        colorScheme: theme === "night" ? "dark" : "light",
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(`${vp.label}-${theme}: ${e}`));
        const query = `?gallery=1&theme=${theme}&only=${encodeURIComponent("metre-sidebar-panel")}`;
        await page.goto(`${origin}/metre/${query}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
          timeout: 15000,
        });
        const panel = page.locator("metre-sidebar-panel");
        const row = panel.locator(".row").first();
        const tag = `${vp.label}-${theme}`;
        const shot = async (name) =>
          page.screenshot({
            path: path.join(out, `k7-sidebar-${name}-${tag}.png`),
            timeout: 30000,
          });

        // The gallery page's pointer hit-testing resolves to <html> in headless
        // Chromium, so hover/click by coordinates never lands. Drive the real
        // buttons through their own click() instead; the component state (and
        // the pixels) are identical to a user click.
        const press = (name) => row.getByRole("button", { name }).evaluate((el) => el.click());

        // 1) inline rename: input visible with the draft edited.
        await press("重命名");
        const input = panel.locator(".rename-input");
        await input.waitFor({ timeout: 5000 });
        await input.fill("重命名后的会话标题");
        await shot("rename");
        await input.evaluate((el) =>
          el.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
          ),
        );
        await input.waitFor({ state: "detached", timeout: 5000 });

        // 2) delete confirm dialog.
        await press("删除");
        await panel.getByRole("alertdialog").waitFor({ timeout: 5000 });
        await shot("delete-confirm");
        console.log("captured", tag);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  throw new Error(`${errors.length} page error(s) while capturing`);
}
console.log(`k7-sidebar-rename-del: done. shots in ${out}`);
