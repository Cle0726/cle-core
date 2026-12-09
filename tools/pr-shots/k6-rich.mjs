import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-rich] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const sessionKey = "agent:main:rich-shot";

const uiCard = JSON.stringify({
  title: "季度核心指标",
  text: "核心模块均已就绪，可选择下一步核查项：",
  cards: [
    { tag: "活跃率", title: "94.2%", text: "环比 +3.1%", button: "查看明细" },
    { tag: "平均响应", title: "1.4s", text: "延迟稳定", button: "对比基线" },
  ],
  checklist: [
    { text: "核心单测通过", done: true },
    { text: "零 !important 校验", done: true },
  ],
});
const followups = JSON.stringify(["查看各模块测试覆盖率", "导出本季度复盘简报"]);

const assistantText = [
  "好的，已为你生成交互卡片与可排序数据表：",
  "",
  "```ui",
  uiCard,
  "```",
  "",
  "| 模块 | 完成度 | 耗时 |",
  "| --- | --- | --- |",
  "| 作品库 | 100% | 12ms |",
  "| 资料预览 | 100% | 9ms |",
  "",
  "```followups",
  followups,
  "```",
].join("\n");

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理本季度核心指标卡片和后续建议。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantText }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now - 30_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "富文本卡片与追问",
          displayName: "富文本卡片与追问",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
          lastMessagePreview: "好的，已为你生成交互卡片与可排序数据表",
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-rich",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    // Block only this PR's legacy rich files; laolao-rich-chart.* stays live.
    await page.route(/\/laolao-rich\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-rich\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
    await page.reload();

    await page
      .getByText("好的，已为你生成交互卡片与可排序数据表")
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    const flags = await page.evaluate(() => ({
      rich: window["__laolaoRich"] === true,
      scan: typeof window["__laolaoRichApi"]?.scan === "function",
    }));
    assert.equal(flags.rich, true, 'window["__laolaoRich"] should be true');
    assert.equal(flags.scan, true, 'window["__laolaoRichApi"].scan should be a function');

    const ui = page.locator(".pk-rich--ui").first();
    await ui.waitFor({ state: "visible", timeout: 15_000 });
    const follow = page.locator(".pk-follow").first();
    await follow.waitFor({ state: "visible", timeout: 15_000 });

    const uiText = (await ui.textContent()) ?? "";
    assert.ok(uiText.includes("季度核心指标"), ".pk-rich--ui should contain the card title");
    assert.ok(uiText.includes("94.2%"), ".pk-rich--ui should contain the metric value");

    const followText = (await follow.textContent()) ?? "";
    assert.ok(followText.includes("导出本季度复盘简报"), ".pk-follow should contain the follow-up");

    const sortableTables = await page.locator("table[data-pk-sort]").count();
    assert.ok(sortableTables > 0, "table[data-pk-sort] should exist (sortable table enhanced)");
  },
});
