// Run with: node --import tsx tools/pr-shots/k6-feedback.mjs --out shots
// K6-18: 帮碧琪变好 migrated from laolao-feedback.js into cle-core
// (ui/src/pages/config/feedback-boot.ts hosting the pure feedback-panel.ts helpers, styles in
// ui/src/styles/feedback.css). The installed Pinkie bundle still ships the legacy injection, so
// before navigation these files are answered with 200 and an empty body (see stubLegacyInjection):
//   - laolao-feedback.js
//   - laolao-feedback.css
// No other injection is blocked. Every shot asserts the legacy owner global is absent, so the
// card / dialog on screen can only have been painted by cle-core.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the RPC path (the sidebar's gwRequest) and the settings page are both
// Pinkie injections.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-feedback.mjs needs SHOTS_MODE=pinkie");
}

const baseResponses = {
  "skills.status": {
    workspaceDir: "/mock/workspace",
    managedSkillsDir: "/mock/skills",
    skills: [],
  },
  "pinkie.session.lineage": { children: {}, states: {}, away: {} },
  "pinkie.session.title.metadata": { rows: {} },
  "exec.approval.list": { approvals: [] },
  "plugin.approval.list": { approvals: [] },
};
const scenarioWith = (status) => ({
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    ...baseResponses,
    "pinkie.feedback.status": status,
    "pinkie.feedback.setPrefs": status,
  },
});

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-feedback.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route("**/laolao-feedback.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

async function assertNoLegacy(page) {
  const legacy = await page.evaluate(() => Object.hasOwn(window, "__pinkieFeedback"));
  assert.equal(legacy, false, "legacy laolao-feedback.js must not be running");
}

await captureShots({
  name: "k6-feedback-settings",
  route: "chat",
  scenario: scenarioWith({
    ok: true,
    isRelease: true,
    consent: true,
    asked: true,
    queueCount: 3,
    uploadedCount: 12,
    lastUploadAt: Date.UTC(2026, 11, 7, 6, 30),
  }),
  // The sidebar (and its gear) collapses at 820, so 1440 only, as chat-basics.mjs.
  widths: [1440],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30_000 });
    await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
    const card = page.locator("#laolao-user-settings #pinkie-feedback-card");
    await card.waitFor({ timeout: 30_000 });
    await assertNoLegacy(page);
    assert.equal(await page.locator("#pinkie-feedback-card").count(), 1);
    await card.locator('[role="switch"][aria-checked="true"]').waitFor({ timeout: 30_000 });
    await card.getByText("本机待传记录：3 条").waitFor();
    await card.scrollIntoViewIfNeeded();
  },
});

await captureShots({
  name: "k6-feedback-onboarding",
  route: "chat",
  scenario: scenarioWith({
    ok: true,
    isRelease: true,
    consent: false,
    asked: false,
    queueCount: 0,
    uploadedCount: 0,
  }),
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const modal = page.locator("#pinkie-feedback-onboarding");
    // The question waits for the splash to leave (up to 40 × 500 ms, as the injection).
    await modal.waitFor({ timeout: 30_000 });
    await assertNoLegacy(page);
    assert.equal(
      await modal.locator(".pinkie-feedback-modal__title").textContent(),
      "愿意帮碧琪变好吗？",
    );
    assert.deepEqual(await modal.locator(".pinkie-feedback-modal__equal-btn").allTextContents(), [
      "暂不开启",
      "愿意帮忙",
    ]);
    // The backdrop is position:fixed only if cle-core's stylesheet shipped the migrated rules.
    assert.equal(await modal.evaluate((el) => getComputedStyle(el).position), "fixed");
  },
});
