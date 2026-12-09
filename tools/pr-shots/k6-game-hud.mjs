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
//
// Coordinator 12-08 01:58 (#613 / #621 shots showed only the empty project-mode chat home; same
// setup here): the page now boots in learning mode (session agent:learning:main), so the live
// learning desk (still the laolao-study-desk.js injection) mounts #pinkie-study-desk, and the camp
// is laid into that desk instead of a desk of our own. lib.mjs forces laolao:active-mode=project
// in its init script; until kx6's readySelector option lands, the init script below rewrites that
// write. setup waits for the boot signals lib.mjs:122 waits for BEFORE mounting, then for the
// camp to be really visible (getClientRects, topmost at its centre) and scrolls it into view.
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
  sessionKey: "agent:learning:main",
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
  // Runs before lib.mjs's init script: keep its mode writes on learning, not project.
  await page.addInitScript(() => {
    const MODE_KEYS = new Set(["laolao:active-mode", "laolao.workspaceMode.v1"]);
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      return setItem.call(this, key, MODE_KEYS.has(key) ? "learning" : value);
    };
    const setMode = () => {
      if (document.documentElement) {
        document.documentElement.dataset.laolaoMode = "learning";
      }
    };
    setMode();
    document.addEventListener("readystatechange", setMode);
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
    // Learning mode: the live learning desk mounts #pinkie-study-desk (no desk of our own).
    await page.locator("#pinkie-study-desk").waitFor({ state: "attached", timeout: 30_000 });
    // Boot first (same signals lib.mjs waits for after setup), so nothing re-renders over the camp.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.waitForFunction(
      (want) => document.getElementById("pinkie-study-desk")?.dataset.theme === want,
      theme === "dark" ? "night" : "day",
      { timeout: 30_000 },
    );
    const mounted = await page.evaluate(
      ({ name }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const view = window.shotDeskViews.today;
        // The live learning desk: its rail/content stay; the camp page is laid over them.
        const desk = document.getElementById("pinkie-study-desk");
        const host = document.createElement("section");
        host.className = "view";
        host.dataset.k6ShotHost = "";
        Object.assign(host.style, {
          position: "fixed",
          inset: "56px 6% auto",
          maxHeight: "calc(100vh - 80px)",
          overflow: "auto",
          zIndex: "2147483000",
          // No inline display: `#pinkie-study-desk .view.pkg-camp` makes the host a grid.
          // The desk's chat view is pointer-events:none; the camp takes input.
          pointerEvents: "auto",
        });
        // Coordinator 12-08 06:22 (#626@85ca9c09 1440 dark): the fixed 6% inset started at x≈86
        // and covered the session sidebar. The legacy desk lays views inside itself
        // (laolao-study-desk.css `.view{inset:14px 14px 14px 100px}`), never over the sidebar, so
        // the camp goes over the main area only, as #613 / #615 do: the chat column (widest visible
        // textarea), and never left of the visible sidebar's right edge.
        const sidebarRight = Math.max(
          0,
          ...[...document.querySelectorAll("#laolao-session-manager, app-sidebar, .sidebar, aside")]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.left < 40 && r.width < innerWidth / 2)
            .map((r) => r.right),
        );
        const composer = [...document.querySelectorAll("textarea")]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 200 && r.height > 0)
          .toSorted((a, b) => b.width - a.width)[0];
        const left = Math.round(Math.max(composer?.left ?? 0, sidebarRight + 16));
        const right = composer ? Math.round(composer.right) : innerWidth - 24;
        Object.assign(host.style, {
          inset: "auto",
          top: "56px",
          left: `${left}px`,
          width: `${Math.max(320, right - left)}px`,
          maxHeight:
            composer && composer.top - 72 >= 360
              ? `${Math.round(composer.top - 72)}px`
              : "calc(100vh - 80px)",
        });
        window.shotSidebarRight = sidebarRight;
        desk.append(host);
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
          mode: document.documentElement.dataset.laolaoMode ?? "",
          desks: document.querySelectorAll("#pinkie-study-desk").length,
        };
      },
      { name: BRIDGE },
    );
    await page.locator("[data-k6-shot-host] .pkg-camp__top").waitFor({ timeout: 30_000 });
    const report = await page.evaluate(() => {
      const root = document.querySelector("[data-k6-shot-host]");
      // mount() puts .pkg-camp on the host itself (as laolao-game-hud.js:215 did).
      const camp = root.matches(".pkg-camp") ? root : root.querySelector(".pkg-camp");
      return {
        fellBack: window.shotCampFellBack(),
        camps: Number(root.matches(".pkg-camp")) + root.querySelectorAll(".pkg-camp").length,
        tops: root.querySelectorAll(".pkg-camp__top").length,
        tabs: root.querySelectorAll('.pkg-seg [role="tab"]').length,
        campDisplay: camp ? getComputedStyle(camp).display : "",
        campHeight: camp ? Math.round(camp.getBoundingClientRect().height) : 0,
        // Coordinator 12-08 01:58 (#628): no 0-1 fraction may render as a percentage.
        fractionPercents: root.textContent.match(/\b0\.\d+\s*%/g) ?? [],
      };
    });
    console.log(`k6-game-hud(${theme}): ${JSON.stringify({ ...mounted, ...report })}`);
    assert.equal(mounted.accessor, true, "native accessor must own __pinkieGame");
    assert.deepEqual(mounted.keys, LEGACY_KEYS);
    assert.equal(mounted.frozen, true);
    assert.equal(mounted.title, "营地");
    assert.equal(mounted.mode, "learning", JSON.stringify(mounted));
    assert.equal(
      mounted.desks,
      1,
      "exactly one #pinkie-study-desk (the live desk, none of our own)",
    );
    assert.equal(report.fellBack, false, "camp must render, not fall back to the old today page");
    assert.equal(report.camps, 1, "exactly one camp");
    assert.equal(report.tops, 1, "exactly one camp HUD header");
    assert.ok(report.tabs >= 2, JSON.stringify(report));
    // The migrated stylesheet is live: the camp is laid out by study-game-hud.css.
    assert.equal(report.campDisplay, "grid", JSON.stringify(report));
    assert.ok(report.campHeight > 200, JSON.stringify(report));
    assert.deepEqual(report.fractionPercents, [], JSON.stringify(report));
    assert.ok(blocked.size > 0, "legacy laolao-game-hud.* must be requested and blocked");
    // Coordinator 12-08 01:58: the camp must be really on screen, not only in the DOM.
    await page.waitForFunction(
      () => {
        const top = document.querySelector("[data-k6-shot-host] .pkg-camp__top");
        return Boolean(top && top.getClientRects().length > 0);
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.locator("[data-k6-shot-host] .pkg-camp__top").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const topmost = await page.evaluate(() => {
      const top = document.querySelector("[data-k6-shot-host] .pkg-camp__top");
      if (!top || top.getClientRects().length === 0) {
        return false;
      }
      const r = top.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.width > 0 && r.height > 0 && Boolean(hit && top.contains(hit));
    });
    assert.equal(topmost, true, "camp HUD header must be visible and topmost at its centre");
    // Coordinator 12-08 06:22: the camp stays in the main area, right of the session sidebar.
    const geometry = await page.evaluate(() => {
      const r = document.querySelector("[data-k6-shot-host]").getBoundingClientRect();
      return {
        hostLeft: Math.round(r.left),
        hostRight: Math.round(r.right),
        sidebarRight: Math.round(window.shotSidebarRight),
        viewport: innerWidth,
      };
    });
    assert.ok(
      geometry.hostLeft >= geometry.sidebarRight && geometry.hostRight <= geometry.viewport,
      `camp must not cover the session sidebar: ${JSON.stringify(geometry)}`,
    );
  },
});
