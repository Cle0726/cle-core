#!/usr/bin/env node
// kx8 split-board narrow fix PR screenshots. Same thin wrapper shape as
// vp-composer.mjs / 449-vparity.mjs: metre-web-suite.mjs is excluded from
// select-scripts.mjs's automatic matrix, so this compliant script builds
// apps/metre-web and drives the suite against that build for pr-shots.yml.
//
// Captures mw-split-board -- the full-shell scenario that opens the sidebar
// and the summary workbench together -- day and night at the narrow
// (820x1180) viewport, where <metre-live-layout> switches to overlay
// drawers, plus the wide (1440x900) viewport as a no-regression check for
// the docked three-column layout. Before the fix both overlay drawers were
// transparent and stretched left: 0 / right: 0, so the board sat on top of
// the sidebar and the chat column disappeared.
//
// Usage (matches every other tools/pr-shots/*.mjs script's --out contract):
//   node tools/pr-shots/kx8-split-board-narrow.mjs --out <dir>

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("kx8-split-board-narrow: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("kx8-split-board-narrow: capturing mw-split-board via metre-web-suite.mjs...");
execFileSync(
  process.execPath,
  [
    path.join(scriptDir, "metre-web-suite.mjs"),
    "--out",
    out,
    "--dist",
    distDir,
    "--scenarios",
    "mw-split-board",
    "--assert-split-board-header",
    "--themes",
    "day,night",
    "--viewports",
    "narrow,wide",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`kx8-split-board-narrow: done. shots in ${out}`);
