// Scenario: a split chat layout where the secondary pane is a reading view.
//
// Reading-view PRs change what the extra pane shows (composer/tool rails
// hidden). chat-basics renders a single pane, so this scenario opens a split
// layout to make that difference visible in the capture.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const primaryKey = "agent:project:dashboard:current";
const secondaryKey = "agent:project:dashboard:read";

function session(key, label, preview, updatedAt) {
  return {
    key,
    agentId: "project",
    kind: "direct",
    label,
    displayName: label,
    model: "gpt-5.5",
    modelProvider: "openai",
    lastMessagePreview: preview,
    updatedAt,
  };
}

function transcript(text) {
  return [
    {
      role: "user",
      content: [{ type: "text", text: "把这段说明读完，指出三个要点。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ];
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: primaryKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: transcript("要点一：结构清楚。要点二：术语统一。要点三：结论前置。"),
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 2,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        session(primaryKey, "当前对话", "要点一：结构清楚", now),
        session(secondaryKey, "阅读：产品说明", "要点一：结构清楚", now - 5000),
      ],
    },
  },
};

await captureShots({
  name: "reading-view",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page
      .getByText("要点一：结构清楚。要点二：术语统一。要点三：结论前置。", { exact: true })
      .waitFor({ timeout: 30_000 });
    const panes = page.locator("openclaw-chat-pane");
    if ((await panes.count()) < 2) {
      // Split layout is a stored setting; seed it before the page reads it.
      await page.evaluate(() => {
        const raw = localStorage.getItem("openclaw.control.settings.v1");
        const settings = raw ? JSON.parse(raw) : {};
        settings.chatSplitLayout = {
          columns: [["p1"], ["p2"]],
          columnWeights: [1, 1],
          activePaneId: "p1",
          panes: {
            p1: { id: "p1", sessionKey: "agent:project:dashboard:current" },
            p2: { id: "p2", sessionKey: "agent:project:dashboard:read" },
          },
        };
        localStorage.setItem("openclaw.control.settings.v1", JSON.stringify(settings));
      });
      await page.reload();
      await page
        .getByText("要点一：结构清楚。要点二：术语统一。要点三：结论前置。", { exact: true })
        .waitFor({ timeout: 30_000 });
    }
    await page.locator("openclaw-chat-pane").nth(1).waitFor({ timeout: 30_000 });
    // The secondary pane must expose its reading marker once the layout settles.
    await page
      .locator("openclaw-chat-pane[data-pinkie-reading-view]")
      .first()
      .waitFor({ state: "attached", timeout: 20_000 });
  },
});
