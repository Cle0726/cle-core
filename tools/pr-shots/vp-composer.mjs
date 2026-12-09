#!/usr/bin/env node
// VP-COMPOSER PR screenshots. Same thin wrapper shape as 449-vparity.mjs:
// metre-web-suite.mjs is excluded from select-scripts.mjs's automatic
// matrix, so this compliant script builds apps/metre-web and drives the
// suite against that build for pr-shots.yml.
//
// Captures only mw-split-board -- the full-shell scenario that mounts the
// real composer bar, and the one the vparity compare-{day,night}.png
// comparison is taken from -- day and night at the wide (1440x900)
// viewport, so the composer row (engine chip, model chip, usage ring + 13%,
// status dot) can be checked against the baseline.
//
// Usage (matches every other tools/pr-shots/*.mjs script's --out contract):
//   node tools/pr-shots/vp-composer.mjs --out <dir>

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

console.log("vp-composer: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("vp-composer: capturing mw-split-board via metre-web-suite.mjs...");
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
    "--themes",
    "day,night",
    "--viewports",
    "wide",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`vp-composer: done. shots in ${out}`);
