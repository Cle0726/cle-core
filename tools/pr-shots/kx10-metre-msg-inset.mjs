#!/usr/bin/env node
// Screenshots for the metre-web live-shell message inset fix: <metre-timeline>'s
// whole stylesheet was being dropped (an invalid `\2193` template escape made
// Lit's css`` cook to "undefined"), so the reading column lost its 28px side
// padding and assistant text sat flush against the sidebar (x=241 @1440).
//
// Builds apps/metre-web, serves dist/metre-web under /metre/, and opens
// mw-split-board -- the one scenario that renders the genuine
// <metre-live-layout> (real sidebar, bare stage slot, real <metre-timeline>),
// i.e. the same DOM the live shell has. Captures 1440x900 and 820x1180, day
// and night. At 820 the layout is in overlay mode and the fixture forces both
// drawers open over the stage, so they are closed before capturing.
//
// Fails (non-zero) unless, in every shot: assistant text starts >= 20px inside
// the timeline, the assistant's left inset equals the user bubble's right
// inset (+-2px), and no page / console error was raised.
//
// Usage: node tools/pr-shots/kx10-metre-msg-inset.mjs --out <dir>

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

console.log("kx10-metre-msg-inset: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

const distRoot = path.resolve(distDir);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end("only /metre/* is served");
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  let file = path.resolve(distRoot, relative);
  if (!file.startsWith(distRoot + path.sep) && file !== distRoot) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(distRoot, "index.html");
  }
  res.writeHead(200, {
    "content-type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
  });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;

const VIEWPORTS = [
  { width: 1440, height: 900, label: "1440x900", file: "1440" },
  { width: 820, height: 1180, label: "820x1180", file: "820" },
];
const THEMES = ["day", "night"];

const failures = [];
const browser = await chromium.launch();
try {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      const name = `kx10-metre-msg-inset-${viewport.file}-${theme}`;
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: theme === "night" ? "dark" : "light",
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error") {
          errors.push(`console: ${message.text()}`);
        }
      });
      // Same query shape as metre-web-suite.mjs (`&theme=` is what switches
      // the scenario to night; colorScheme alone does not).
      const query = `?scenario=mw-split-board&theme=${theme}&viewport=${viewport.label}`;
      await page.goto(`${origin}/metre/${query}`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
        timeout: 30000,
      });
      const measured = await page.evaluate(async () => {
        const deepAll = (root, acc = []) => {
          for (const el of root.querySelectorAll("*")) {
            acc.push(el);
            if (el.shadowRoot) {
              deepAll(el.shadowRoot, acc);
            }
          }
          return acc;
        };
        const layout = deepAll(document).find((el) => el.tagName === "METRE-LIVE-LAYOUT");
        if (layout && layout.getAttribute("split-mode") === "overlay") {
          // The fixture forces both drawers open; in overlay mode they cover
          // the stage this PR is about.
          layout.sidebarOpen = false;
          layout.workbenchOpen = false;
          await layout.updateComplete;
        }
        await new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        });
        const all = deepAll(document);
        const timeline = all.find((el) => el.tagName === "METRE-TIMELINE");
        if (!timeline) {
          return { error: "no <metre-timeline>" };
        }
        const bodies = all.filter((el) => el.classList?.contains("message-body"));
        const assistant = bodies.find((el) => !el.classList.contains("message-body--user"));
        const user = bodies.find((el) => el.classList.contains("message-body--user"));
        if (!assistant || !user) {
          return { error: "need one assistant and one user message" };
        }
        const t = timeline.getBoundingClientRect();
        const a = assistant.getBoundingClientRect();
        const u = user.getBoundingClientRect();
        return {
          timeline: [Math.round(t.left), Math.round(t.right)],
          assistantLeftInset: Math.round(a.left - t.left),
          userRightInset: Math.round(t.right - u.right),
        };
      });
      await page.screenshot({ path: path.join(out, `${name}.png`) });
      await context.close();

      console.log(`${name}: ${JSON.stringify(measured)}`);
      if (measured.error) {
        failures.push(`${name}: ${measured.error}`);
      } else {
        if (measured.assistantLeftInset < 20) {
          failures.push(
            `${name}: assistant text only ${measured.assistantLeftInset}px inside the timeline`,
          );
        }
        if (Math.abs(measured.assistantLeftInset - measured.userRightInset) > 2) {
          failures.push(
            `${name}: insets not symmetric (assistant left ${measured.assistantLeftInset}px, user right ${measured.userRightInset}px)`,
          );
        }
      }
      for (const error of errors) {
        failures.push(`${name}: ${error}`);
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`kx10-metre-msg-inset: ${failures.length} failure(s):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`kx10-metre-msg-inset: done. shots in ${out}`);
