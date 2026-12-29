// 设置页的「兼容插件」卡片 → 打开开关 → 插件市场。依次拍三张。
import assert from "node:assert/strict";
import { marketResults } from "../../ui/src/pages/community-plugins/fixtures.ts";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[community-plugins-entry] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:main:plugins-shot";
const CARD = "#laolao-user-settings #pinkie-community-plugins";
const SETTINGS_LINK = 'a.sidebar-footer-icon[aria-label="设置"]';
const SIDEBAR_TOGGLE =
  '.topbar-nav-toggle, button[aria-label="展开侧边栏"], [data-pinkie-sidebar-toggle]';

const scenario = (enabled) => ({
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "cron.list": { jobs: [] },
    "pinkie.cron.targets": { targets: [] },
    "pinkie.connectors.list": { servers: [] },
    "communityPlugins.status": { enabled },
    "communityPlugins.market.search": { results: marketResults },
    "communityPlugins.list": { plugins: [] },
  },
});

// Runs in the page: true when the element is laid out inside the viewport (not off-canvas).
function isInViewport(selector) {
  const el = document.querySelector(selector);
  if (!el) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.left >= 0 && rect.right > 0 && rect.width > 0 && rect.height > 0;
}

// Runs in the page: last-resort path when no sidebar toggle can reveal the settings link.
function openSettingsInPage(selector) {
  const setup = window["__pinkieModelSetup"];
  if (typeof setup?.openSettings === "function") {
    setup.openSettings();
    return;
  }
  document.querySelector(selector)?.click();
}

async function findVisibleToggle(page) {
  const toggles = page.locator(SIDEBAR_TOGGLE);
  const count = await toggles.count();
  for (let i = 0; i < count; i += 1) {
    const toggle = toggles.nth(i);
    if (await toggle.isVisible().catch(() => false)) {
      return toggle;
    }
  }
  return null;
}

async function openSettings(page) {
  // At 820px the sidebar is collapsed off-canvas (left < 0), so expand it first.
  if (!(await page.evaluate(isInViewport, SETTINGS_LINK))) {
    const toggle = await findVisibleToggle(page);
    if (!toggle) {
      await page.evaluate(openSettingsInPage, SETTINGS_LINK);
      return;
    }
    await toggle.click();
    await page.waitForFunction(isInViewport, SETTINGS_LINK, { timeout: 10_000 });
  }
  await page.locator(SETTINGS_LINK).first().click();
}

async function showCard(page) {
  await page.locator("#laolao-session-manager").waitFor({ state: "attached", timeout: 30_000 });
  await page
    .locator("#laolao-splash")
    .waitFor({ state: "hidden", timeout: 15_000 })
    .catch(() => {});
  await openSettings(page);
  await page.locator(`${CARD} [role=switch]:enabled`).waitFor({ timeout: 15_000 });
  await page.locator(CARD).evaluate((card) => card.scrollIntoView({ block: "center" }));
}

for (const [name, enabled, market] of [
  ["community-plugins-card-off", false, false],
  ["community-plugins-market-off", false, true],
  ["community-plugins-market-on", true, true],
]) {
  await captureShots({
    name,
    route: "chat",
    scenario: scenario(enabled),
    widths: [1440, 820],
    async setup({ page }) {
      await showCard(page);
      const checked = await page.locator(`${CARD} [role=switch]`).getAttribute("aria-checked");
      assert.equal(checked, String(enabled));
      if (!market) {
        return;
      }
      await page.locator(CARD).getByRole("button", { name: "插件市场", exact: true }).click();
      await page.locator("openclaw-community-market").waitFor({ state: "visible" });
      await page.locator("#laolao-user-settings").waitFor({ state: "hidden", timeout: 500 });
      await page
        .getByText(enabled ? marketResults[0].name : "兼容插件未启用", { exact: true })
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
    },
  });
}
