// Scenario: the ask-user question card actually rendered.
//
// chat-basics.mjs never triggers an ask_user tool result, so ask-user UI PRs
// could only prove "no regression" — not that the card renders. This scenario
// seeds an unanswered ask_user tool result so the card is on screen at capture.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:project:dashboard:current",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把这份报表整理一下。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "开始前想先确认一下方向。" },
        {
          type: "toolCall",
          id: "ask-1",
          name: "ask_user",
          arguments: { question: "用哪个配色？" },
        },
      ],
      stopReason: "toolUse",
      timestamp: now - 4000,
    },
    {
      role: "toolResult",
      toolCallId: "ask-1",
      toolName: "ask_user",
      content:
        '[[PINKIE_ASK_V1]]{"id":"ask-1","question":"用哪个配色？","options":[' +
        '{"label":"暖粉","description":"偏暖，适合展示"},' +
        '{"label":"冷蓝","description":"偏冷静，适合报表"}]}\n' +
        "已把问题展示给用户，正在等用户选择。",
      timestamp: now - 3000,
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
          lastMessagePreview: "用哪个配色？",
          updatedAt: now,
        },
      ],
    },
  },
};

// NOTE: the shots environment serves the packaged C.le. core and does not load
// super-pinkie's ui/injections scripts, so the injected `.laolao-ask` card is
// absent here. What this scenario pins down is the native ask_user tool call
// and its result rendering in the transcript — the seam a native migration of
// the card would replace. When the card is migrated natively, tighten the
// assertions below to the native card element.
await captureShots({
  name: "ask-user",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page.getByText("开始前想先确认一下方向。", { exact: true }).waitFor({ timeout: 30_000 });
    // The ask_user call must appear as a tool step, not as plain prose.
    await page.waitForFunction(() => /ask[_ ]?user/i.test(document.body.textContent || ""), null, {
      timeout: 30_000,
    });
    await page.waitForTimeout(400);
  },
});
