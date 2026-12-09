#!/usr/bin/env node
// VP-EMPTY: empty conversation + all-sessions dock (title row + close) in the
// metre-web live shell, day / night x 1440 / 820 (Chromium only).
//
// Reuses 448-sessions-board.mjs (same build, mock gateway and selected empty
// thread) and only widens its matrix through PR_SHOTS_WIDTHS / PR_SHOTS_PREFIX:
//   vp-empty-sidebar-entry-<theme>-<width>.png   empty conversation
//   vp-empty-sessions-board-<theme>-<width>.png  all-sessions dock open
//
// Usage (same --out contract as every other tools/pr-shots/*.mjs script):
//   node tools/pr-shots/vp-empty.mjs --out <dir>

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

execFileSync(
  process.execPath,
  [path.join(scriptDir, "448-sessions-board.mjs"), ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: { ...process.env, PR_SHOTS_WIDTHS: "1440,820", PR_SHOTS_PREFIX: "vp-empty" },
  },
);
