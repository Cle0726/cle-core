// Run with: node --import tsx tools/pr-shots/k6-game-practice.mjs --out shots
// K6: laolao-game-practice.js (+ .css) migrated into cle-core. The question bank is the K6-22b
// port in ui/src/lib/study-game-modes/practice.ts; ui/src/pages/chat/game-practice-boot.ts
// registers its `gamepractice` / `gamepracset` study-desk views and publishes
// window.__pinkieGamePractice ({openSet, startPoint, letterChoices}); its styles moved to
// ui/src/styles/study-game-practice.css.
//
// Blocked legacy injection (200, empty body): laolao-game-practice.js, laolao-game-practice.css.
// The study desk only mounts in learning sessions, so an init script records the views that
// get registered through window.__pinkieStudyDesk.registerView, and the script mounts the
// `gamepractice` view the native boot registered into a study-desk host. The bank overview
// comes from the mocked pinkie.learning.game.practice.overview.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-practice.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGamePractice";
const BLOCKED = /\/laolao-game-practice\.(?:js|css)(?:[?#]|$)/;
const point = (id, name, area, total, done, acc) => ({ id, name, area, total, done, acc });
const overview = {
  total: 120,
  papers: 6,
  wrong: 8,
  random: { total: 120, done: 30 },
  areas: [
    { id: "grammar", name: "语法" },
    { id: "vocab", name: "词汇" },
  ],
  points: [
    point("tense", "时态", "grammar", 24, 12, 58),
    point("clause", "定语从句", "grammar", 18, 6, 83),
    point("collocation", "固定搭配", "vocab", 30, 0, null),
  ],
  kinds: [
    { id: "choice", name: "单项选择", total: 60, done: 18 },
    { id: "reading", name: "阅读理解", total: 40, done: 0 },
  ],
  reserved: [],
};
const state = {
  quiet: false,
  season: { name: "初冬", limitedSkus: [] },
  wallet: { stars: 128, seals: 3, shards: {} },
  form: { equipped: "daily", levels: { daily: { lv: 3, xp: 40, prev: 0, next: 100 } } },
  today: { streak: 4, jar: { sets: 1, goal: 2 }, quests: [], chestReady: false },
  monsters: { due: 0 },
};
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
    "pinkie.learning.game.state": state,
    "pinkie.learning.game.forms.list": { forms: [{ id: "daily", name: "日常碧琪" }] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.game.practice.overview": overview,
  },
};

const blocked = new Set();
async function stubLegacyInjection({ page }) {
  await page.route(BLOCKED, (route) => {
    blocked.add(new URL(route.request().url()).pathname);
    return route.fulfill({
      status: 200,
      contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
      body: "",
    });
  });
  // Record views registered through the (legacy) study desk's public registerView.
  await page.addInitScript(() => {
    const views = {};
    window.shotDeskViews = views;
    let desk;
    Object.defineProperty(window, "__pinkieStudyDesk", {
      configurable: true,
      enumerable: true,
      get: () => desk,
      set(incoming) {
        let next = incoming;
        if (next && typeof next.registerView === "function") {
          const register = next.registerView;
          const wrapped = (id, def) => {
            views[id] = def;
            return register(id, def);
          };
          try {
            next.registerView = wrapped;
          } catch {
            next = { ...next, registerView: wrapped };
          }
          if (next.registerView !== wrapped) {
            next = { ...next, registerView: wrapped };
          }
        }
        desk = next;
      },
    });
  });
}

await captureShots({
  name: "k6-game-practice",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, theme }) => {
    await page.waitForFunction(
      () => Boolean(window.shotDeskViews?.gamepractice && window.shotDeskViews?.gamepracset),
      undefined,
      { timeout: 30_000 },
    );
    const mounted = await page.evaluate(
      ({ name, night }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const view = window.shotDeskViews.gamepractice;
        let desk = document.getElementById("pinkie-study-desk");
        if (!desk) {
          desk = document.createElement("div");
          desk.id = "pinkie-study-desk";
          desk.className = "pk-ink";
          document.body.append(desk);
        }
        if (night) {
          desk.dataset.theme = "night";
        }
        Object.assign(desk.style, {
          position: "fixed",
          inset: "56px 6% 24px",
          zIndex: "50",
          display: "block",
        });
        const host = document.createElement("section");
        host.className = "view";
        host.style.height = "100%";
        desk.replaceChildren(host);
        void view.mount(host, { local: () => ({}) });
        return {
          accessor: typeof slot?.get === "function",
          keys: Object.keys(window[name]),
          frozen: Object.isFrozen(window[name]),
          title: view.title,
          wide: view.wide,
          setTitle: window.shotDeskViews.gamepracset.title,
        };
      },
      { name: BRIDGE, night: theme === "dark" },
    );
    await page.locator("#pinkie-study-desk .pkp-hero").waitFor({ timeout: 30_000 });
    const report = await page.evaluate(() => {
      const root = document.getElementById("pinkie-study-desk");
      const home = root.querySelector(".view.pkp-home");
      return {
        homes: root.querySelectorAll(".pkp-home").length,
        heroes: root.querySelectorAll(".pkp-hero").length,
        quick: root.querySelectorAll(".pkp-qcard").length,
        rows: root.querySelectorAll(".pkp-prow").length,
        empty: root.querySelectorAll(".pkp-empty").length,
        homeDisplay: home ? getComputedStyle(home).display : "",
        // Coordinator 12-08 01:58: point.acc is a 0-100 percentage; a 0-1 value shows as 0.58%.
        fractionPercents: root.textContent.match(/\b0\.\d+\s*%/g) ?? [],
        percents: root.textContent.match(/\b\d+(?:\.\d+)?\s*%/g) ?? [],
      };
    });
    console.log(`k6-game-practice(${theme}): ${JSON.stringify({ ...mounted, ...report })}`);
    assert.equal(mounted.accessor, true, "native accessor must own __pinkieGamePractice");
    assert.deepEqual(mounted.keys, ["openSet", "startPoint", "letterChoices"]);
    assert.equal(mounted.frozen, true);
    assert.equal(mounted.title, "刷题");
    assert.equal(mounted.wide, true);
    assert.equal(mounted.setTitle, "刷题");
    assert.equal(report.homes, 1, "exactly one question-bank page");
    assert.equal(report.heroes, 1, "exactly one hero banner");
    assert.equal(report.empty, 0, "the mocked bank is not empty");
    assert.ok(report.quick >= 1, JSON.stringify(report));
    // The migrated stylesheet is live: the page is laid out by study-game-practice.css.
    assert.equal(report.homeDisplay, "flex", JSON.stringify(report));
    assert.ok(blocked.size > 0, "legacy laolao-game-practice.* must be requested and blocked");
    assert.deepEqual(report.fractionPercents, [], JSON.stringify(report));
  },
});
