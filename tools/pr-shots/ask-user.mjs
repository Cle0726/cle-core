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

// NOTE on what this can assert: CI runs SHOTS_MODE=pinkie, which serves the
// packaged C.le. core with super-pinkie's injections on top. Pinkie's rich/
// phrases layers relabel tool steps, so a text match on "ask_user" is not
// stable across modes. What IS stable is the assistant reply that precedes the
// ask_user call and the fact that the turn ended in a tool step rather than
// plain prose. Assert only that; the injected card itself is out of scope here
// (see README: the ask-user card is an injection, not a native component).
await captureShots({
  name: "ask-user",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page.getByText("开始前想先确认一下方向。", { exact: true }).waitFor({ timeout: 30_000 });
    // The turn must end on a tool call, not on the assistant prose: the process
    // card / tool row is what renders in both bare and pinkie modes.
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector(".pinkie-process") ||
          document.querySelector(".chat-timeline-tool-row") ||
          document.querySelector(".chat-group.tool") ||
          document.querySelector(".chat-tool-msg-summary"),
        ),
      null,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(400);
  },
});
