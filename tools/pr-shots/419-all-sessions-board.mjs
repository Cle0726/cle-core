#!/usr/bin/env node
// PR #419: screenshots the <metre-all-sessions-board> in apps/metre-web (the
// all-sessions board plus its expanded inline usage breakdown), day and night.
//
// Same shape as k6-metre-pins.mjs: a compliant scenario script (select-scripts
// excludes metre-web-suite.mjs itself) that builds apps/metre-web and drives
// metre-web-suite.mjs in gallery-only mode. The board lives in the ?gallery=1
// section "metre-all-sessions-board", which renders it with the usage
// breakdown expanded inline.
//
// Usage: node tools/pr-shots/419-all-sessions-board.mjs --out <dir>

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

console.log("419-all-sessions-board: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log(
  "419-all-sessions-board: capturing the gallery (all-sessions board section) via metre-web-suite.mjs...",
);
execFileSync(
  process.execPath,
  [
    path.join(scriptDir, "metre-web-suite.mjs"),
    "--out",
    out,
    "--dist",
    distDir,
    "--gallery",
    "--sections",
    "metre-all-sessions-board",
    "--themes",
    "day,night",
    "--viewports",
    "wide",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`419-all-sessions-board: done. shots in ${out}`);
