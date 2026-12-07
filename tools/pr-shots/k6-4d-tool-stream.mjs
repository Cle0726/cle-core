import { captureShots } from "./lib.mjs";

// K6-4d: tool-stream kind dots (data-tool-kind colored .chat-tool-dot) + the
// live pulsing badge on the last in-progress tool row. No existing scenario
// exercises a multi-kind, still-running tool group, so this one builds one:
// history ends on an assistant turn that already ran a search + a read, then
// the setup sends a follow-up and drives the gateway through a live `exec`
// tool call so the shot shows every kind dot plus the live badge together.
const now = Date.now();

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:project:dashboard:current",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "查一下仓库里最近的改动，再读一下说明文件。" }],
      timestamp: now - 9000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "我先搜索一下相关改动。" },
        {
          type: "toolCall",
          id: "search-1",
          name: "web_search",
          arguments: { query: "cle-core 最近改动" },
        },
      ],
      stopReason: "toolUse",
      timestamp: now - 8000,
    },
    {
      role: "toolResult",
      toolCallId: "search-1",
      toolName: "web_search",
      content: "找到 3 条相关结果。",
      timestamp: now - 7000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "再读一下说明文件确认。" },
        { type: "toolCall", id: "read-1", name: "read", arguments: { path: "README.md" } },
      ],
      stopReason: "toolUse",
      timestamp: now - 6000,
    },
    {
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "read",
      content: "# 项目说明\n这是一个示例项目。",
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "已经查完了：有 3 条相关改动，说明文件也确认过了。" }],
      stopReason: "stop",
      timestamp: now - 4000,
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
          lastMessagePreview: "已经查完了",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-4d-tool-stream",
  route: "chat",
  scenario,
  async setup({ page, gateway }) {
    await page
      .getByText("已经查完了：有 3 条相关改动，说明文件也确认过了。", { exact: true })
      .waitFor({ timeout: 30_000 });
    await page.locator(".sidebar-recent-session").first().waitFor({ state: "attached" });

    // The two history tool calls land in one multi-row activity group, which
    // collapses by default (chat-message.ts: activityExpanded defaults to
    // hasError). Expand it so each row's kind dot is actually painted before
    // asserting on it — a collapsed shot wouldn't show the dots to a human
    // reviewer either.
    await page.locator(".chat-activity-group__summary").first().click();

    // History tool groups already carry a kind dot per row; the live group
    // (sent below) adds the pulsing badge on top of that same marker.
    await page.locator('[data-tool-kind="search"] .chat-tool-dot').first().waitFor();
    await page.locator('[data-tool-kind="read"] .chat-tool-dot').first().waitFor();

    await page.locator(".agent-chat__input textarea").fill("再跑一条命令确认一下结果。");
    await page.locator(".agent-chat__input .chat-send-btn").click();
    const request = await gateway.waitForRequest("chat.send");
    await gateway.emitGatewayEvent("agent", {
      runId: request.params.idempotencyKey,
      sessionKey: scenario.sessionKey,
      stream: "lifecycle",
      data: { phase: "start" },
    });
    await gateway.emitGatewayEvent("agent", {
      runId: request.params.idempotencyKey,
      sessionKey: scenario.sessionKey,
      stream: "tool",
      data: { phase: "start", name: "run_command", toolCallId: "exec-live-1" },
    });
    await page.locator('[data-tool-live="1"]').first().waitFor({ timeout: 30_000 });
    await page.locator(".chat-tool-live-badge").first().waitFor();
    await page.locator('[data-tool-kind="exec"] .chat-tool-dot').first().waitFor();
    await page.waitForTimeout(300);
  },
});
