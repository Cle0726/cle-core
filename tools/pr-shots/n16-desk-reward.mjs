// Run with: node --import tsx tools/pr-shots/n16-desk-reward.mjs --out shots
// N16: Study Desk reward layer wired from laolao-desk-reward.js into cle-core
// (ui/src/lib/study-desk/reward-view.ts over study-desk-views/reward.ts).
// The installed Pinkie bundle still ships the legacy injection, so before
// navigation these files are answered with 200 and an empty body
// (see stubLegacyInjection):
//   - laolao-desk-reward.js
//   - laolao-desk-reward.css
// No other injection is blocked. Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n16-desk-reward.mjs needs SHOTS_MODE=pinkie");
}

const SESSION_KEY = "agent:learning:main";
const REWARD_SUMMARY = {
  stars: 5,
  accuracy: 0.9,
  ms: 188_000,
  firstFinishToday: true,
  streak: { current: 3, week: [true, true, true, false, false, false, false] },
  jar: { today: 2, goal: 2, unit: "sets", filledNow: true },
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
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
  await page.route(/\/laolao-desk-reward\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route(/\/laolao-desk-reward\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
    window.n16GlobalsBefore = Object.keys(window).filter((k) => k.startsWith("__"));
  });
  // The host restores the saved page on mount, so the reward screen is reached
  // through its own persisted state rather than any new entry point.
  await page.addInitScript(
    ({ key, summary }) => {
      localStorage.setItem(
        `pinkie-desk-pages:${key}`,
        JSON.stringify({ panes: [{ view: "reward", rewardSummary: summary }] }),
      );
    },
    { key: SESSION_KEY, summary: REWARD_SUMMARY },
  );
}

async function openReward({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  // The retired injection must not have run, and nothing new may be published.
  const state = await page.evaluate(() => ({
    legacy: Object.hasOwn(window, "__pinkieDeskReward"),
    added: Object.keys(window)
      .filter((k) => k.startsWith("__"))
      .filter((k) => !(window.n16GlobalsBefore || []).includes(k)),
  }));
  assert.equal(state.legacy, false, "legacy window.__pinkieDeskReward must stay absent");
  assert.deepEqual(state.added, [], "new code must not publish window.__* globals");

  const done = page.locator("#pinkie-study-desk .pk-done");
  await done.waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector(".pk-done")?.dataset.settled === "1");

  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );

  // Stylesheets must not use :host-context() or !important in the reward rules.
  const bad = await page.evaluate(() => {
    const out = { hostContext: false, important: false };
    for (const sheet of document.styleSheets) {
      let rules;
      try {
        rules = [...sheet.cssRules];
      } catch {
        continue;
      }
      for (const r of rules) {
        const text = r.cssText;
        if (text.includes(":host-context")) {
          out.hostContext = true;
        }
        if (/\.pk-(done|jar|stick|stamp)/.test(text) && text.includes("!important")) {
          out.important = true;
        }
      }
    }
    return out;
  });
  assert.equal(bad.hostContext, false, ":host-context() is not allowed");
  assert.equal(bad.important, false, "reward rules must not use !important");

  // Metre surface: the reward screen carries no explanatory copy.
  assert.equal(
    await page.locator("#pinkie-study-desk .pk-done [data-explain], .pk-done .metre-hint").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
}

await captureShots({
  name: "n16-desk-reward",
  route: `chat?session=${encodeURIComponent(SESSION_KEY)}`,
  scenario,
  prepare: stubLegacyInjection,
  setup: openReward,
});
