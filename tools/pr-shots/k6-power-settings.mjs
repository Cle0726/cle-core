// K6 PR screenshot: power settings panel (M6-2).
//
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/k6-power-settings.mjs --out shots
//
// K6 migration (M6-2) moves `laolao-power-settings.js` + `laolao-power-settings.css`
// into cle-core (`ui/src/pages/config/power-settings-boot.ts` +
// `ui/src/styles/power-settings.css`). To prove the native port is what renders,
// `page.route` stubs ONLY `**/laolao-power-settings.js*` -> 200 empty
// `text/javascript` and `**/laolao-power-settings.css*` -> 200 empty `text/css`.
// No other injection is blocked.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-power-settings requires SHOTS_MODE=pinkie");
}

const NATIVE_FLAG = "__pinkiePowerNative";
const POWER_KEY = "__pinkiePower";

let interceptedJs = 0;
let interceptedCss = 0;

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

async function prepare({ page }) {
  interceptedJs = 0;
  interceptedCss = 0;
  await page.route("**/laolao-power-settings.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route("**/laolao-power-settings.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });
  await page.waitForFunction(
    ([nativeFlag, powerKey]) => Boolean(window[nativeFlag]) && Boolean(window[powerKey]),
    [NATIVE_FLAG, POWER_KEY],
    { timeout: 15_000 },
  );

  await page.evaluate((powerKey) => {
    window[powerKey].open();
  }, POWER_KEY);
  await page.waitForSelector("#pinkie-power", { state: "visible", timeout: 10_000 });
  await page.waitForSelector("#pinkie-power-title", { state: "visible" });

  const state = await page.evaluate(
    ([nativeFlag, powerKey]) => {
      const root = document.querySelector("#pinkie-power");
      const selectors = [];
      const collect = (rules) => {
        for (const rule of Array.from(rules)) {
          if (typeof rule.selectorText === "string") {
            selectors.push(rule.selectorText);
          }
          if (rule.cssRules) {
            collect(rule.cssRules);
          }
        }
      };
      for (const sheet of Array.from(document.styleSheets)) {
        if (sheet.href && sheet.href.includes("laolao-power-settings.css")) {
          continue;
        }
        try {
          collect(sheet.cssRules);
        } catch {
          // Cross-origin sheets are not readable; skip them.
        }
      }
      return {
        native: window[nativeFlag] === true,
        isOpen: window[powerKey].isOpen === true,
        levels: root ? root.querySelectorAll(".pinkie-power__level").length : 0,
        cards: root ? root.querySelectorAll(".pinkie-power__card").length : 0,
        switches: root ? root.querySelectorAll('[role="switch"]').length : 0,
        moreHidden: root?.querySelector("#pinkie-power-more")?.hidden === true,
        hasPanelRule: selectors.some((s) => /#pinkie-power(?![-\w])/.test(s)),
        hasEntryRule: selectors.some((s) => /#pinkie-power-entry(?![-\w])/.test(s)),
      };
    },
    [NATIVE_FLAG, POWER_KEY],
  );

  if (!state.native) {
    throw new Error(`expected window.${NATIVE_FLAG} === true`);
  }
  if (!state.isOpen) {
    throw new Error(`expected window.${POWER_KEY}.isOpen === true`);
  }
  if (state.levels !== 3) {
    throw new Error(`expected 3 .pinkie-power__level buttons, got ${state.levels}`);
  }
  if (state.cards !== 4) {
    throw new Error(`expected 4 .pinkie-power__card elements, got ${state.cards}`);
  }
  if (state.switches !== 1 || !state.moreHidden) {
    throw new Error("expected the 轻量模式 switch and 「更多设置」 folded");
  }
  if (!state.hasPanelRule) {
    throw new Error("cle-core stylesheet is missing #pinkie-power rules");
  }
  if (!state.hasEntryRule) {
    throw new Error("cle-core stylesheet is missing #pinkie-power-entry rules");
  }
  if (interceptedJs < 1) {
    throw new Error("laolao-power-settings.js was never requested/intercepted");
  }
  if (interceptedCss < 1) {
    throw new Error("laolao-power-settings.css was never requested/intercepted");
  }
}

await captureShots({ name: "k6-power-settings", route: "chat", scenario, prepare, setup });
