import { captureShots } from "./lib.mjs";

const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:project:dashboard:current",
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
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: "agent:project:dashboard:current",
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "项目说明已查看",
          updatedAt: now,
        },
        {
          key: "agent:project:dashboard:project",
          agentId: "project",
          kind: "direct",
          label: "项目讨论",
          displayName: "项目讨论",
          lastMessagePreview: "项目讨论记录",
          updatedAt: now - 10000,
        },
        {
          key: "agent:project:dashboard:notes",
          agentId: "project",
          kind: "direct",
          label: "日常笔记",
          displayName: "日常笔记",
          lastMessagePreview: "日常笔记记录",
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
    await page.locator(".sidebar-recent-session").first().waitFor({ state: "attached" });
    // Tolerate both meta layouts: older cores render the label inside a
    // details.msg-meta popover (needs a summary click); newer cores render a
    // plain span.msg-meta__summary row with no details wrapper to expand.
    const modelLabel = page.locator(".msg-meta__model").first();
    await modelLabel.waitFor({ state: "attached" });
    const metaDetails = page.locator("details.msg-meta").filter({ has: modelLabel }).first();
    if (await metaDetails.count()) {
      await metaDetails.locator("summary").click();
    }
    await modelLabel.waitFor();
    const card = page.locator(".pinkie-process").first();
    await card.waitFor();
    if (!(await card.evaluate((node) => node.open))) await card.locator("summary").click();
    await card.locator(".chat-timeline-tool-row").first().waitFor({ state: "attached" });
    if ((process.env.SHOTS_MODE || "pinkie") === "pinkie") {
      await card.locator(".cle-run").first().waitFor();
      await page
        .locator("#laolao-session-manager .sidebar-recent-session")
        .first()
        .waitFor({ state: "attached" });
    } else {
      await card.locator(".chat-tool-msg-summary").first().waitFor();
    }
    await page.locator(".agent-chat__input textarea").fill("接下来请继续整理重点。");
    await page.locator(".agent-chat__input .chat-send-btn").click();
    const request = await gateway.waitForRequest("chat.send");
    if ((process.env.SHOTS_MODE || "pinkie") === "pinkie") {
      await gateway.emitGatewayEvent("agent", {
        runId: request.params.idempotencyKey,
        sessionKey: scenario.sessionKey,
        stream: "lifecycle",
        data: { phase: "start" },
      });
      await page.locator(".pinkie-process .cle-status").first().waitFor();
    }
    await page
      .locator(".agent-chat__composer-run-status .agent-chat__run-status--in-progress")
      .waitFor({
        state: (process.env.SHOTS_MODE || "pinkie") === "pinkie" ? "attached" : "visible",
      });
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
      await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30000 });
      await page.locator("#laolao-user-settings:not([hidden])").waitFor();
    },
  });
  await captureShots({
    name: "skills",
    route: "skills",
    scenario,
    widths: [1440],
    themes: ["light"],
    async setup({ page, gateway }) {
      await page.locator("openclaw-skills-page").waitFor({ timeout: 30000 });
      await gateway.waitForRequest("skills.status");
      await page
        .getByText(/No skills found|\u6ca1\u6709\u627e\u5230\u6280\u80fd/)
        .first()
        .waitFor();
      await page.locator(".pk-skill-install").waitFor({ timeout: 30000 });
    },
  });
}
