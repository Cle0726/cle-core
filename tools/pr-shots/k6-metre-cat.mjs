// Run with: PINKIE_CONTROL_UI=<installed control-ui> node --import tsx tools/pr-shots/k6-metre-cat.mjs --out shots
// K6: Metre pixel cat migrated from laolao-metre-cat.js into cle-core
// (ui/src/lib/metre-cat-boot.ts). The installed Pinkie bundle still ships the
// legacy injection, so before navigation these files are answered with 200
// and an empty body (see stubLegacyInjection):
//   - laolao-metre-cat.js
//   - laolao-metre-cat-frames.js
//   - laolao-metre-cat.css
// No other injection is blocked. Every shot asserts the native perch exists
// and that window.__pinkieMetreCat was never published.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Works in both modes: pinkie serves the installed bundle (legacy injection stubbed
// below); bare serves this branch's own build, where no injection exists.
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
  for (const [glob, contentType] of [
    ["**/laolao-metre-cat.js*", "text/javascript"],
    ["**/laolao-metre-cat-frames.js*", "text/javascript"],
    ["**/laolao-metre-cat.css*", "text/css"],
  ]) {
    await page.route(glob, (route) => route.fulfill({ status: 200, contentType, body: "" }));
  }
}

await captureShots({
  name: "k6-metre-cat",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const input = page.locator(".agent-chat__composer-combobox textarea");
    await input.waitFor({ timeout: 30_000 });
    // Enter Metre mode the way the host does: attribute + modechange.
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
    const perch = page.locator(
      ".agent-chat__composer-combobox .pk-metre-perch canvas.pk-metre-cat",
    );
    await page.locator(".pk-metre-perch").first().waitFor({ timeout: 30_000 });
    // Let a second (legacy) cat mount, if any, before counting.
    await page.waitForTimeout(1500);
    const cats = await page.locator(".agent-chat__composer-combobox .pk-metre-perch").count();
    assert.equal(cats, 1, `expected exactly one metre cat, found ${cats}`);
    await perch.waitFor({ timeout: 30_000 });
    assert.equal(await perch.getAttribute("data-state"), "idle");
    const published = await page.evaluate(() => Object.hasOwn(window, "__pinkieMetreCat"));
    assert.equal(published, false, "native boot must not publish window.__pinkieMetreCat");
    const shipped = await page.evaluate(() =>
      [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some((rule) => rule.selectorText?.includes(".pk-metre-perch"));
        } catch {
          return false;
        }
      }),
    );
    assert.ok(shipped, "cle-core stylesheet should carry the metre-cat perch rule");
  },
});
