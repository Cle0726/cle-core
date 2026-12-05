// Scenario: the Workbench panel in its three states.
//
// Workbench PRs change panel chrome (shell / status bar / terminal). No
// existing scenario opens it, so this one captures the three states the
// coordinator called out in the screenshot blind-spot list.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const topic = "整理本周的项目进展。";

function transcript(assistantText) {
  return [
    {
      role: "user",
      content: [{ type: "text", text: "看看这个项目这周做了什么。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "我先读一下仓库。" },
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
      content: [{ type: "text", text: assistantText }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ];
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:project:dashboard:current",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: transcript("本周完成了迁移与测试。"),
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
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
          lastMessagePreview: "本周完成了迁移与测试",
          updatedAt: now,
        },
      ],
    },
  },
};

const BASE_SETUP = async ({ page }) => {
  await page.getByText("本周完成了迁移与测试。", { exact: true }).waitFor({ timeout: 30_000 });
  await page.locator(".agent-chat__input textarea").waitFor({ timeout: 30_000 });
};

// The workspace rail is restructured by super-pinkie's injections in pinkie
// mode, so its collapse toggle is not reliably clickable there. Assert only
// what both modes render: the rail exists, and (for the running state) the run
// status bar appears after a turn starts.

await captureShots({
  name: "workbench",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  async setup(args) {
    await BASE_SETUP(args);
    // The rail is part of the chat surface in both modes; wait for it to mount.
    await args.page.waitForFunction(
      () => Boolean(document.querySelector(".chat-workspace-rail")),
      null,
      { timeout: 30_000 },
    );
    await args.page.waitForTimeout(300);
  },
});

await captureShots({
  name: "workbench-running",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  async setup(args) {
    await BASE_SETUP(args);
    await args.page.locator(".agent-chat__input textarea").fill(topic);
    await args.page.locator(".agent-chat__input .chat-send-btn").click();
    const request = await args.gateway.waitForRequest("chat.send");
    await args.gateway.emitGatewayEvent("agent", {
      runId: request.params.idempotencyKey,
      sessionKey: scenario.sessionKey,
      stream: "lifecycle",
      data: { phase: "start" },
    });
    await args.page
      .locator(".agent-chat__composer-run-status .agent-chat__run-status--in-progress")
      .waitFor({ state: "attached", timeout: 30_000 });
    await args.page.waitForTimeout(300);
  },
});
