// Scenario: Pinkie's own "ask before changing" card. Internal rows must be gone.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";

const scenario = (mode) => ({
  assistantName: "Pinkie",
  sessionKey,
  featureMethods: ["chat.metadata", "chat.startup", "pinkie.perm.get", "pinkie.perm.set"],
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "帮我改一下首页。" }], timestamp: now - 5000 },
    {
      role: "assistant",
      content: [{ type: "text", text: "好，我先看看现在的首页。" }],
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
    "pinkie.perm.get": { sessionKey, supported: true, mode },
    "pinkie.perm.set": { sessionKey, mode: "ask" },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "好",
          updatedAt: now,
        },
      ],
    },
  },
});

await captureShots({
  name: "perm-ask-card",
  route: "chat",
  scenario: scenario("ask"),
  async setup({ page, gateway, width, theme }) {
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.waitForTimeout(800);
    await gateway.emitGatewayEvent("plugin.approval.requested", {
      id: "plugin:perm-ask",
      createdAtMs: Date.now(),
      expiresAtMs: Date.now() + 120_000,
      request: {
        title: "要改文件吗？",
        description: "写入 src/pages/home.tsx",
        severity: "info",
        pluginId: "pinkie-mode-architecture",
        agentId: "project",
        sessionKey,
        allowedDecisions: ["allow-once", "allow-always", "deny"],
      },
    });
    const card = page.locator(".exec-approval-card").first();
    await card.waitFor({ state: "visible", timeout: 15_000 });
    const text = await card.innerText();
    console.log(`PERM_ASK ${width} ${theme} ${JSON.stringify(text)}`);
    if (/pinkie-mode-architecture|agent:project/.test(text)) throw new Error("卡上还有内部信息");
    await page.waitForTimeout(600);
  },
});
