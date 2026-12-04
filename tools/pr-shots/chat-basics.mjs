import { captureShots } from "./lib.mjs";

const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "请查看项目文件，并给我一个简短总结。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "我先查看项目说明。" },
        { type: "toolCall", id: "read-1", name: "read", arguments: { path: "README.md" } },
      ],
      stopReason: "toolUse",
      timestamp: now - 4000,
    },
    {
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "read",
      content: "# 项目说明\n这是一个示例项目。",
      timestamp: now - 3000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "项目说明已查看：这是一个示例项目。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: "main",
          kind: "direct",
          label: "Main",
          displayName: "Main",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
        {
          key: "agent:main:project",
          kind: "direct",
          label: "项目讨论",
          displayName: "项目讨论",
          updatedAt: now - 10000,
        },
        {
          key: "agent:main:notes",
          kind: "direct",
          label: "日常笔记",
          displayName: "日常笔记",
          updatedAt: now - 20000,
        },
      ],
    },
  },
};

await captureShots({
  name: "chat-basics",
  route: "chat",
  scenario,
  async setup({ page, gateway }) {
    await page
      .getByText("项目说明已查看：这是一个示例项目。", { exact: true })
      .waitFor({ timeout: 30_000 });
    await page.locator(".sidebar-recent-session").first().waitFor();
    const model = page
      .locator("details.msg-meta")
      .filter({ has: page.locator(".msg-meta__model") })
      .first();
    await model.locator("summary").click();
    await model.locator(".msg-meta__model").waitFor();
    const card = page.locator(".pinkie-process").first();
    await card.waitFor();
    if (!(await card.evaluate((node) => node.open))) await card.locator("summary").click();
    await card.locator(".chat-timeline-tool-row").first().waitFor({ state: "attached" });
    await card.locator(".chat-tool-msg-summary").first().waitFor();
    await page.locator(".agent-chat__input textarea").fill("接下来请继续整理重点。");
    await page.locator(".agent-chat__input .chat-send-btn").click();
    await gateway.waitForRequest("chat.send");
    await page
      .locator(".agent-chat__composer-run-status .agent-chat__run-status--in-progress")
      .waitFor();
  },
});

if ((process.env.SHOTS_MODE || "pinkie") === "pinkie") {
  await captureShots({
    name: "settings",
    route: "chat",
    scenario,
    widths: [1440],
    themes: ["light"],
    async setup({ page }) {
      await page.locator('a.sidebar-footer-icon[aria-label="??"]').click({ timeout: 30000 });
      await page.locator("#laolao-user-settings:not([hidden])").waitFor();
    },
  });
  await captureShots({
    name: "skills",
    route: "skills",
    scenario,
    widths: [1440],
    themes: ["light"],
    async setup({ page }) {
      await page.locator("openclaw-app").waitFor({ timeout: 30000 });
    },
  });
}
