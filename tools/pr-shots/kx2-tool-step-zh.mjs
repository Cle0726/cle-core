// 碧琪步骤行中文化：历史里的 web_search 行没有存下参数，合并行头会退回去读
// 工具行说明（英文共用显示层给的 `for "…"`）。修好后应显示
// 「搜了 1 次网页：上海今天天气」，不再是「搜了 1 次网页 for "上海今天天气"」。
// 改动在 ui/src/lib/cle-signature/tool-detail-zh.ts + stage-controller.ts。
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const now = Date.now();

await captureShots({
  name: "kx2-tool-step-zh",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:chat:main",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "上海今天天气怎么样？" }],
        timestamp: now - 6000,
      },
      {
        role: "assistant",
        content: [
          { type: "text", text: "我查一下。" },
          {
            type: "toolCall",
            id: "search-1",
            name: "web_search",
            arguments: { query: "上海今天天气" },
          },
        ],
        stopReason: "toolUse",
        timestamp: now - 5000,
      },
      {
        role: "toolResult",
        toolCallId: "search-1",
        toolName: "web_search",
        content: "上海：多云，12–17°C，东北风 3 级。",
        timestamp: now - 4000,
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "search-2",
            name: "web_search",
            arguments: { query: "上海 明天 降雨概率", count: 3 },
          },
        ],
        stopReason: "toolUse",
        timestamp: now - 3800,
      },
      {
        // 结果为空：工具行说明位放的是共用显示层的 `for "…" (top 3)`
        role: "toolResult",
        toolCallId: "search-2",
        toolName: "web_search",
        content: "",
        timestamp: now - 3600,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "上海今天多云，12–17°C，东北风 3 级，出门带件外套就行。" }],
        stopReason: "stop",
        timestamp: now - 3000,
      },
    ],
  },
  setup: async ({ page }) => {
    const card = page.locator("details.pinkie-process").first();
    await card.waitFor({ state: "attached", timeout: 30000 });
    await card.evaluate((el) => {
      el.open = true;
    });
    const heads = page.locator("details.pinkie-process .cle-run");
    await heads.first().waitFor({ timeout: 15000 });
    const texts = (await heads.allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
    console.log(`kx2-tool-step-zh run heads: ${JSON.stringify(texts)}`);
    assert.ok(
      texts.some((t) => t.includes("搜了")),
      `no search run head: ${texts}`,
    );
    for (const t of texts) {
      assert.doesNotMatch(t, /\bfor\b|\boutput\b/, `run head still has English: ${t}`);
    }
    await heads.first().scrollIntoViewIfNeeded();
  },
});
