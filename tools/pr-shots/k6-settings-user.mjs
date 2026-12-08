// 17a settings-user: permission presets (user-settings-rules) in the Quick settings
// security card. Run with:
//   node --import tsx tools/pr-shots/k6-settings-user.mjs --out shots
//
// The legacy laolao-settings-user.js/.css are stubbed (200, empty) so the shots show the
// native row. Asserts in the real browser that:
// - a config that matches no preset shows no active button and the custom hint;
// - clicking a preset marks it active and drops the hint;
// - the row yields while the legacy flag __laolaoUserSettingsPageLoaded is set.
// The project-folder bridge is not installed in this PR (no consumer yet), so it is not
// asserted here; in Pinkie mode window.__laolaoProjectFolderResult is laolao-sidebar.js's.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
// profile "full" with exec "allowlist" matches none of the three presets.
const config = {
  tools: { profile: "full", exec: { security: "allowlist" } },
  browser: { enabled: false },
};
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
    "config.get": { hash: "k6-settings-user-1", valid: true, issues: [], config },
  },
};

const blocked = new Set();

async function stubLegacyInjection({ page }) {
  for (const [file, contentType] of [
    ["laolao-settings-user.js", "text/javascript"],
    ["laolao-settings-user.css", "text/css"],
  ]) {
    await page.route(`**/${file}*`, (route) => {
      blocked.add(file);
      return route.fulfill({ status: 200, contentType, body: "" });
    });
  }
}

const LEGACY_FLAG = "__laolaoUserSettingsPageLoaded";

await captureShots({
  name: "k6-settings-user",
  route: "config",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const row = page.locator('[data-testid="qs-permission-presets"]');
    await row.waitFor({ timeout: 30_000 });
    const before = await page.evaluate(
      (flag) => ({
        legacy: Reflect.get(window, flag) ?? null,
        buttons: document.querySelectorAll('[data-testid="qs-permission-presets"] button').length,
        active: document.querySelectorAll(
          '[data-testid="qs-permission-presets"] .qs-segmented__btn--active',
        ).length,
        custom: Boolean(document.querySelector('[data-testid="qs-permission-presets-custom"]')),
      }),
      LEGACY_FLAG,
    );
    console.log(`k6-settings-user: before ${JSON.stringify(before)}`);
    if (before.legacy !== null) {
      throw new Error(`legacy settings-user still ran: ${JSON.stringify(before)}`);
    }
    if (before.buttons !== 3 || before.active !== 0 || !before.custom) {
      throw new Error(`custom config not shown as custom: ${JSON.stringify(before)}`);
    }

    await row.getByRole("button", { name: "能帮忙干活" }).click();
    await row.locator(".qs-segmented__btn--active").waitFor({ timeout: 10_000 });
    const after = await page.evaluate(() => ({
      active: [
        ...document.querySelectorAll(
          '[data-testid="qs-permission-presets"] .qs-segmented__btn--active',
        ),
      ].map((b) => b.textContent.trim()),
      custom: Boolean(document.querySelector('[data-testid="qs-permission-presets-custom"]')),
    }));
    console.log(`k6-settings-user: after ${JSON.stringify(after)}`);
    if (after.active.length !== 1 || after.active[0] !== "能帮忙干活" || after.custom) {
      throw new Error(`preset click did not take: ${JSON.stringify(after)}`);
    }

    // Pinkie mode with the legacy card present: the native row must yield.
    const yielded = await page.evaluate(async (flag) => {
      const host = document.querySelector("openclaw-config-page");
      const rerender = async () => {
        host?.requestUpdate();
        await host?.updateComplete;
      };
      Reflect.set(window, flag, true);
      await rerender();
      const hidden = !document.querySelector('[data-testid="qs-permission-presets"]');
      Reflect.deleteProperty(window, flag);
      await rerender();
      const back = Boolean(document.querySelector('[data-testid="qs-permission-presets"]'));
      return { host: Boolean(host), hidden, back };
    }, LEGACY_FLAG);
    console.log(`k6-settings-user: yield ${JSON.stringify(yielded)}`);
    if (!yielded.host || !yielded.hidden || !yielded.back) {
      throw new Error(`preset row does not yield to the legacy card: ${JSON.stringify(yielded)}`);
    }
    if (blocked.size === 0) {
      console.warn("k6-settings-user: legacy settings-user injection was never requested");
    } else {
      console.log(`k6-settings-user: blocked ${[...blocked].join(", ")}`);
    }
    // 820 is a narrow layout: keep the preset row in frame for the shot.
    await row.scrollIntoViewIfNeeded();
  },
});
