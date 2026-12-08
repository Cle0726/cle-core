#!/usr/bin/env node
// #574 (N17): sidebar pin / archive / delete UI in apps/metre-web, at 1440 and
// 820 wide, day and night.
//
// Opens the gallery's metre-sidebar-panel section (one pinned row, one archived
// row), expands the collapsed "已归档" group, ASSERTS that the delete button
// exists only on the archived row, then screenshots. The assertion fails the
// run (non-zero exit), so a regression cannot ship a green screenshot.
// The shell scenario mw-home-recap is also captured via metre-web-suite.mjs.
//
// Static fixtures only, no gateway: this is UI evidence. The real-gateway proof
// for pin / archive / archive-then-delete is
// src/gateway/sessions-sidebar-management.e2e.test.ts.
//
// Usage: node tools/pr-shots/574-sidebar-mgmt.mjs --out <dir>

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

const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("574-sidebar-mgmt: building apps/metre-web...");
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
// Mirrors how the gateway serves this build under /metre/ (vite base).
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end();
    return;
  }
  const rel = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distDir, rel);
  if (!file.startsWith(distDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end();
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
  { label: "1440x900", width: 1440, height: 900 },
  { label: "820x1180", width: 820, height: 1180 },
];
const THEMES = ["day", "night"];
const errors = [];
const browser = await chromium.launch({ headless: true });

try {
  for (const theme of THEMES) {
    for (const viewport of VIEWPORTS) {
      const name = `574-sidebar-${theme}-${viewport.label}.png`;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        colorScheme: theme === "night" ? "dark" : "light",
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push({ name, message: String(e) }));
        page.on("console", (m) => {
          if (m.type() === "error") {
            errors.push({ name, message: m.text() });
          }
        });
        await page.goto(
          `${origin}/metre/?gallery=1&theme=${theme}&only=${encodeURIComponent("metre-sidebar-panel")}`,
          { waitUntil: "domcontentloaded", timeout: 30000 },
        );
        await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
          timeout: 15000,
        });
        const panel = page.locator("metre-sidebar-panel:not([slot])");
        // The gallery stacks fixed overlays above the page, so a pointer click is
        // intercepted; dispatch the button's own click() to run the same handler.
        await panel.evaluate((el) => {
          el.shadowRoot.querySelector('[data-group="archived"] button.group-header').click();
        });
        await page.waitForFunction(
          () =>
            document
              .querySelector("metre-sidebar-panel:not([slot])")
              .shadowRoot.querySelector('[data-group="archived"] li') !== null,
          null,
          { timeout: 5000 },
        );

        const rows = await panel.evaluate((el) =>
          [...el.shadowRoot.querySelectorAll("li")].map((li) => ({
            archived: li.closest('[data-group="archived"]') !== null,
            hasDelete: li.querySelector('button[aria-label="删除"]') !== null,
          })),
        );
        const archivedRows = rows.filter((r) => r.archived);
        const activeRows = rows.filter((r) => !r.archived);
        if (archivedRows.length === 0 || !archivedRows.every((r) => r.hasDelete)) {
          throw new Error(`${name}: every archived row must show the delete button`);
        }
        if (activeRows.length === 0 || activeRows.some((r) => r.hasDelete)) {
          throw new Error(`${name}: a non-archived row shows the delete button`);
        }
        if (viewport.width === 820) {
          // Return fix: at 820 the title must keep real width (not squeezed to 1 char).
          const widths = await panel.evaluate((el) =>
            [...el.shadowRoot.querySelectorAll(".row .name")].map(
              (n) => n.getBoundingClientRect().width,
            ),
          );
          const narrow = widths.filter((w) => w < 80);
          if (widths.length === 0 || narrow.length > 0) {
            throw new Error(
              `${name}: session title width must be >= 80px, got [${widths.map((w) => w.toFixed(1)).join(", ")}]`,
            );
          }
        }
        await page.screenshot({ path: path.join(out, name), timeout: 30000, fullPage: true });
        console.log(
          "captured",
          name,
          `(archived rows: ${archivedRows.length}, active rows: ${activeRows.length})`,
        );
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
  console.error(JSON.stringify(errors, null, 2));
  process.exitCode = 1;
}

console.log("574-sidebar-mgmt: shell scenario at 1440 and 820 via metre-web-suite.mjs...");
execFileSync(
  process.execPath,
  [
    path.join(scriptDir, "metre-web-suite.mjs"),
    "--out",
    path.join(out, "shell"),
    "--dist",
    distDir,
    "--themes",
    "day,night",
    "--browser",
    "chromium",
    "--scenarios",
    "mw-home-recap",
    "--viewports",
    "wide,narrow",
  ],
  { stdio: "inherit" },
);

console.log(`574-sidebar-mgmt: done. shots in ${out}`);
