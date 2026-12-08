// Run with: node --import tsx tools/pr-shots/k6-metre-backdrop.mjs --out shots
// K6: Metre 底部像素画带 migrated from laolao-metre-backdrop.js into cle-core
// (ui/src/lib/metre-backdrop/metre-backdrop-boot.ts attaching the already-migrated controller;
// styles in ui/src/styles/metre-backdrop.css). The installed Pinkie bundle still ships the legacy
// injection, so before navigation these files are answered with 200 and an empty body
// (see stubLegacyInjection):
//   - laolao-metre-backdrop.js
//   - laolao-metre-backdrop.css
// No other injection is blocked. Every shot asserts the legacy owner global is absent and the
// native accessor owns window.Pinkie.metreBackdrop, so the band can only be cle-core's.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-backdrop.mjs needs SHOTS_MODE=pinkie (Metre mode is a Pinkie mode)");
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
  await page.route("**/laolao-metre-backdrop.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route("**/laolao-metre-backdrop.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

await captureShots({
  name: "k6-metre-backdrop-band",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator(".agent-chat__composer-combobox textarea").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () =>
        typeof Object.getOwnPropertyDescriptor(window.Pinkie || {}, "metreBackdrop")?.get ===
        "function",
      undefined,
      { timeout: 30_000 },
    );
    assert.equal(
      await page.evaluate(() => Object.hasOwn(window, "__pinkieMetreBackdrop")),
      false,
      "legacy laolao-metre-backdrop.js must not be running",
    );

    // Same switch as 54-run-status.mjs: Metre mode plus the mode-change event.
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
    const band = page.locator("canvas.pk-metre-backdrop");
    await band.waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const canvas = document.querySelector("canvas.pk-metre-backdrop");
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
      },
      undefined,
      { timeout: 30_000 },
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.hasAttribute("data-pk-metre-backdrop")),
      true,
    );
    assert.equal(await page.evaluate(() => window.Pinkie.metreBackdrop.mounted), true);
    // position:fixed only if cle-core's stylesheet shipped the migrated rules.
    assert.equal(await band.evaluate((el) => getComputedStyle(el).position), "fixed");
  },
});
