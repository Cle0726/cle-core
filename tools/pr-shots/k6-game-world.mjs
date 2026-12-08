// Run with: node --import tsx tools/pr-shots/k6-game-world.mjs --out shots
// K6: laolao-game-world.js (+ .css) migrated into cle-core. The world map is the K6-22b port in
// ui/src/lib/study-game-modes/world.ts; ui/src/pages/chat/game-world-boot.ts registers its
// `gamemap` study-desk view (and the FX book scene) and publishes window.__pinkieGameWorld
// ({layout}); its styles moved to ui/src/styles/study-game-world.css.
//
// Blocked legacy injection (200, empty body): laolao-game-world.js, laolao-game-world.css.
// The study desk only mounts in learning sessions, so an init script records the views that
// get registered through window.__pinkieStudyDesk.registerView, and the script mounts the
// `gamemap` view the native boot registered into a study-desk host in flat mode (headless CI
// has no reliable WebGL). Map data comes from the mocked pinkie.learning.game.world.
//
// Coordinator 12-08 01:58 (the first run showed only the empty project-mode chat home): the page
// now boots in learning mode (session agent:learning:main), so the live learning desk (still the
// laolao-study-desk.js injection) mounts #pinkie-study-desk, and the map is laid into that desk
// instead of a desk of our own. lib.mjs forces laolao:active-mode=project in its init script;
// until kx6's readySelector option lands, the init script below rewrites that write. setup waits
// for the boot signals lib.mjs:122 waits for BEFORE mounting, then for the map to be really
// visible (getClientRects, topmost at its centre) and scrolls it into view.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-world.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGameWorld";
const BLOCKED = /\/laolao-game-world\.(?:js|css)(?:[?#]|$)/;
const node = (id, name, state, extra = {}) => ({ id, name, state, kind: "lesson", ...extra });
const world = {
  title: "上岸之书",
  status: "ready",
  regions: [
    {
      id: "vocab",
      name: "词汇沼泽",
      order: 1,
      nodes: [
        node("v1", "高频动词", "gold", { order: 1 }),
        node("v2", "形容词辨析", "lit", { order: 2, fade: 0.4 }),
        node("v3", "固定搭配", "explored", { order: 3, monsters: 2 }),
        node("v4", "词形变化", "explored", { order: 4, due: 3 }),
        node("v5", "短语动词", "fog", { order: 5 }),
        node("v6", "沼泽守关", "fog", { order: 6, kind: "guard" }),
      ],
    },
    {
      id: "grammar",
      name: "语法山脉",
      order: 2,
      nodes: [node("g1", "时态", "fog", { order: 1 }), node("g2", "从句", "fog", { order: 2 })],
    },
  ],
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
    "pinkie.learning.game.world": world,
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
  name: "k6-game-world",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, theme }) => {
    await page.waitForFunction(() => Boolean(window.shotDeskViews?.gamemap), undefined, {
      timeout: 30_000,
    });
    // Learning mode: the live learning desk mounts #pinkie-study-desk (no desk of our own).
    await page.locator("#pinkie-study-desk").waitFor({ state: "attached", timeout: 30_000 });
    // Boot first (same signals lib.mjs waits for after setup), so nothing re-renders over the map.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.waitForFunction(
      (want) => document.getElementById("pinkie-study-desk")?.dataset.theme === want,
      theme === "dark" ? "night" : "day",
      { timeout: 30_000 },
    );
    const mounted = await page.evaluate(
      async ({ name }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const view = window.shotDeskViews.gamemap;
        // The live learning desk: its rail/content stay; the map page is laid over them.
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
          display: "block",
          // The desk's chat view is pointer-events:none; the map takes input.
          pointerEvents: "auto",
        });
        desk.append(host);
        await view.mount(host, { local: () => ({ mapMode: "flat" }) });
        return {
          accessor: typeof slot?.get === "function",
          keys: Object.keys(window[name]).toSorted(),
          title: view.title,
          wide: view.wide,
          mode: document.documentElement.dataset.laolaoMode ?? "",
          desks: document.querySelectorAll("#pinkie-study-desk").length,
        };
      },
      { name: BRIDGE },
    );
    await page.locator("[data-k6-shot-host] .pkw-pin").first().waitFor({ timeout: 30_000 });
    // The flat map's scenery (laolao-game-world.js:184-185): region ids are the real asset dirs,
    // so g.art resolves world/pretco-b/vocab/base and the art must be drawn and loaded.
    await page.waitForFunction(
      () => {
        const img = document.querySelector("[data-k6-shot-host] img.pkw-flat__art");
        return Boolean(img && img.complete && img.naturalWidth > 0);
      },
      undefined,
      { timeout: 30_000 },
    );
    const art = await page
      .locator("[data-k6-shot-host] img.pkw-flat__art")
      .first()
      .getAttribute("src");
    assert.match(art ?? "", /world\/pretco-b\/vocab\//, `flat map art: ${art}`);
    const report = await page.evaluate(() => {
      const root = document.querySelector("[data-k6-shot-host]");
      const pin = root.querySelector(".pkw-pin");
      const stage = root.querySelector(".pkw-stage");
      // mount() puts .pkw-page on the host itself (as laolao-game-world.js:207 did).
      return {
        pages: Number(root.matches(".pkw-page")) + root.querySelectorAll(".pkw-page").length,
        flats: root.querySelectorAll(".pkw-flat").length,
        pins: root.querySelectorAll(".pkw-pin").length,
        tabs: root.querySelectorAll(".pkw-tab").length,
        title: root.querySelector(".pkw-page h2")?.textContent ?? "",
        pinPosition: pin ? getComputedStyle(pin).position : "",
        stageHeight: stage ? Math.round(stage.getBoundingClientRect().height) : 0,
      };
    });
    console.log(`k6-game-world(${theme}): ${JSON.stringify({ ...mounted, ...report })}`);
    assert.equal(mounted.accessor, true, "native accessor must own __pinkieGameWorld");
    assert.deepEqual(mounted.keys, ["layout"]);
    assert.equal(mounted.title, "上岸之书");
    assert.equal(mounted.wide, true);
    assert.equal(report.pages, 1, "exactly one gamemap page");
    assert.equal(report.flats, 1, "flat map rendered");
    assert.equal(report.pins, world.regions[0].nodes.length);
    assert.equal(report.tabs, world.regions.length);
    assert.equal(report.title, "上岸之书");
    // The migrated stylesheet is live: pins and the stage are laid out by study-game-world.css.
    assert.equal(report.pinPosition, "absolute", JSON.stringify(report));
    assert.ok(report.stageHeight >= 360, JSON.stringify(report));
    assert.ok(blocked.size > 0, "legacy laolao-game-world.* must be requested and blocked");
    assert.equal(mounted.mode, "learning", JSON.stringify(mounted));
    assert.equal(
      mounted.desks,
      1,
      "exactly one #pinkie-study-desk (the live desk, none of our own)",
    );
    // Coordinator 12-08 01:58: the map must be really on screen, not only in the DOM.
    await page.waitForFunction(
      () => {
        const stage = document.querySelector("[data-k6-shot-host] .pkw-stage");
        return Boolean(stage && stage.getClientRects().length > 0);
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.locator("[data-k6-shot-host] .pkw-stage").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const topmost = await page.evaluate(() => {
      const stage = document.querySelector("[data-k6-shot-host] .pkw-stage");
      if (!stage || stage.getClientRects().length === 0) {
        return false;
      }
      const r = stage.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.width > 0 && r.height > 0 && Boolean(hit && stage.contains(hit));
    });
    assert.equal(topmost, true, "world map stage must be visible and topmost at its centre");
    assert.equal(
      await page.locator("[data-k6-shot-host] .pkw-pin").first().isVisible(),
      true,
      "map pins must be visible",
    );
  },
});
