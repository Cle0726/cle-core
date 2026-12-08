#!/usr/bin/env node
// select-scripts.mjs's own isScenario() excludes metre-web-suite.mjs by name
// (it does not follow the captureShots/lib.mjs mock-gateway contract the
// pr-shots.yml matrix assumes -- see that file's doc comment), so pushing
// changes to metre-web-suite.mjs alone never gets the automatic PR
// screenshot workflow to run it. This file is a thin, compliant scenario
// script (matches select-scripts.mjs's filename pattern, is not in its
// exclude list) whose entire job is building apps/metre-web and then
// driving metre-web-suite.mjs against that build, so PR #449 gets real
// screenshots from pr-shots.yml without any change to select-scripts.mjs's
// selection rules.
//
// Captures the four §5.3 scenario fixtures named in the coordinator's
// 2026-12-07 09:09 dispatch (mw-home-recap, mw-timeline-stream,
// mw-approval-queue, mw-split-board) plus the ?gallery=1 component
// gallery, both day and night, at the wide (1440x900) viewport --
// metre-web-suite.mjs itself still supports the full 12-scenario x
// 3-viewport matrix when invoked directly with different flags.
//
// Usage (matches every other tools/pr-shots/*.mjs script's --out contract):
//   node tools/pr-shots/449-vparity.mjs --out <dir>

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own `build.outDir` (`../../dist/metre-web`,
// `emptyOutDir: true`) -- not overridden here, so a stray earlier build at
// this path is wiped by vite itself on every run, never left stale.
const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("449-vparity: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

const SCENARIOS = ["mw-home-recap", "mw-timeline-stream", "mw-approval-queue", "mw-split-board"];

console.log("449-vparity: capturing scenarios + gallery via metre-web-suite.mjs...");
execFileSync(
  process.execPath,
  [
    path.join(__dirname, "metre-web-suite.mjs"),
    "--out",
    out,
    "--dist",
    distDir,
    "--scenarios",
    SCENARIOS.join(","),
    "--gallery",
    "--themes",
    "day,night",
    "--viewports",
    "wide",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

console.log(`449-vparity: done. shots in ${out}`);
