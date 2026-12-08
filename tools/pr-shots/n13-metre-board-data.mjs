// Run with: [SHOTS_MODE=bare] node --import tsx tools/pr-shots/n13-metre-board-data.mjs --out shots
// N13: Metre board data layer boot (ui/src/lib/metre-board-boot.ts). The legacy
// laolao-metre-board-data.js injection is answered with an empty 200 before navigation
// (page.route), so only the native boot runs. Asserts the native boot announced a state
// on <html data-metre-board-status> and that window.__pinkieMetreBoardData was never published.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "metre.board.snapshot": {
      generatedAt: now,
      voices: [],
      plan: [],
      pending: [],
      changes: [],
      measures: [],
      errors: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
      rawCount: 0,
      lastSequence: 0,
    },
  },
};

async function stubLegacyInjection({ page }) {
  // Only this task's legacy data injection; laolao-metre-board.js (the panel) stays live.
  await page.route("**/laolao-metre-board-data.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "n13-metre-board-data",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator(".agent-chat__composer-combobox textarea").waitFor({ timeout: 30_000 });
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
      window.dispatchEvent(new Event("pinkie:metre-board-open"));
    });
    await page.locator('html[data-metre-board-status="ready"]').waitFor({ timeout: 30_000 });
    // Ready only means the data boot ran. Open the score (总谱) panel and wait for its body
    // and cards to render before shooting; never capture the empty Main chat page.
    const pill = page.locator(".pk-sb-pill");
    if (await pill.isVisible().catch(() => false)) {
      await pill.click();
    }
    await page.evaluate(() => window.dispatchEvent(new Event("pinkie:metre-board-open")));
    const cardSelector =
      "metre-ensemble-board .board-card, .pk-sb-panel .board-card, .board-card[data-section]";
    const panel = page.locator("metre-ensemble-board, .pk-sb-panel, .pk-sb-metre").first();
    await panel.waitFor({ state: "visible", timeout: 30_000 });
    await page.locator(cardSelector).first().waitFor({ state: "visible", timeout: 30_000 });
    const cardCount = await page.locator(cardSelector).count();
    assert.ok(
      cardCount > 0,
      `score panel rendered no cards (count=${cardCount}); refusing to shoot an empty page`,
    );
    const published = await page.evaluate(() => Object.hasOwn(window, "__pinkieMetreBoardData"));
    assert.equal(published, false, "native boot must not publish window.__pinkieMetreBoardData");
  },
});
