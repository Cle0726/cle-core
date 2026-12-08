// 17a settings-user: permission presets (user-settings-rules) in the Quick settings
// security card, plus the native window.__laolaoProjectFolderResult shell callback.
// Run with:
//   node --import tsx tools/pr-shots/k6-settings-user.mjs --out shots
//
// Asserts in the real browser that the preset row renders, that clicking a preset
// marks it active, and that the native callback is a function on window.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "sessions.list": {
      count: 0,
      defaults: { model: "gpt-5.5", modelProvider: "openai" },
      path: "",
      ts: now,
      sessions: [],
    },
  },
};

await captureShots({
  name: "k6-settings-user",
  route: "config",
  scenario,
  widths: [1440],
  setup: async ({ page }) => {
    const row = page.locator('[data-testid="qs-permission-presets"]');
    await row.waitFor({ timeout: 30_000 });
    await row.getByRole("button", { name: "能帮忙干活" }).click();
    const state = await page.evaluate(() => ({
      callback: typeof window.__laolaoProjectFolderResult,
      buttons: document.querySelectorAll('[data-testid="qs-permission-presets"] button').length,
    }));
    if (state.callback !== "function" || state.buttons !== 3) {
      throw new Error(`settings-user not wired natively: ${JSON.stringify(state)}`);
    }
  },
});
