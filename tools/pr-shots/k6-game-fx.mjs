// Run with: node --import tsx tools/pr-shots/k6-game-fx.mjs --out shots
// K6: study-game FX engine migrated from laolao-game-fx.js (+ .css) into cle-core
// (ui/src/pages/chat/game-fx-boot.ts + styles/study-game-fx.css). The installed
// Pinkie bundle still ships the legacy injection, so laolao-game-fx.js / .css are
// stubbed (200, empty body) before navigation. The settings page's "游戏特效" card
// is built by the native engine's buildSettings; every shot asserts the native
// lazy accessor owns window.__pinkieGameFx.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BRIDGE = "__pinkieGameFx";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-fx.mjs needs SHOTS_MODE=pinkie");
}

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
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-game-fx.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route("**/laolao-game-fx.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

await captureShots({
  name: "k6-game-fx-settings",
  route: "chat",
  scenario,
  // The sidebar (and its gear) collapses at 820, so 1440 only, as k6-composer-bang.mjs.
  widths: [1440],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30_000 });
    await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
    const card = page.locator(
      "#laolao-user-settings .pinkie-user-settings__gamefx .pk-gamefx-settings",
    );
    await card.waitFor({ timeout: 30_000 });
    const bridge = await page.evaluate((name) => {
      const slot = Object.getOwnPropertyDescriptor(window, name);
      return {
        accessor: typeof slot?.get === "function",
        tier: document.documentElement.dataset.pinkieGamefx ?? "",
        tiers: window[name].tiers.map((tier) => tier.id),
      };
    }, BRIDGE);
    assert.equal(bridge.accessor, true, "native lazy accessor must own __pinkieGameFx");
    assert.deepEqual(bridge.tiers, ["cinematic", "lush", "standard", "quiet"]);
    assert.ok(bridge.tier, "engine must apply its tier to <html>");
    assert.equal(await page.locator(".pk-gamefx-settings").count(), 1);
    assert.ok(
      (await card
        .locator(".pk-gamefx-tier-row button, .pk-gamefx-tier-row [role=button]")
        .count()) >= 4,
      "four tier choices expected",
    );
    // The migrated stylesheet is live: the custom-field block is styled by study-game-fx.css.
    const styled = await page.evaluate(() =>
      [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some((rule) => rule.cssText.includes(".pk-gamefx-custom"));
        } catch {
          return false;
        }
      }),
    );
    assert.equal(styled, true, "study-game-fx.css must be loaded from cle-core");
    await card.scrollIntoViewIfNeeded();
  },
});
