#!/usr/bin/env node
// PR M2 WebKit compat guard: screenshots the modal backdrop components in
// apps/metre-web that gained a `-webkit-backdrop-filter` alongside their
// `backdrop-filter` (metre-approval-modal and metre-command-palette), day and
// night, so the prefixed additions are visually verified in CI `PR shots`.
//
// Same shape as k6-metre-pins.mjs: a compliant scenario script (select-scripts
// excludes metre-web-suite.mjs itself) that builds apps/metre-web and drives
// metre-web-suite.mjs in gallery-only mode. --gallery already isolates the
// metre-approval-modal, metre-command-palette and metre-lock-gate overlays in
// both themes, so no --sections filter is passed.
//
// Usage: node tools/pr-shots/m2-webkit-compat.mjs --out <dir>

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

// apps/metre-web/vite.config.ts's own outDir (emptied on every build).
const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("m2-webkit-compat: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("m2-webkit-compat: capturing the gallery (modal backdrops) via metre-web-suite.mjs...");
execFileSync(
  process.execPath,
  [
    path.join(scriptDir, "metre-web-suite.mjs"),
    "--out",
    out,
    "--dist",
    distDir,
    "--gallery",
    "--themes",
    "day,night",
    "--viewports",
    "wide,narrow",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`m2-webkit-compat: done. shots in ${out}`);
