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

// NOTE on what this can assert: CI runs SHOTS_MODE=pinkie, which serves the
// packaged C.le. core with super-pinkie's injections on top. In pinkie mode,
// `laolao-model-picker.js` still redraws the whole picker surface wholesale
// (see docs/cle-core-1120/K6-11-model-picker-wiring.md "本 PR 没接的" — the
// visual/popup-positioning work isn't wired yet, so the injection is not
// removed), which replaces the native combined-tier markup this PR adds
// (`[data-chat-thinking-slider="true"]`) before it can ever appear. So the
// native slider is only observable in `bare` mode, which never runs the
// injection layer at all. Pinkie mode instead asserts the legacy picker's own
// stable DOM (the search input it creates) just to confirm the popover opened
// and capture the shot for human review, matching the ask-user.mjs /
// chat-basics.mjs precedent for pinkie-only legacy-surface limitations.
await captureShots({
  name: "k6-11-model-picker",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    const trigger = page.locator("details.chat-controls__model > summary").first();
    await trigger.waitFor({ state: "visible", timeout: 30_000 });
    await trigger.click();
    if ((process.env.SHOTS_MODE || "pinkie") === "pinkie") {
      await page.locator(".chat-controls__model-search").waitFor({ timeout: 30_000 });
    } else {
      await page.locator('[data-chat-thinking-slider="true"]').waitFor({ timeout: 30_000 });
    }
  },
});
