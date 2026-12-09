// Run with: node --import tsx tools/pr-shots/metre-settings-plain.mjs --out shots
// Metre settings page: labels, controls and status only. The Pinkie settings
// injection paints gray explanatory copy under almost every card and row;
// ui/src/styles/metre-settings-plain.css hides those nodes only under
// html[data-laolao-mode="metre"], leaving the five Pinkie modes untouched.
//
// Pinkie mode only, real installed bundle. The matching legacy files are NOT
// blocked: the shot must prove the native CSS overrides the still-shipped
// injected stylesheet (the explanatory DOM nodes remain, hidden by our rules).
// Shots: 1440 / 820 x day / night, settings popover open in Metre mode.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("metre-settings-plain.mjs needs SHOTS_MODE=pinkie");
}

const sessionKey = "agent:metre:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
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

// At 820 the collapsed sidebar keeps the gear in layout but off-screen, so
// Playwright still calls it "visible"; check its box against the viewport.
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

const GEAR = 'a.sidebar-footer-icon[aria-label="设置"]';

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
  name: "metre-settings-plain",
  route: "chat",
  scenario,
  setup: async ({ page }) => {
    // captureShots seeds project mode; boot straight into Metre as
    // k6-metre-settings-trim.mjs does.
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const apply = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      {
        apply();
      }
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          apply();
        }
      });
    });
    await page.reload();
    await page
      .locator('html[data-laolao-mode="metre"]')
      .waitFor({ state: "attached", timeout: 30_000 });
    await openSettings(page);

    const panel = page.locator("#laolao-user-settings");
    await panel.locator(".pinkie-user-settings__card").first().waitFor({ timeout: 30_000 });

    // The explanatory DOM is still shipped by the injection; our CSS must hide it.
    const audit = await page.evaluate(() => {
      const host = document.querySelector("#laolao-user-settings");
      if (!host) {
        throw new Error("settings host missing");
      }
      const classes = [
        "pinkie-user-settings__intro-copy",
        "pinkie-user-settings__card-hint",
        "pinkie-user-settings__hint",
        "pinkie-user-settings__soft-note",
        "pinkie-user-settings__preset-detail",
      ];
      const isVisible = (node) => {
        const style = getComputedStyle(node);
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) !== 0 &&
          node.getClientRects().length > 0
        );
      };
      const found = [];
      for (const cls of classes) {
        found.push(...host.querySelectorAll(`.${cls}`));
      }
      const visibleCopy = found.filter(isVisible).map((n) => n.textContent?.trim() ?? "");
      const visibleStatus = [...host.querySelectorAll(".pinkie-user-settings__status")].filter(
        isVisible,
      ).length;
      const visibleTitles = [...host.querySelectorAll(".pinkie-user-settings__card-title")].filter(
        isVisible,
      ).length;
      const visibleSwitches = [...host.querySelectorAll('[role="switch"]')].filter(
        isVisible,
      ).length;
      const visibleCounter = [...host.querySelectorAll(".pinkie-user-settings__counter")].filter(
        isVisible,
      ).length;
      return {
        found: found.length,
        visibleCopy,
        visibleStatus,
        visibleTitles,
        visibleSwitches,
        visibleCounter,
      };
    });
    assert.ok(audit.found >= 8, `explanation DOM should exist (got ${audit.found} nodes)`);
    assert.deepEqual(audit.visibleCopy, [], "Metre settings must show no explanatory copy");
    assert.ok(audit.visibleTitles >= 5, `card labels must stay (got ${audit.visibleTitles})`);
    assert.ok(audit.visibleSwitches >= 4, `controls must stay (got ${audit.visibleSwitches})`);
    assert.ok(audit.visibleStatus >= 1, `status text must stay (got ${audit.visibleStatus})`);
    // The 0/1000 counter lives in the custom-style textarea wrapper, which the
    // injection hides until the style is "custom"; it is not an explanation and
    // our :not() exemption keeps it visible whenever its wrapper is open.
    assert.equal(
      await page.evaluate(() => {
        const counter = document.querySelector(
          "#laolao-user-settings .pinkie-user-settings__counter",
        );
        if (!counter) {
          throw new Error("character counter missing");
        }
        const wrapper = counter.closest(".pinkie-user-settings__custom-style");
        if (!wrapper) {
          throw new Error("character counter wrapper missing");
        }
        wrapper.hidden = false;
        return getComputedStyle(counter).display !== "none";
      }),
      true,
      "the counter must not be hidden by the Metre copy rule",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.laolaoMode),
      "metre",
      "shots must be taken in Metre mode",
    );
  },
});
