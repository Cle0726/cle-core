// Run with: node --import tsx tools/pr-shots/k6-game-hud.mjs --out shots
// K6: laolao-game-hud.js (+ .css) migrated into cle-core. The client / camp / HUD is the K6-22a
// port in ui/src/lib/study-game/hud.ts; ui/src/pages/chat/game-hud-boot.ts publishes it as the
// lazy window.__pinkieGame accessor and registers the camp as the study desk's `today` view;
// its styles moved to ui/src/styles/study-game-hud.css.
//
// Blocked legacy injection (200, empty body): laolao-game-hud.js, laolao-game-hud.css.
// The study desk only mounts in learning sessions, so an init script records the views that
// get registered through window.__pinkieStudyDesk.registerView, and the script mounts the
// `today` (营地) view the native boot registered into a study-desk host. Game data comes from
// the mocked pinkie.learning.game.state / forms.list.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-hud.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGame";
const BLOCKED = /\/laolao-game-hud\.(?:js|css)(?:[?#]|$)/;
const LEGACY_KEYS = [
  "ambient",
  "art",
  "avatarArt",
  "backLabel",
  "backTarget",
  "bonusText",
  "cache",
  "call",
  "equippedForm",
  "fmt",
  "formOf",
  "forms",
  "fxForm",
  "glyph",
  "goBack",
  "hud",
  "iconArt",
  "manifest",
  "markSeen",
  "on",
  "open",
  "pending",
  "plain",
  "play",
  "portrait",
  "refresh",
  "rewardText",
  "startNode",
  "state",
  "toast",
  "ultArt",
];
const state = {
  quiet: false,
  season: { name: "初冬", limitedSkus: [] },
  wallet: { stars: 128, seals: 3, shards: {} },
  form: { equipped: "daily", levels: { daily: { lv: 3, xp: 40, prev: 0, next: 100 } } },
  today: { streak: 4, jar: { sets: 2, goal: 5 }, quests: [], chestReady: false },
  monsters: { due: 2 },
  targets: { list: [] },
  wishlist: [],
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
  name: "k6-game-hud",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, theme }) => {
    await page.waitForFunction(() => Boolean(window.shotDeskViews?.today), undefined, {
      timeout: 30_000,
    });
    const mounted = await page.evaluate(
      ({ name, night }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const view = window.shotDeskViews.today;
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
          inset: "56px 6% auto",
          zIndex: "50",
          display: "block",
        });
        const host = document.createElement("section");
        host.className = "view";
        desk.replaceChildren(host);
        let fellBack = false;
        void view.mount(host, {
          local: () => ({}),
          pane: { builtin: { mountToday: () => (fellBack = true) } },
        });
        window.shotCampFellBack = () => fellBack;
        return {
          accessor: typeof slot?.get === "function",
          keys: Object.keys(window[name]).toSorted(),
          frozen: Object.isFrozen(window[name]),
          title: view.title,
        };
      },
      { name: BRIDGE, night: theme === "dark" },
    );
    await page.locator("#pinkie-study-desk .pkg-camp__top").waitFor({ timeout: 30_000 });
    const report = await page.evaluate(() => {
      const root = document.getElementById("pinkie-study-desk");
      const camp = root.querySelector(".pkg-camp");
      return {
        fellBack: window.shotCampFellBack(),
        camps: root.querySelectorAll(".pkg-camp").length,
        tops: root.querySelectorAll(".pkg-camp__top").length,
        tabs: root.querySelectorAll('.pkg-seg [role="tab"]').length,
        campDisplay: camp ? getComputedStyle(camp).display : "",
        campHeight: camp ? Math.round(camp.getBoundingClientRect().height) : 0,
      };
    });
    console.log(`k6-game-hud(${theme}): ${JSON.stringify({ ...mounted, ...report })}`);
    assert.equal(mounted.accessor, true, "native accessor must own __pinkieGame");
    assert.deepEqual(mounted.keys, LEGACY_KEYS);
    assert.equal(mounted.frozen, true);
    assert.equal(mounted.title, "营地");
    assert.equal(report.fellBack, false, "camp must render, not fall back to the old today page");
    assert.equal(report.camps, 1, "exactly one camp");
    assert.equal(report.tops, 1, "exactly one camp HUD header");
    assert.ok(report.tabs >= 2, JSON.stringify(report));
    // The migrated stylesheet is live: the camp is laid out by study-game-hud.css.
    assert.equal(report.campDisplay, "grid", JSON.stringify(report));
    assert.ok(report.campHeight > 200, JSON.stringify(report));
    assert.ok(blocked.size > 0, "legacy laolao-game-hud.* must be requested and blocked");
  },
});
