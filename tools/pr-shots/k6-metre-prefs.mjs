// Run with: node --import tsx tools/pr-shots/k6-metre-prefs.mjs --out shots
// K6: Metre's settings cards (「对话」: auto-scroll / text size / leading / send
// key / next-line suggestions, and 「技能」) migrated from laolao-metre-prefs.js
// into cle-core (ui/src/lib/metre-prefs/metre-prefs-boot.ts, wired in
// ui/src/main.ts). The installed Pinkie bundle still ships the legacy
// injection, so before navigation this file is answered with 200 and an empty
// body (see stubLegacyInjection):
//   - laolao-metre-prefs.js   (the injection has no stylesheet)
// No other injection is blocked. Every shot asserts the boot raised
// window.__pinkieMetrePrefsNative and that exactly one 对话 card and one 技能
// card are mounted (the legacy guard + this stub keep it from doubling).
//
// Pinkie mode, booted straight into Metre (as k6-metre-undo.mjs), 1440 and 820,
// day / night. At 820 the sidebar is a drawer: it is opened from the topbar
// toggle to reach the gear, then closed again once the settings sheet is up.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the settings sheet (#laolao-user-settings) is a Pinkie injection.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-prefs.mjs needs SHOTS_MODE=pinkie");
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
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-metre-prefs.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

// lib.mjs boots Pinkie in project mode. This init script is registered after
// lib's, so it wins on the reload and the page starts in Metre from the first
// frame (sidebar label, palette and the settings cards all agree).
async function bootIntoMetre(page) {
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    const applyMode = () => {
      document.documentElement?.setAttribute("data-laolao-mode", "metre");
    };
    applyMode();
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        applyMode();
      }
    });
  });
  await page.reload();
  await page
    .locator('html[data-laolao-mode="metre"]')
    .waitFor({ state: "attached", timeout: 30_000 });
}

const GEAR = 'a.sidebar-footer-icon[aria-label="设置"]';

// At 820 the closed drawer keeps the gear laid out but translated off-screen,
// so Playwright still calls it visible. Test the box against the window.
function gearOnScreen(selector) {
  const el = document.querySelector(selector);
  if (!el) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return (
    r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
  );
}

async function openSettings(page) {
  const gear = page.locator(GEAR).first();
  const toggle = page.locator(".topbar-nav-toggle").first();
  await gear.waitFor({ state: "attached", timeout: 30_000 });
  if (!(await page.evaluate(gearOnScreen, GEAR)) && (await toggle.isVisible())) {
    await toggle.click();
    await page.waitForFunction(gearOnScreen, GEAR, { timeout: 30_000 });
  }
  await gear.click({ timeout: 30_000 });
  await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "true") {
    await toggle.click();
  }
}

await captureShots({
  name: "k6-metre-prefs-settings",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await bootIntoMetre(page);
    const flag = await page.evaluate(
      () => Object.getOwnPropertyDescriptor(window, "__pinkieMetrePrefsNative")?.value,
    );
    assert.equal(flag, true, "native boot should raise window.__pinkieMetrePrefsNative");
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 30_000 })
      .catch(() => {});
    await openSettings(page);
    const card = page.locator("#laolao-user-settings .pk-metre-prefs:not([hidden])");
    await card.waitFor({ timeout: 30_000 });
    assert.equal(await page.locator("#laolao-user-settings .pk-metre-prefs").count(), 1);
    assert.equal(await page.locator("#laolao-user-settings .pk-metre-skills").count(), 1);
    assert.equal(
      await card.locator('[data-suggest][aria-pressed="true"]').count(),
      1,
      "下一句建议 should show exactly one pressed choice",
    );
    await card.scrollIntoViewIfNeeded();
  },
});
