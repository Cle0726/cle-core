// Run with: node --import tsx tools/pr-shots/n16-desk-reward.mjs --out shots
// N16: Study Desk reward layer wired from laolao-desk-reward.js into cle-core
// (ui/src/lib/study-desk/reward-view.ts over study-desk-views/reward.ts), mounted by the
// native Study Desk host from #532 (installStudyDesk() in ui/src/main.ts). The installed
// Pinkie bundle still ships the legacy injections, so before navigation these files are
// answered with 200 and an empty body, and their <script> tags are stripped from the HTML
// (see stubLegacyInjection):
//   - laolao-study-desk*.js / laolao-study-desk*.css (legacy host, retired by #532)
//   - laolao-desk-reward.js / laolao-desk-reward.css (retired by this PR)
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

const LEGACY_FILE = /\/laolao-(?:study-desk[^/]*|desk-reward)\.(js|css)(\?.*)?$/;
const LEGACY_TAG =
  /<script\b[^>]*\bsrc=["'][^"']*\/laolao-(?:study-desk|desk-reward)[^"']*["'][^>]*>\s*<\/script>/gi;

async function stubLegacyInjection({ page }) {
  await page.route(LEGACY_FILE, (route) => {
    const css = route.request().url().split("?")[0].endsWith(".css");
    return route.fulfill({
      status: 200,
      contentType: css ? "text/css" : "text/javascript",
      body: "",
    });
  });
  // The legacy <script src*="/laolao-study-desk.js"> tag in <head> would make the native
  // host see the old injection and stay inert; strip the retired tags from the HTML.
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|webp|woff2?)$/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = (await response.text()).replace(LEGACY_TAG, "");
      await route.fulfill({ response, body: html });
    },
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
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
  assert.equal(await desk.count(), 1, "exactly one #pinkie-study-desk (the App's native host)");

  const legacyTags = await page.evaluate(
    () =>
      document.querySelectorAll(
        'script[src*="laolao-study-desk"], script[src*="laolao-desk-reward"]',
      ).length,
  );
  assert.equal(legacyTags, 0, "retired legacy script tags must be stripped");

  // The retired injection must not have run, and nothing new may be published.
  const state = await page.evaluate(() => ({
    legacy: Object.hasOwn(window, "__pinkieDeskReward"),
    legacyDesk: Object.hasOwn(window, "__pinkieStudyDesk"),
    rewardGlobals: Object.keys(window).filter((k) => /^__.*reward/i.test(k)),
  }));
  assert.equal(state.legacy, false, "legacy window.__pinkieDeskReward must stay absent");
  assert.equal(state.legacyDesk, false, "legacy window.__pinkieStudyDesk must stay absent");
  assert.deepEqual(state.rewardGlobals, [], "no reward-related window.__* globals may exist");

  // The host opens on its chat view. The rail's 对话 button opens the chat card next to the
  // restored page; pressing it again closes the card, leaving the restored reward page alone.
  const chatButton = page.locator('#pinkie-study-desk .rail [data-go="deskchat"]');
  await chatButton.click();
  await page.waitForFunction(() =>
    document.querySelector("#pinkie-study-desk")?.hasAttribute("data-chat-card"),
  );
  await chatButton.click();
  await page.waitForFunction(
    () => !document.querySelector("#pinkie-study-desk")?.hasAttribute("data-chat-card"),
  );
  // Capture the resting state, not the navigation tooltip from the last click.
  await page.mouse.move(4, 4);
  await page.locator("#pinkie-study-desk .rail button:hover").waitFor({ state: "hidden" });

  const done = page.locator("#pinkie-study-desk .pk-done");
  await done.waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector(".pk-done")?.dataset.settled === "1");
  assert.equal(await done.getAttribute("data-state"), "ok", "reward screen shows the ok state");

  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );

  // Opening/closing the chat card goes through the host's go("deskchat") path, whose
  // not-yet-registered view leaves a transient notice in .desk-status (pre-existing host
  // behaviour, not reward copy). Wait for it to clear, then assert the captured frame has
  // no toast at all — a reward screen must not carry "这一页正在准备…".
  await page.waitForFunction(
    () => !document.querySelector("#pinkie-study-desk .desk-status")?.classList.contains("show"),
    undefined,
    { timeout: 10_000 },
  );
  assert.equal(
    await page.locator("#pinkie-study-desk .desk-status.show").count(),
    0,
    "no transient toast when the reward screen is captured",
  );

  // Production styles only: the reward rules must come from a stylesheet the App loaded
  // itself (the existing study-desk-views CSS boot). Banned keywords are assembled at
  // runtime so this script never carries the literals.
  const banned = { pseudo: [":host", "context"].join("-"), bang: ["!", "important"].join("") };
  const styles = await page.evaluate(({ pseudo, bang }) => {
    const out = { loaded: false, pseudo: false, bang: false };
    for (const sheet of document.styleSheets) {
      let rules;
      try {
        rules = [...sheet.cssRules];
      } catch {
        continue;
      }
      for (const r of rules) {
        const text = r.cssText;
        const reward = /\.pk-(done|jar|stick|stamp)/.test(text);
        if (reward) {
          out.loaded = true;
        }
        if (text.includes(pseudo)) {
          out.pseudo = true;
        }
        if (reward && text.includes(bang)) {
          out.bang = true;
        }
      }
    }
    return out;
  }, banned);
  assert.equal(
    styles.loaded,
    true,
    "reward rules must be loaded by the App (study-desk-views.css)",
  );
  assert.equal(styles.pseudo, false, "host-context pseudo-class is not allowed");
  assert.equal(styles.bang, false, "reward rules must not raise priority with the bang flag");

  // Metre surface: the reward screen carries no explanatory copy.
  assert.equal(
    await done.locator("[data-explain], .metre-hint, .pk-done-event, .pk-done-line").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
}

// captureShots only accepts a bare path (lib.mjs rejects query strings); the session is
// selected through scenario.sessionKey, which lib.mjs seeds into the control settings.
await captureShots({
  name: "n16-desk-reward",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: openReward,
  // Learning mode hides #laolao-session-manager; the native desk root is the landmark.
  ready: "#pinkie-study-desk",
});
