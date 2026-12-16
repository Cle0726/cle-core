#!/usr/bin/env node
// PR #461 screenshots: subagent timeline cards (day + night). Thin wrapper
// like vp-composer.mjs: builds apps/metre-web, then isolates the gallery's
// "metre-timeline (subagent)" section via metre-web-suite.mjs --gallery --sections.
// Card 1 has a known session key ("打开子会话" shown); card 2 is keyed only by a
// toolu_ id (no jump button).
//
// Usage: node tools/pr-shots/461-subagent-timeline.mjs --out <dir>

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

const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("461-subagent-timeline: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("461-subagent-timeline: capturing gallery subagent section...");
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
    "--gallery",
    "--sections",
    "metre-timeline (subagent)",
    "--themes",
    "day,night",
    "--viewports",
    "wide",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`461-subagent-timeline: done. shots in ${out}`);
