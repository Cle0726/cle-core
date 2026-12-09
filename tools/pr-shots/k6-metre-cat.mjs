// Run with: PINKIE_CONTROL_UI=<installed control-ui> node --import tsx tools/pr-shots/k6-metre-cat.mjs --out shots
// Stub only the legacy cat to isolate the native cat. The product's legacy
// companion is allowed to run; the screenshot setup restores the relevant
// Metre skin rule when that skin is not included in the installed test bundle.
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
    // Equivalent to super-pinkie's laolao-metre-skin.css: its Metre rule hides
    // the legacy companion and its quote sticker, even after delayed mounting.
    // This bundle can omit that skin while still including the legacy script.
    await page.addStyleTag({
      content:
        'html[data-laolao-mode="metre"]:not(#_m1):not(#_m2) :is(.pinkie-buddy, .pq) { display: none !important; }',
    });
    const perch = page.locator(
      ".agent-chat__composer-combobox .pk-metre-perch canvas.pk-metre-cat",
    );
    await page.locator(".pk-metre-perch").first().waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    // The companion's mount loop runs every 400 ms. Wait past that and the
    // cat's 1.5 s settle window before asserting each viewport/theme.
    await page.waitForTimeout(2000);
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
    // Include detached-from-buddy art too; check rendered size and visibility,
    // not mere DOM presence (the product intentionally hides legacy elements).
    const buddies = page.locator(
      '.pinkie-buddy, .pinkie-buddy__figure, .pinkie-buddy__img, .pinkie-buddy__rig, .pq__sticker, img[src*="laolao-pinkie-buddy-"], img[src*="laolao-pinkie-status-"], .pk-run__face, .pk-run__dot-face',
    );
    for (let i = 0; i < (await buddies.count()); i += 1) {
      const element = buddies.nth(i);
      const rect = await element.evaluate((node) => {
        const { width, height } = node.getBoundingClientRect();
        return { width, height };
      });
      assert.ok(
        rect.width <= 0 || rect.height <= 0 || !(await element.isVisible()),
        `Metre mode must not show a Pinkie buddy/sticker: ${await element.evaluate((node) => node.outerHTML)}`,
      );
    }
    await assertNoPinkieModeLabel(page);
  },
});
