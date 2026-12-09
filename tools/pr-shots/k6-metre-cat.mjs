// Run with: PINKIE_CONTROL_UI=<installed control-ui> node --import tsx tools/pr-shots/k6-metre-cat.mjs --out shots
// K6: Metre pixel cat migrated from laolao-metre-cat.js into cle-core
// (ui/src/lib/metre-cat-boot.ts). The installed Pinkie bundle still ships the
// legacy injection, so before navigation these files are answered with 200
// and an empty body (see stubLegacyInjection):
//   - laolao-metre-cat.js
//   - laolao-metre-cat-frames.js
//   - laolao-metre-cat.css
//   - laolao-companion.js / laolao-buddy-rig.js
// The companion injection mounts a Pinkie pony sticker on the composer shell on a
// delayed loop; in Metre mode it must not be there (the skin CSS hides it, but the
// cat script's 1.5s settle wait gives it time to mount before the shot). Stub it so
// the shot tests the native cat alone. Every shot asserts the native perch exists,
// no Pinkie figure/pet is near the composer, and window.__pinkieMetreCat was never
// published.
import assert from "node:assert/strict";
import { assertNoPinkieModeLabel, captureShots, enterMetreMode } from "./lib.mjs";

// Works in both modes: pinkie serves the installed bundle (legacy injection stubbed
// below); bare serves this branch's own build, where no injection exists.
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:metre:main",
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
    ["**/laolao-companion.js*", "text/javascript"],
    ["**/laolao-buddy-rig.js*", "text/javascript"],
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
    await enterMetreMode(page);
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
    // Metre must show no Pinkie figure/pet anywhere near the composer. The companion
    // injection is stubbed above, so a visible buddy here would be a real regression.
    const buddies = page.locator(
      ".pinkie-buddy, .pinkie-buddy__figure, .pinkie-buddy__img, .pinkie-buddy__rig, .pq__sticker",
    );
    for (let i = 0; i < (await buddies.count()); i += 1) {
      assert.equal(
        await buddies.nth(i).isVisible(),
        false,
        "Metre mode must not show a Pinkie buddy/sticker near the composer",
      );
    }
    await assertNoPinkieModeLabel(page);
  },
});
