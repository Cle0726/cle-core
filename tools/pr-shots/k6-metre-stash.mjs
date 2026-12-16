#!/usr/bin/env node
// K6 migration of laolao-metre-stash.js: screenshots the composer's "Rest"
// draft stash in apps/metre-web (button + count badge, and the open stash
// dialog with 取回 / ×), day and night.
//
// Same shape as 449-vparity.mjs / k6-metre-pins.mjs: builds apps/metre-web
// and drives metre-web-suite.mjs in gallery-only mode, isolating the two
// gallery sections "metre-draft-stash (closed)" and "metre-draft-stash (open)"
// (seeded with two stashed drafts through an in-memory storage and a fixed
// clock) via --sections.
//
// Blocks the legacy injection this PR replaces -- laolao-metre-stash.js and
// laolao-metre-stash.css are answered with an empty 200 (--block-injections
// metre-stash) -- so the shots can only show the migrated cle-core code.
//
// Usage: node tools/pr-shots/k6-metre-stash.mjs --out <dir>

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

console.log("k6-metre-stash: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("k6-metre-stash: capturing the gallery (stash sections) via metre-web-suite.mjs...");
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
    "metre-draft-stash (closed),metre-draft-stash (open)",
    "--themes",
    "day,night",
    "--viewports",
    "wide",
    "--browser",
    "chromium",
    "--block-injections",
    "metre-stash",
  ],
  { stdio: "inherit" },
);

console.log(`k6-metre-stash: done. shots in ${out}`);
