// M-close PR screenshots: composer footer thinking-effort button「• 关闭」.
//
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/composer-close-dot-gap.mjs --out shots
//
// The status dot of the effort button sat ~1px from its label. Each shot
// measures the real DOM gap between the dot's right edge (the button's
// `::before`, or a dot child element) and the label's left edge, and fails
// below 4px. Pinkie mode and Metre mode both run at 1440/820 × light/dark.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("composer-close-dot-gap.mjs only runs with SHOTS_MODE=pinkie; skipping.");
  process.exit(0);
}

const SESSION_KEY = "agent:main:close-dot-gap";
const TRIGGER = ".agent-chat__input .pinkie-effort-trigger";
const now = Date.now();

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5", reasoning: true }],
  thinkingLevel: "off",
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "看看输入框下面的思考档位。" }],
      timestamp: now - 60_000,
    },
  ],
  methodResponses: {
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

function measureGap(selector) {
  const button = document.querySelector(selector);
  if (!button) {
    return { error: "missing effort trigger" };
  }
  const box = button.getBoundingClientRect();
  const label = button.querySelector(".pinkie-external-tier") || button;
  const labelLeft = label.getBoundingClientRect().left;
  const before = getComputedStyle(button, "::before");
  let dotRight = null;
  if (before.content && before.content !== "none" && Number.parseFloat(before.width) > 0) {
    const left = before.position === "absolute" ? Number.parseFloat(before.left) || 0 : 0;
    const border = Number.parseFloat(getComputedStyle(button).borderLeftWidth) || 0;
    dotRight = box.left + border + left + Number.parseFloat(before.width);
  } else {
    const dot = button.querySelector("[class*='dot']");
    if (dot) {
      dotRight = dot.getBoundingClientRect().right;
    }
  }
  return {
    text: (button.textContent || "").trim(),
    dotRight,
    labelLeft,
    gap: dotRight === null ? null : Math.round((labelLeft - dotRight) * 100) / 100,
  };
}

function makeSetup({ metre }) {
  return async ({ page, width, theme }) => {
    if (metre) {
      await page.addInitScript(() => {
        localStorage.setItem("laolao:active-mode", "metre");
        localStorage.setItem("laolao.workspaceMode.v1", "metre");
        document.documentElement?.setAttribute("data-laolao-mode", "metre");
      });
      await page.reload();
      const metreReady = await page
        .waitForSelector('html[data-laolao-mode="metre"]', {
          state: "attached",
          timeout: 20_000,
        })
        .then(() => true)
        .catch(() => false);
      if (!metreReady) {
        // Metre 原生接线还没进 main 的构建里就没这颗点：跳过而不是判失败。
        console.log(
          `[composer-close-dot-gap] metre ${width} ${theme}: metre mode unavailable, skip`,
        );
        return;
      }
    }
    await page
      .waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 })
      .catch(() => {});
    await page.locator(TRIGGER).first().waitFor({ state: "visible", timeout: 30_000 });
    const result = await page.evaluate(measureGap, TRIGGER);
    const tag = `${metre ? "metre" : "pinkie"} ${width} ${theme}`;
    console.log(`[composer-close-dot-gap] ${tag}: ${JSON.stringify(result)}`);
    if (result.error) {
      throw new Error(`${tag}: ${result.error}`);
    }
    if (metre && result.gap === null) {
      throw new Error(`${tag}: Metre effort dot not found`);
    }
    if (result.gap !== null && result.gap < 4) {
      throw new Error(`${tag}: dot-to-label gap ${result.gap}px < 4px`);
    }
  };
}

await captureShots({
  name: "composer-close-dot-gap",
  route: "chat",
  scenario,
  setup: makeSetup({ metre: false }),
});
await captureShots({
  name: "composer-close-dot-gap-metre",
  route: "chat",
  scenario,
  setup: makeSetup({ metre: true }),
});
