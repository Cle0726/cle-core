#!/usr/bin/env node
// win/kx9-polish-1207: three style-only fixes the coordinator spotted while
// reviewing screenshots (12-07 20:40).
//
//   1. cle-core ui (Pinkie mode): the model tag under an assistant reply
//      ("GPT-5.5") sat ~90px right of the reply text, because the hover-only
//      message-actions row (transparent but still laid out) was ordered first
//      in the footer. Now it goes after the meta row. Asserted below: the tag's
//      left edge must be within 8px of the reply text's left edge (Pinkie mode).
//   2. apps/metre-web composer: the thinking-tempo chip's "关闭" label and its
//      dot were 6px apart; now 10px.
//   3. apps/metre-web composer: the pixel cat sat on the card's top border;
//      it is now lifted 6px clear of it.
//
// Part 1 is captured through lib.mjs (Pinkie mode in CI: super-pinkie skin
// injections stacked on top). Parts 2 and 3 build apps/metre-web and drive
// metre-web-suite.mjs's mw-split-board scenario (the full shell with the real
// composer bar), day / night x wide / narrow, like vp-composer.mjs.
//
// No legacy injection is migrated here, so nothing is stubbed out. The "before"
// pictures are main's existing runs (see the PR description).
//
// Usage: node tools/pr-shots/polish-1207.mjs --out <dir>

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

// metre-web first: lib.mjs's bare-mode server sets NODE_ENV=development in this
// process, which would otherwise leak into the vite build (dev-mode Lit).
// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distDir = path.join(repoRoot, "dist", "metre-web");
console.log("polish-1207: building apps/metre-web...");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: path.join(repoRoot, "apps", "metre-web"),
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
  },
);
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distDir, "index.html")}`);
}
console.log("polish-1207: capturing mw-split-board (composer tempo chip + cat)...");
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
    "wide,narrow",
    "--browser",
    "chromium",
  ],
  { stdio: "inherit" },
);

// Same default as lib.mjs: CI runs Pinkie mode unless SHOTS_MODE=bare.
const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
const REPLY = "项目说明已查看：这是一个示例项目，结构清楚。";
const now = Date.now();

await captureShots({
  name: "polish-1207-model-tag",
  route: "chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:project:dashboard:current",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "请查看项目文件，并给我一个简短总结。" }],
        timestamp: now - 5000,
        __openclaw: { id: "user-1" },
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: REPLY }],
        stopReason: "stop",
        timestamp: now - 2000,
        __openclaw: { id: "answer-1" },
      },
    ],
  },
  async setup({ page }) {
    await page.getByText(REPLY, { exact: false }).first().waitFor();
    await page.locator(".chat-group.assistant .msg-meta__model").last().waitFor();
    // The fix only matters once the hover-only actions row is in the footer.
    await page
      .locator(".chat-group.assistant .chat-group-footer .pinkie-msg-row")
      .last()
      .waitFor({ state: "attached" });
    const g = await page.evaluate(
      (probe) => {
        const group = [...document.querySelectorAll(".chat-group.assistant")].at(-1);
        const box = (sel) => group?.querySelector(sel)?.getBoundingClientRect() ?? null;
        const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
        let node = null;
        for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
          if (cur.textContent?.includes(probe)) {
            node = cur;
            break;
          }
        }
        if (!node) {
          return null;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        const tag = box(".chat-group-footer .msg-meta__model");
        const time = box(".chat-group-footer .chat-group-timestamp");
        const actions = box(".chat-group-footer .pinkie-msg-row");
        if (!tag || !time || !actions) {
          return null;
        }
        return {
          textLeft: range.getBoundingClientRect().left,
          tagLeft: tag.left,
          tagRight: tag.right,
          timeLeft: time.left,
          actionsLeft: actions.left,
        };
      },
      REPLY.slice(0, 6),
    );
    if (!g) {
      throw new Error("polish-1207: reply text, model tag, timestamp or actions row not found");
    }
    const offset = Math.round(g.tagLeft - g.textLeft);
    console.log(
      `polish-1207: tag-text offset ${offset}px, tag ${Math.round(g.tagLeft)}-${Math.round(g.tagRight)}, time ${Math.round(g.timeLeft)}, actions ${Math.round(g.actionsLeft)}`,
    );
    // Both modes: the (hover-only) timestamp and actions row come after the tag.
    if (!(g.tagLeft < g.timeLeft) || g.tagRight > g.actionsLeft + 0.5) {
      throw new Error("polish-1207: model tag is not ahead of the timestamp and the actions row");
    }
    // Pinkie mode hides the sender name, so the tag must line up with the reply text.
    if (pinkie && Math.abs(offset) > 8) {
      throw new Error(`polish-1207: model tag is ${offset}px off the reply text's left edge`);
    }
  },
});

console.log(`polish-1207: done. shots in ${out}`);
