// Scenario for PR #458 (checkpoint rollback plan + turn item rollback keys).
// This PR is pure gateway logic and adds no rollback button to the UI yet, so
// the shot can only show the turn-item surface (assistant message + its action
// row) that a future rollback key will attach to. It does NOT prove a rollback
// button renders; that needs manual review once a UI/handler lands.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:project:dashboard:current",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "请整理这份报表。" }], timestamp: now - 6000 },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "第一版已整理完成。" }],
      stopReason: "stop",
      timestamp: now - 5000,
    },
    { role: "user", content: [{ type: "text", text: "再精简一下。" }], timestamp: now - 4000 },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "精简版已完成，可回到检查点重做。" }],
      stopReason: "stop",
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
          lastMessagePreview: "精简版已完成",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "458-checkpoint-rollback",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page
      .getByText("精简版已完成，可回到检查点重做。", { exact: true })
      .waitFor({ timeout: 30_000 });
    // Rollback button does not exist yet; settle on the message action row if present.
    const rollback = page.locator("[data-rollback-key], .msg-action--rollback").first();
    if (await rollback.count()) {
      await rollback.waitFor();
    }
    const meta = page.locator(".msg-meta__model").first();
    await meta.waitFor({ state: "attached" });
  },
});
