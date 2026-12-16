#!/usr/bin/env node
// K6 migration of laolao-metre-pins.js: screenshots the pinned-messages UI in
// apps/metre-web (per-message pin button, the collapsed "已置顶 N 条" bar at
// the top of the timeline, and the expanded list), day and night.
//
// Same shape as 449-vparity.mjs: a compliant scenario script (select-scripts
// excludes metre-web-suite.mjs itself) that builds apps/metre-web and drives
// metre-web-suite.mjs in gallery-only mode. The pin UI lives in the
// ?gallery=1 sections "metre-timeline (pins)" and "metre-message-pins (open)",
// which seed two pins through an in-memory storage -- scenario fixtures carry
// no session key, so pins never show there.
//
// Usage: node tools/pr-shots/k6-metre-pins.mjs --out <dir>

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

console.log("k6-metre-pins: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("k6-metre-pins: capturing the gallery (pin sections) via metre-web-suite.mjs...");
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
    "metre-timeline (pins),metre-message-pins (open)",
    "--themes",
    "day,night",
    "--viewports",
    "wide",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`k6-metre-pins: done. shots in ${out}`);
