#!/usr/bin/env node
// PR #470 screenshots (WebKit :host-context dark-token fix + 820px topbar-h
// overlay fix in apps/metre-web). Same shape as 449-vparity.mjs: build
// apps/metre-web, then drive metre-web-suite.mjs against that build -- here
// twice into the same --out directory, because the wanted matrix is not a
// single themes x viewports product:
//   - mw-split-board night @ wide (1440x900)
//   - mw-split-board day + night @ narrow (820x1180)
// Finally one classic Pinkie-mode home capture through lib.mjs's
// captureShots, confirming that standalone apps/metre-web/src/styles/tokens.css's
// `--topbar-h: 48px` does not shift the classic UI.
//
// Usage (matches every other tools/pr-shots/*.mjs script's --out contract):
//   node --import tsx tools/pr-shots/470-webkit-p0.mjs --out <dir>

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureShots } from "./lib.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own `build.outDir` (`../../dist/metre-web`,
// `emptyOutDir: true`), same as 449-vparity.mjs.
const distDir = path.join(repoRoot, "dist", "metre-web");

console.log("470-webkit-p0: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}

function runSuite(themes, viewports) {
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
      themes,
      "--viewports",
      viewports,
      "--browser",
      "chromium",
    ],
    { stdio: "inherit" },
  );
}

console.log("470-webkit-p0: capturing mw-split-board night @ wide...");
runSuite("night", "wide");

console.log("470-webkit-p0: capturing mw-split-board day,night @ narrow...");
runSuite("day,night", "narrow");

console.log("470-webkit-p0: capturing classic Pinkie home...");
await captureShots({
  name: "470-classic-pinkie-home",
  route: "chat",
  widths: [1440],
  themes: ["light"],
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:project:dashboard:current",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [],
    methodResponses: {
      "skills.status": {
        workspaceDir: "/mock/workspace",
        managedSkillsDir: "/mock/skills",
        skills: [],
      },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    },
  },
  async setup({ page }) {
    await page
      .locator(".agent-chat__input textarea, openclaw-app")
      .first()
      .waitFor({ timeout: 30000 });
  },
});

console.log(`470-webkit-p0: done. shots in ${out}`);
