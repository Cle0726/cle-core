// K6-15a PR #74: Pinkie-mode screenshots of the shared modal button style
// (.laolao-modal__button) touched by desktop-apps.css. `chat-basics.mjs`
// never opens a modal, so it cannot verify these buttons.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const scenario = {
  sessionKey: "agent:project:dashboard:current",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "看一下项目说明。" }],
      timestamp: now - 3000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "我先看看项目里有什么。" }],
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
          updatedAt: now,
        },
      ],
    },
  },
};

// Only runs in Pinkie mode: the shared .laolao-modal__button rules exist only
// in super-pinkie's injected CSS layer, which is what we need to see.
if ((process.env.SHOTS_MODE || "pinkie") === "pinkie") {
  await captureShots({
    name: "desktop-apps-modal",
    route: "chat",
    scenario,
    widths: [1440],
    themes: ["light", "dark"],
    async setup({ page }) {
      await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
      const opened = await page.evaluate(() => {
        const api = window.PinkieArtifacts;
        if (!api || typeof api.openProjectSettings !== "function") {
          return false;
        }
        void api.openProjectSettings("示例项目", "/mock/workspace");
        return true;
      });
      if (!opened) {
        throw new Error("window.PinkieArtifacts.openProjectSettings unavailable");
      }
      await page.locator(".pinkie-project-settings").waitFor({ timeout: 30_000 });
      await page.locator(".pinkie-project-settings .laolao-modal__button").first().waitFor();
      await page.waitForTimeout(400);
    },
  });
}
