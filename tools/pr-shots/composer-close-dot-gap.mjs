// M-close PR screenshots: composer footer thinking-effort button「• 关闭」.
//
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/composer-close-dot-gap.mjs --out shots
//
// The status dot of the effort button sat ~1px from its label. Each shot
// measures the real DOM gap between the dot's right edge (the button's
// `::before`, or a dot child element) and the label's left edge, and fails
// below 4px. Unlike the baseline effort-dot-gap scenario, also check Metre's
// 6px upper bound while the hover affordance expands the right padding.
// Pinkie mode and Metre mode both run at 1440/820 × light/dark.

import { assertNoPinkieModeLabel, captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("composer-close-dot-gap.mjs only runs with SHOTS_MODE=pinkie; skipping.");
  process.exit(0);
}

const TRIGGER = ".agent-chat__input .pinkie-effort-trigger";
const now = Date.now();

function scenarioFor(metre) {
  const agentId = metre ? "metre" : "project";
  const sessionKey = metre ? "agent:metre:main" : "agent:project:main";
  return {
    sessionKey,
    assistantName: "Pinkie",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "看看输入框下面的思考档位。" }],
        timestamp: now - 60_000,
      },
    ],
    methodResponses: {
      // The mock gateway reads thinkingLevel from sessions.list, not the top-level scenario.
      "sessions.list": {
        count: 1,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [
          {
            key: sessionKey,
            agentId,
            kind: "direct",
            model: "gpt-5.5",
            modelProvider: "openai",
            thinkingLevel: "off",
            updatedAt: now,
          },
        ],
      },
      "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "exec.approval.list": { approvals: [] },
      "plugin.approval.list": { approvals: [] },
    },
  };
}

function measureGapOnButton(button) {
  const box = button.getBoundingClientRect();
  const label = button.querySelector(".pinkie-external-tier");
  if (!label) {
    return { error: "missing effort label" };
  }
  const labelLeft = label.getBoundingClientRect().left;
  const before = getComputedStyle(button, "::before");
  let dotRight = null;
  if (
    before.content &&
    before.content !== "none" &&
    before.content !== "normal" &&
    before.display !== "none"
  ) {
    const left = Number.parseFloat(before.left);
    const width = Number.parseFloat(before.width);
    if (
      before.position !== "absolute" ||
      !Number.isFinite(left) ||
      !Number.isFinite(width) ||
      width <= 0 ||
      before.visibility !== "visible" ||
      Number(before.opacity) === 0
    ) {
      return { error: "missing or unmeasurable tempo dot" };
    }
    const border = Number.parseFloat(getComputedStyle(button).borderLeftWidth);
    dotRight = box.left + border + left + width;
  } else {
    const dot = button.querySelector("[class*='dot']");
    if (dot?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      const rect = dot.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        dotRight = rect.right;
      }
    }
  }
  return {
    text: (label.textContent || "").trim(),
    mode: document.documentElement.dataset.laolaoMode,
    hovered: button.matches(":hover"),
    dotRight,
    labelLeft,
    gap: dotRight === null ? null : Math.round((labelLeft - dotRight) * 100) / 100,
  };
}

async function checkGap(trigger, tag, metre, hovered) {
  const result = await trigger.evaluate(measureGapOnButton);
  console.log("[composer-close-dot-gap] " + tag, result);
  if (result.error || result.text !== "关闭") {
    throw new Error(tag + ": " + (result.error || "expected 关闭, got " + result.text));
  }
  if (result.mode !== (metre ? "metre" : "project")) {
    throw new Error(tag + ": unexpected mode " + result.mode);
  }
  if (result.hovered !== hovered) {
    throw new Error(tag + ": wrong hover state");
  }
  if (metre && result.gap === null) {
    throw new Error(tag + ": Metre effort dot not found");
  }
  if (
    result.gap !== null &&
    (!Number.isFinite(result.gap) || result.gap < 4 || (metre && result.gap > 6))
  ) {
    throw new Error(tag + ": unexpected dot-to-label gap " + result.gap + "px");
  }
}

for (const metre of [false, true]) {
  await captureShots({
    name: metre ? "composer-close-dot-gap-metre" : "composer-close-dot-gap",
    route: "chat",
    scenario: scenarioFor(metre),
    async setup({ page, width, theme }) {
      const tag = [metre ? "metre" : "pinkie", width, theme].join(" ");
      await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
      if (metre) {
        await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
        await page.evaluate((board) => window[board]?.close?.(), "__pinkieMetreBoard");
        await assertNoPinkieModeLabel(page);
      }
      const trigger = page.locator(TRIGGER).first();
      await trigger
        .locator(".pinkie-external-tier")
        .filter({ hasText: /^\s*关闭\s*$/ })
        .waitFor({ state: "visible", timeout: 30_000 });
      await page.mouse.move(5, 5);
      await checkGap(trigger, tag + " rest", metre, false);
      await trigger.hover();
      await trigger.evaluate(async (button) => {
        await Promise.all(
          button
            .getAnimations()
            .filter((a) => a instanceof CSSTransition)
            .map((a) => a.finished),
        );
      });
      await checkGap(trigger, tag + " hover", metre, true);
    },
  });
}
