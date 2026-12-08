#!/usr/bin/env node
// #648: collapsible directory rows in the apps/metre-web diff file tree
// (metre-diff-tree.ts), with a chevron that turns from right to down as the
// row opens.
//
// Builds apps/metre-web, serves dist/metre-web under /metre/ and opens the
// mw-diff-panel scenario (testing/scenarios.ts: src/a.ts, src/b.ts, src/c.ts).
// For each viewport the scenario declares -- 1440x900 and 1024x700; it has no
// 820 viewport (not in NARROW_VIEWPORT_SCENARIOS) -- and each theme, two shots:
//   648-diff-tree-<theme>-<viewport>-open.png       src expanded (3 files)
//   648-diff-tree-<theme>-<viewport>-collapsed.png  src collapsed (0 files)
// The script fails unless the chevron is an aria-hidden SVG that rotates with
// the open state, file names sit one indent level in from the directory name,
// the file rows disappear on collapse, and a collapsed directory that still
// holds the selected file keeps the current-row highlight. No legacy injection
// draws this panel, so nothing is blocked.
//
// Usage: node tools/pr-shots/648-diff-tree-collapse.mjs --out <dir>

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own outDir (emptied on every build).
const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("648-diff-tree-collapse: building apps/metre-web...");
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
    res.writeHead(404);
    res.end("only /metre/* is served");
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distDir, relative);
  if (!file.startsWith(distDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end(`missing ${relative}`);
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900, label: "1440x900" },
  { name: "1024", width: 1024, height: 700, label: "1024x700" },
];
const THEMES = ["day", "night"];
const DIR = "metre-diff-tree button.row[aria-expanded]";
const FILES = "metre-diff-tree button.file-row";
const COLLAPSED_DIR = 'metre-diff-tree button.row[aria-expanded="false"]';

const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  for (const theme of THEMES) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        colorScheme: theme === "night" ? "dark" : "light",
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(`${theme} ${viewport.name}: ${error}`));
        await page.goto(
          `${origin}/metre/?scenario=mw-diff-panel&theme=${theme}&viewport=${viewport.label}`,
          { waitUntil: "domcontentloaded", timeout: 30_000 },
        );
        await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
          timeout: 15_000,
        });
        const dir = page.locator(DIR).filter({ hasText: "src" }).first();
        await dir.waitFor({ state: "visible", timeout: 15_000 });
        await dir.scrollIntoViewIfNeeded();

        const chevron = dir.locator(".chevron");
        if ((await chevron.getAttribute("aria-hidden")) !== "true") {
          throw new Error("directory chevron is not aria-hidden");
        }
        if ((await chevron.locator("svg path").count()) !== 1) {
          throw new Error("directory chevron is not a stroked SVG chevron");
        }
        if ((await chevron.textContent()).trim() !== "") {
          throw new Error("directory chevron still carries a text glyph");
        }
        if ((await dir.getAttribute("aria-expanded")) !== "true") {
          throw new Error("src directory is not shown expanded");
        }
        const openChevron = await chevron.evaluate((el) => ({
          transform: getComputedStyle(el).transform,
          ink: el.getBoundingClientRect(),
        }));
        // rotate(90deg) turns the right-pointing stroke down; the ink box has
        // to be a real icon, not a few pixels of glyph.
        if (!/matrix\(0,\s*1,\s*-1,\s*0/.test(openChevron.transform)) {
          throw new Error(`open chevron is not rotated down: ${openChevron.transform}`);
        }
        if (openChevron.ink.width < 10 || openChevron.ink.height < 10) {
          throw new Error(`chevron ink is only ${openChevron.ink.width}x${openChevron.ink.height}`);
        }

        // File names sit one indent level in from the directory name. Locator
        // queries pierce the open shadow roots; page.evaluate does not.
        const textLeft = (locator) =>
          locator.evaluate((el) => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
              acceptNode: (n) =>
                n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
            });
            const node = walker.nextNode();
            if (!node) {
              return null;
            }
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getClientRects()[0]?.left ?? null;
          });
        const fileRow = page.locator(FILES).filter({ hasText: "a.ts" }).first();
        const dirName = await textLeft(dir.locator(".name"));
        const fileName = await textLeft(fileRow.locator(".name"));
        const slotWidth = await fileRow
          .locator(".chevron-slot")
          .evaluate((el) => el.getBoundingClientRect().width);
        if (dirName === null || fileName === null) {
          throw new Error(`could not measure tree indents: dir ${dirName} file ${fileName}`);
        }
        if (fileName <= dirName + 8) {
          throw new Error(`file name ${fileName} is not indented past directory name ${dirName}`);
        }
        if (slotWidth < 10) {
          throw new Error(`file row chevron slot is only ${slotWidth}px wide`);
        }

        const openFiles = await page.locator(FILES).count();
        if (openFiles !== 3) {
          throw new Error(`expected 3 file rows under src, got ${openFiles}`);
        }
        const base = `648-diff-tree-${theme}-${viewport.name}`;
        await page.screenshot({ path: path.join(out, `${base}-open.png`), fullPage: true });
        console.log("captured", `${base}-open.png`);

        await dir.click();
        // Playwright's css engine pierces the open shadow roots of
        // metre-diff-panel / metre-diff-tree.
        await page
          .locator(COLLAPSED_DIR)
          .filter({ hasText: "src" })
          .first()
          .waitFor({ state: "visible", timeout: 10_000 });
        await page.locator(FILES).first().waitFor({ state: "detached", timeout: 10_000 });
        const collapsedFiles = await page.locator(FILES).count();
        if (collapsedFiles !== 0) {
          throw new Error(`expected no file rows once src is collapsed, got ${collapsedFiles}`);
        }
        // The row re-renders on collapse; let the (possibly transitioned)
        // transform settle before reading it.
        let closedChevron = "";
        for (let attempt = 0; attempt < 20; attempt += 1) {
          closedChevron = await chevron.evaluate((el) => getComputedStyle(el).transform);
          if (!/matrix\(0,\s*1,\s*-1,\s*0/.test(closedChevron)) {
            break;
          }
          await page.waitForTimeout(50);
        }
        if (/matrix\(0,\s*1,\s*-1,\s*0/.test(closedChevron)) {
          throw new Error(`collapsed src directory still shows the open chevron: ${closedChevron}`);
        }
        // The panel selects the first parsed file (src/a.ts) by default, so a
        // collapsed src row keeps the current-row highlight.
        const collapsedRow = page.locator(COLLAPSED_DIR).filter({ hasText: "src" }).first();
        const current = await collapsedRow.evaluate((el) => ({
          marked: el.dataset.containsCurrent,
          background: getComputedStyle(el).backgroundColor,
          shadow: getComputedStyle(el).boxShadow,
        }));
        if (current.marked !== "true" || current.background === "rgba(0, 0, 0, 0)") {
          throw new Error(
            `collapsed src row lost the current-file highlight: ${JSON.stringify(current)}`,
          );
        }
        await page.screenshot({ path: path.join(out, `${base}-collapsed.png`), fullPage: true });
        console.log("captured", `${base}-collapsed.png`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (errors.length) {
  throw new Error(`page errors:\n${errors.join("\n")}`);
}
console.log(`648-diff-tree-collapse: done. shots in ${out}`);
