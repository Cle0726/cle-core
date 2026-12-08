#!/usr/bin/env node
// Metre lock screen trim (win/kx10-lock-gate-trim): screenshots the real
// <metre-lock-gate> in apps/metre-web after dropping its explanatory
// paragraph and moving the card edge onto --metre-line-strong (>= 3:1 on
// --metre-bg, day and night).
//
// Builds apps/metre-web and drives metre-web-suite.mjs on the
// `mw-lock-curtain` scenario (metre-app-scenario.ts renders the real
// metre-lock-gate with a cooldown status), 1440x900 and 820x1180, day and
// night. The scenario's own fixture lists no 820 viewport, so the loader falls
// back to its first viewport label; the gate is a `position: fixed; inset: 0`
// overlay, so it still lays out at the real 820px browser width.
//
// Not a K6 migration: no legacy injection is replaced here, so nothing is
// passed to --block-injections.
//
// Usage: node tools/pr-shots/metre-lock-gate-trim.mjs --out <dir>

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

console.log("metre-lock-gate-trim: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

console.log("metre-lock-gate-trim: capturing mw-lock-curtain via metre-web-suite.mjs...");
execFileSync(
  process.execPath,
  [
    path.join(scriptDir, "metre-web-suite.mjs"),
    "--out",
    out,
    "--dist",
    distDir,
    "--scenarios",
    "mw-lock-curtain",
    "--themes",
    "day,night",
    "--viewports",
    "wide,narrow",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`metre-lock-gate-trim: done. shots in ${out}`);
