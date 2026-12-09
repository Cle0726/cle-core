// K6: laolao-divider.css + laolao-motion-system.css migrated into cle-core
// (ui/src/styles/boot/892-motion-system.css and 893-divider.css).
// Blocked legacy injection (200, empty body): laolao-divider.css, laolao-motion-system.css, plus the five
// legacy skin sheets that cle-core#653 replaces: while those still load, their important-flag rules
// decide the cascade and the native port cannot be seen at all.
// laolao-night.css is NOT blocked (cle-core#653 Option B keeps it legacy until night-skin is
// migrated). In the dark theme its ID-specificity important rules still own the chat bubbles
// (user bubble 1px border, assistant bubble gradient + shadow); the legacy divider used to beat
// them with :not(#p1):not(#p2):not(#p3), the native port (no important flag) cannot. So the
// bubble checks are per theme: light asserts the native divider look, dark asserts what
// laolao-night actually paints. Thread veil, the turn separator and motion tokens are native
// in both themes.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const SHOT_NAME = "k6-divider-motion";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log(
    `[${SHOT_NAME}] skip: SHOTS_MODE=${process.env.SHOTS_MODE} (only runs in pinkie mode)`,
  );
  process.exit(0);
}

const BLOCKED = [
  "laolao-divider.css",
  "laolao-motion-system.css",
  "laolao-theme.css",
  "laolao-ui-subtraction.css",
  "laolao-redesign.css",
  "laolao-platform-surface.css",
];

const now = Date.now();
const text = (t) => [{ type: "text", text: t }];
const hitsByPage = new WeakMap();

await captureShots({
  name: SHOT_NAME,
  route: "chat",
  widths: [1440, 820],
  scenario: {
    sessionKey: "agent:project:k6-divider-motion",
    assistantName: "Pinkie",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      { role: "user", content: text("看一下项目说明。"), timestamp: now - 90_000 },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: text("好的，项目说明在 README 里，主要讲了安装和打包两件事。"),
        stopReason: "stop",
        timestamp: now - 80_000,
      },
      {
        role: "user",
        content: text("再列一下**待办**：\n\n- 复核日夜主题\n- 检查窄屏侧栏"),
        timestamp: now - 70_000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: text("待办有两项：日夜主题对比度复核、820px 窄屏侧栏展开收起。"),
        stopReason: "stop",
        timestamp: now - 60_000,
      },
    ],
  },
  async prepare({ page }) {
    const hits = new Map(BLOCKED.map((file) => [file, 0]));
    hitsByPage.set(page, hits);
    for (const file of BLOCKED) {
      await page.route(`**/${file}*`, async (route) => {
        hits.set(file, hits.get(file) + 1);
        await route.fulfill({ status: 200, contentType: "text/css", body: "" });
      });
    }
  },
  async setup({ page, theme }) {
    await page.locator(".chat-thread-inner > .chat-group.user").nth(1).waitFor({ timeout: 30_000 });
    const hits = hitsByPage.get(page);
    for (const [file, n] of hits) {
      assert.ok(n > 0, `${file} was never requested (block not exercised)`);
    }
    const got = await page.evaluate(() => {
      const thread =
        document.querySelector(".chat-main > .chat-thread") ||
        document.querySelector(".chat-thread");
      const users = [...document.querySelectorAll(".chat-thread-inner > .chat-group.user")];
      const userBubble = users[0]?.querySelector(".chat-bubble:not(.chat-bubble--tool-shell)");
      const aBubble = document.querySelector(
        ".chat-group.assistant .chat-bubble:not(.chat-bubble--tool-shell)",
      );
      const cs = (el, pe) => (el ? getComputedStyle(el, pe) : null);
      const aGroup = document.querySelector(".chat-thread-inner > .chat-group.assistant");
      const left = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null);
      return {
        sheets: Array.from(document.styleSheets, (sheet) =>
          sheet.href ? new URL(sheet.href).pathname : "(inline)",
        ),
        threadBg: cs(thread)?.backgroundImage || "",
        userBorderRight: cs(userBubble)?.borderRightWidth || "",
        userBorderStyle: cs(userBubble)?.borderRightStyle || "",
        userBorderTop: cs(userBubble)?.borderTopWidth || "",
        assistantBg: cs(aBubble)?.backgroundImage || "",
        assistantShadow: cs(aBubble)?.boxShadow || "",
        star: cs(users[1], "::after")?.content || "",
        firstStar: cs(users[0], "::after")?.display || "",
        textLeft: left(
          aGroup?.querySelector(".chat-bubble:not(.chat-bubble--tool-shell) .chat-text"),
        ),
        modelLeft: left(aGroup?.querySelector(".chat-group-footer .msg-meta__model")),
        motionFast: getComputedStyle(document.documentElement)
          .getPropertyValue("--motion-fast")
          .trim(),
      };
    });
    // Emit computed values even if a later cascade assertion fails.
    console.log(`[${SHOT_NAME}] cascade ${theme}: ${JSON.stringify(got)}`);
    assert.match(got.threadBg, /linear-gradient/, `reading veil missing: ${got.threadBg}`);
    assert.equal(got.userBorderStyle, "solid", "user message rule style");
    if (theme === "dark") {
      // laolao-night.css (legacy, Option B) owns the bubbles at night; see the header comment.
      assert.equal(got.userBorderRight, "1px", "night: laolao-night user bubble border");
      assert.equal(got.userBorderTop, "1px", "night: laolao-night border is on every side");
      assert.match(got.assistantBg, /linear-gradient/, "night: laolao-night assistant gradient");
      assert.notEqual(got.assistantShadow, "none", "night: laolao-night assistant shadow");
    } else {
      assert.equal(got.userBorderRight, "3px", "user message pink rule");
      assert.equal(got.userBorderTop, "0px", "user message has only the right rule");
      assert.equal(got.assistantBg, "none", "assistant bubble must be flat");
      assert.equal(got.assistantShadow, "none", "assistant bubble must have no shadow");
    }
    assert.equal(got.star, '"✦"', "turn separator ✦");
    assert.equal(got.firstStar, "none", "no separator before the first turn");
    assert.match(got.motionFast, /^(160ms|0?\.16s)$/, "motion fast token resolves to 160 ms");
    // cle-core#702 coordinator 09:25: the footer model chip starts at the reply text's left edge,
    // not after the hover-only (opacity 0, still laid out) timestamp.
    assert.ok(
      got.textLeft !== null && got.modelLeft !== null,
      "assistant text + model chip rendered",
    );
    assert.ok(
      Math.abs(got.modelLeft - got.textLeft) <= 6,
      `model chip x=${got.modelLeft} must align with reply text x=${got.textLeft}`,
    );
    console.log(
      `[${SHOT_NAME}] blocked ${[...hits.keys()].join(", ")}; checks ok ${JSON.stringify(got)}`,
    );
  },
});
