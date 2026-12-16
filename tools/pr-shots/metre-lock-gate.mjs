#!/usr/bin/env node
// Run with: node tools/pr-shots/metre-lock-gate.mjs --out shots [--dist <built dist/metre-web>]
// Metre's unlock dialog (metre-lock-gate) carries no explanatory copy: only
// the title 输入开发者密码解锁 Metre, the password input and the buttons
// (coordinator 12-08 00:57). Builds apps/metre-web unless --dist is given,
// serves it under /metre/ like metre-web-suite.mjs, opens the mw-lock-curtain
// scenario at 1440 and 820 in day and night, clears its 30 s cooldown so the
// dialog is in the state a user types into, checks there is no description
// line, and captures the page. Chromium only, per the screenshot red line.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (name) => {
  const index = argv.indexOf(`--${name}`);
  if (index < 0) {
    return undefined;
  }
  const next = argv[index + 1];
  return next === undefined || next.startsWith("--") ? true : next;
};

const repoRoot = path.resolve(scriptDir, "..", "..");
if (!arg("dist")) {
  execFileSync(
    process.execPath,
    [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
    { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
  );
}
const distRoot = path.resolve(String(arg("dist") ?? path.join(repoRoot, "dist", "metre-web")));
const out = path.resolve(String(arg("out") ?? "pr-shots"));
if (!fs.existsSync(path.join(distRoot, "index.html"))) {
  throw new Error(`no built metre-web at ${distRoot} (run vite build in apps/metre-web)`);
}
fs.mkdirSync(out, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://fixture");
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end();
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distRoot, relative);
  if (!file.startsWith(distRoot) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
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

// testing/scenarios.ts's VIEWPORT_WIDE / VIEWPORT_NARROW labels.
const VIEWPORTS = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 820, height: 1180, label: "820x1180" },
];

const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of VIEWPORTS) {
    for (const theme of ["day", "night"]) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        colorScheme: theme === "night" ? "dark" : "light",
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.goto(
          `${origin}/metre/?scenario=mw-lock-curtain&theme=${theme}&viewport=${viewport.label}`,
          { waitUntil: "domcontentloaded" },
        );
        await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready), null, {
          timeout: 15_000,
        });
        // The scenario starts inside a 30 s cooldown (input disabled); hand the
        // gate the status it holds once that has run out.
        const gate = page.locator("metre-lock-gate").first();
        await gate.evaluate((el) => {
          el.status = { ...el.status, lockedUntil: 0 };
        });
        await page.locator("metre-lock-gate .lock-gate__input:enabled").waitFor();
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(resolve));
            }),
        );
        const report = await gate.evaluate((el) => {
          const dialog = el.shadowRoot?.querySelector(".lock-gate__dialog");
          return {
            title: dialog?.querySelector(".lock-gate__title")?.textContent?.trim() ?? null,
            desc: dialog?.querySelectorAll(".lock-gate__desc").length ?? -1,
            paragraphs: [...(dialog?.querySelectorAll("p") ?? [])]
              .map((p) => p.textContent?.trim())
              .filter(Boolean),
            inputs: dialog?.querySelectorAll(".lock-gate__input").length ?? 0,
            buttons: dialog?.querySelectorAll("button").length ?? 0,
            // The card edge must resolve to --metre-line-strong (>= 3:1 on
            // --metre-bg, day and night), not the low-contrast --metre-line.
            edge: dialog ? getComputedStyle(dialog).borderTopColor : null,
            // Resolve the token to the same rgb() form getComputedStyle uses.
            strongEdge: (() => {
              if (!dialog) {
                return null;
              }
              const probe = document.createElement("div");
              probe.style.color = "var(--metre-line-strong)";
              dialog.append(probe);
              const resolved = getComputedStyle(probe).color;
              probe.remove();
              return resolved;
            })(),
          };
        });
        const label = `${viewport.width}-${theme}`;
        console.log(`metre-lock-gate ${label}: ${JSON.stringify(report)}`);
        if (report.title !== "输入开发者密码解锁 Metre" || report.inputs !== 1) {
          throw new Error(`unexpected unlock dialog ${JSON.stringify(report)}`);
        }
        if (report.desc !== 0 || report.paragraphs.some((t) => t.includes("默认锁定"))) {
          throw new Error(`unlock dialog still has explanatory copy ${JSON.stringify(report)}`);
        }
        if (!report.strongEdge || report.edge !== report.strongEdge) {
          throw new Error(
            `unlock dialog edge is not --metre-line-strong: edge=${report.edge} strong=${report.strongEdge}`,
          );
        }
        await page.screenshot({
          path: path.join(out, `metre-lock-gate-${viewport.width}-${theme}.png`),
          fullPage: true,
        });
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}
