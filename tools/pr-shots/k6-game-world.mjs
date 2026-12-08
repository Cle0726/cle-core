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
      id: "shot-vocab",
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
      id: "shot-grammar",
      name: "语法山脉",
      order: 2,
      nodes: [node("g1", "时态", "fog", { order: 1 }), node("g2", "从句", "fog", { order: 2 })],
    },
  ],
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
    const mounted = await page.evaluate(
      async ({ name, night }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const view = window.shotDeskViews.gamemap;
        let desk = document.getElementById("pinkie-study-desk");
        const deskExisted = Boolean(desk);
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
        await view.mount(host, { local: () => ({ mapMode: "flat" }) });
        return {
          accessor: typeof slot?.get === "function",
          keys: Object.keys(window[name]).toSorted(),
          title: view.title,
          wide: view.wide,
          deskExisted,
        };
      },
      { name: BRIDGE, night: theme === "dark" },
    );
    await page.locator("#pinkie-study-desk .pkw-pin").first().waitFor({ timeout: 30_000 });
    const report = await page.evaluate(() => {
      const root = document.getElementById("pinkie-study-desk");
      const pin = root.querySelector(".pkw-pin");
      const stage = root.querySelector(".pkw-stage");
      return {
        pages: root.querySelectorAll(".pkw-page").length,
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
  },
});
