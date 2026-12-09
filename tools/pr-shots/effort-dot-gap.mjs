// Composer toolbar thinking-effort chip (「• 关闭」): dot-to-label spacing
// (ui/src/styles/boot/010-effort-dot-gap.css).
//
// Nothing is blocked: the chip and its dot are drawn by whichever owner is
// live (legacy laolao-model-picker.js / laolao-metre-skin.css on main); this
// change only moves the label start. For every pass the script measures the
// chip in the real page: the dot is the chip's ::before box (left + width from
// computed style, offset by the chip's border), the label start is the
// left edge of .pinkie-external-tier. It fails unless the label reads 关闭 and,
// whenever a dot is drawn, the label starts at least 4px past the dot's right
// edge.
//
// Passes:
//   effort-dot-gap-pinkie-*         Pinkie skin, project mode, 1440 / 820,
//     day / night (logs dot: none when the skin draws no dot).
//   effort-dot-gap-metre-pinkie-*   Metre skin (entered through an
//     agent:metre:* session, the way the product does it), 1440 / 820, day /
//     night; additionally fails if no dot is drawn, Metre is not up or a
//     Pinkie mode label is visible.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const CHIP = ".agent-chat__input .pinkie-effort-trigger";
const PINKIE_MODE_LABELS = ["唠嗑模式", "项目模式", "想法模式", "学习模式", "无限制模式"];
const MIN_GAP = 4;

function scenarioFor(sessionKey, agentId) {
  return {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "把昨天的笔记整理一下。" }],
        timestamp: now - 130_000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "好的，已经按日期整理好了。" }],
        stopReason: "stop",
        timestamp: now - 120_000,
      },
    ],
    methodResponses: {
      "skills.status": {
        workspaceDir: "/mock/workspace",
        managedSkillsDir: "/mock/skills",
        skills: [],
      },
      // metre-lock would send a locked Metre back to chat.
      "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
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
            label: "整理笔记",
            displayName: "整理笔记",
            model: "gpt-5.5",
            modelProvider: "openai",
            lastMessagePreview: "已经按日期整理好了。",
            updatedAt: now,
          },
        ],
      },
    },
  };
}

async function assertMetreClean(page) {
  const isMetre = await page.evaluate(
    () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
  );
  if (!isMetre) {
    throw new Error("data-laolao-mode left Metre before the screenshot");
  }
  for (const label of PINKIE_MODE_LABELS) {
    const found = page.getByText(label, { exact: true });
    for (let i = 0; i < (await found.count()); i += 1) {
      if (await found.nth(i).isVisible()) {
        throw new Error(`Pinkie mode label "${label}" is visible in Metre mode`);
      }
    }
  }
}

async function measure({ page, tag, requireDot }) {
  // lib.mjs waits for #laolao-splash to hide *after* setup; measure after it.
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(`${CHIP} .pinkie-external-tier`).first().waitFor({ timeout: 30_000 });
  // Park the pointer away from the toolbar: hover widens the chip's right padding.
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);

  const m = await page.evaluate((chipSel) => {
    const chip = document.querySelector(chipSel);
    const tier = chip?.querySelector(".pinkie-external-tier");
    if (!chip || !tier) {
      return null;
    }
    const box = chip.getBoundingClientRect();
    const style = getComputedStyle(chip);
    const dot = getComputedStyle(chip, "::before");
    const drawn =
      dot.content !== "none" &&
      dot.content !== "normal" &&
      dot.display !== "none" &&
      dot.position === "absolute" &&
      Number.parseFloat(dot.width) > 0;
    const dotLeft =
      box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(dot.left);
    const dotRight = dotLeft + Number.parseFloat(dot.width);
    const labelLeft = tier.getBoundingClientRect().left;
    return {
      mode: document.documentElement.getAttribute("data-laolao-mode"),
      label: (tier.textContent || "").trim(),
      chipLeft: Math.round(box.left * 10) / 10,
      paddingLeft: style.paddingLeft,
      dot: drawn
        ? { left: Math.round(dotLeft * 10) / 10, right: Math.round(dotRight * 10) / 10 }
        : "none",
      labelLeft: Math.round(labelLeft * 10) / 10,
      gap: drawn ? Math.round((labelLeft - dotRight) * 10) / 10 : null,
    };
  }, CHIP);
  console.log(`[effort-dot-gap] ${tag} ${JSON.stringify(m)}`);

  if (!m) {
    throw new Error("effort chip not found in the composer toolbar");
  }
  if (m.label !== "关闭") {
    throw new Error(`effort chip reads "${m.label}", expected 关闭`);
  }
  if (requireDot && m.dot === "none") {
    throw new Error("Metre effort chip drew no tempo dot");
  }
  if (m.gap !== null && m.gap < MIN_GAP) {
    throw new Error(`dot and label ${m.gap}px apart, need >= ${MIN_GAP}px`);
  }
}

// Pinkie skin, project mode.
const pinkieKey = "agent:project:main";
await captureShots({
  name: "effort-dot-gap",
  route: "chat",
  scenario: scenarioFor(pinkieKey, "project"),
  async setup({ page, width, theme }) {
    await measure({ page, tag: `pinkie ${width}-${theme}`, requireDot: false });
  },
});

// Metre skin.
const metreKey = "agent:metre:main";
await captureShots({
  name: "effort-dot-gap-metre",
  route: "chat",
  scenario: scenarioFor(metreKey, "metre"),
  async setup({ page, width, theme }) {
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
    await page.evaluate((board) => window[board]?.close?.(), "__pinkieMetreBoard");
    await measure({ page, tag: `metre ${width}-${theme}`, requireDot: true });
    await assertMetreClean(page);
  },
});
