// K6-26: laolao-metre-display.css completed in cle-core (ui/src/styles/chat/metre-display.css).
// Blocked legacy injection (200, empty body): laolao-metre-display.css. Metre mode comes from the
// session key (agent:metre:*). Asserts the ported rules on the real page: wide-table minimum column
// widths (B-M1) and the user footer room beside the key row (T3#6).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const SHOT_NAME = "k6-metre-display";
const BLOCKED = "laolao-metre-display.css";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log(
    `[${SHOT_NAME}] skip: SHOTS_MODE=${process.env.SHOTS_MODE} (only runs in pinkie mode)`,
  );
  process.exit(0);
}

const now = Date.now();
const text = (t) => [{ type: "text", text: t }];
const TABLE = [
  "| 方案 | 速度 | 成本 | 风险 | 备注 |",
  "|---|---|---|---|---|",
  "| 甲 | 快 | 高 | 低 | 适合首发版本，说明文字比较长 |",
  "| 乙 | 中 | 中 | 中 | 适合第二阶段 |",
].join("\n");
const hitsByPage = new WeakMap();

await captureShots({
  name: SHOT_NAME,
  route: "chat",
  widths: [1440, 820],
  scenario: {
    sessionKey: "agent:metre:main",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      { role: "user", content: text("列一张五个方案的对比表。"), timestamp: now - 60_000 },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: text(`好的：\n\n${TABLE}`),
        stopReason: "stop",
        timestamp: now - 50_000,
      },
      { role: "user", content: text("好，再看看第二阶段。"), timestamp: now - 40_000 },
    ],
  },
  async prepare({ page }) {
    const hits = { n: 0 };
    hitsByPage.set(page, hits);
    await page.route(`**/${BLOCKED}*`, async (route) => {
      hits.n += 1;
      await route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  },
  async setup({ page }) {
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
    await page.evaluate((board) => window[board]?.close?.(), "__pinkieMetreBoard");
    await page.locator(".chat-group.assistant .chat-text table").waitFor({ timeout: 30_000 });
    await page
      .locator(".chat-group.user .pinkie-msg-row")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });
    assert.ok(hitsByPage.get(page).n > 0, `${BLOCKED} was never requested (block not exercised)`);
    const got = await page.evaluate(() => {
      const table = document.querySelector(".chat-group.assistant .chat-text table");
      const cells = table?.rows[0] ? [...table.rows[0].cells] : [];
      const user = [...document.querySelectorAll(".chat-group.user")].find((g) =>
        g.querySelector(".pinkie-msg-row"),
      );
      return {
        cellMinWidths: cells.map((c) => getComputedStyle(c).minWidth),
        footerPadRight: user
          ? getComputedStyle(user.querySelector(".chat-group-footer") || user).paddingRight
          : "",
      };
    });
    assert.deepEqual(
      got.cellMinWidths,
      ["84px", "84px", "196px", "196px", "196px"],
      "B-M1 column widths",
    );
    assert.equal(got.footerPadRight, "62px", "T3#6 footer room beside the key row");
    await page.locator(".chat-group.assistant .chat-text table").scrollIntoViewIfNeeded();
    console.log(`[${SHOT_NAME}] blocked ${BLOCKED}; checks ok ${JSON.stringify(got)}`);
  },
});
