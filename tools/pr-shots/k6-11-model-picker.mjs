// Run with: node --import tsx tools/pr-shots/k6-11-model-picker.mjs --out shots
// K6-11: the model picker folds effort-variant endpoints into one family choice and the
// reasoning slider spans the family's endpoint levels.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:picker:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [],
  models: [
    { provider: "mm", id: "gemini-3.6-flash-low", name: "Gemini 3.6 Flash Low", reasoning: true },
    {
      provider: "mm",
      id: "gemini-3.6-flash-medium",
      name: "Gemini 3.6 Flash Medium",
      reasoning: true,
    },
    { provider: "mm", id: "gemini-3.6-flash-high", name: "Gemini 3.6 Flash High", reasoning: true },
    { provider: "mm", id: "gpt-5.5", name: "GPT-5.5", reasoning: true },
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
      defaults: { model: "gpt-5.5", modelProvider: "mm", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "模型选择",
          displayName: "模型选择",
          model: "gemini-3.6-flash-medium",
          modelProvider: "mm",
          updatedAt: now,
        },
      ],
    },
  },
};

// CI runs SHOTS_MODE=pinkie: the packaged C.le. core with super-pinkie's
// injections on top. `laolao-model-picker.js` (+ .css) would redraw the whole
// picker surface wholesale and replace the native combined-tier markup this
// PR adds before it can appear, so -- per the 12-07 17:32 rule for pinkie-mode
// shots, same `prepare` hook as k6-4d-tool-stream.mjs -- those two files are
// answered with empty 200s and every mode asserts the native slider itself.
const BLOCKED_INJECTIONS = [
  ["laolao-model-picker.js", "text/javascript"],
  ["laolao-model-picker.css", "text/css"],
];

await captureShots({
  name: "k6-11-model-picker",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page, pinkie }) {
    if (!pinkie) {
      return;
    }
    for (const [file, contentType] of BLOCKED_INJECTIONS) {
      // Injections load as `/<file>?v=<hash>`; match the path with or without the query.
      const pattern = new RegExp(`/${file.replaceAll(".", "\\.")}(?:\\?.*)?$`);
      await page.route(pattern, (route) => route.fulfill({ status: 200, contentType, body: "" }));
    }
  },
  async setup({ page }) {
    const trigger = page.locator("details.chat-controls__model > summary").first();
    await trigger.waitFor({ state: "visible", timeout: 30_000 });
    await trigger.click();
    await page.locator('[data-chat-thinking-slider="true"]').waitFor({ timeout: 30_000 });
  },
});
