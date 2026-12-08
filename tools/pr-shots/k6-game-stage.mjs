// Run with: node --import tsx tools/pr-shots/k6-game-stage.mjs --out shots
// K6: laolao-game-stage.js (+ .css) migrated into cle-core. The stage is the K6-22a port in
// ui/src/lib/study-game/stage.ts; ui/src/pages/chat/game-stage-boot.ts publishes it as the lazy
// window.__pinkieGameStage accessor, and its styles moved to ui/src/styles/study-game-stage.css.
//
// Blocked legacy injection (200, empty body): laolao-game-stage.js, laolao-game-stage.css.
// The practice page that mounts the band (laolao-game-practice.js) is the next K6 PR, so the
// script mounts one band + answer-page controls through the native bridge into a study-desk
// host, as the practice page does (mountSet), and asserts the native accessor owns the name.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-stage.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGameStage";
const BLOCKED = /\/laolao-game-stage\.(?:js|css)(?:[?#]|$)/;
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
}

await captureShots({
  name: "k6-game-stage",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, theme }) => {
    await page.waitForFunction((name) => Boolean(window[name]?.create), BRIDGE, {
      timeout: 30_000,
    });
    const report = await page.evaluate(
      ({ name, night }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const S = window[name];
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
          inset: "64px 8% auto",
          zIndex: "50",
          display: "block",
        });
        const host = document.createElement("section");
        host.className = "view pkq pkp-set";
        desk.replaceChildren(host);
        const items = [
          { qkind: "choice", point: "时态", no: 3, itemId: "shot-1" },
          { qkind: "choice", point: "时态", no: 4, itemId: "shot-2" },
          { qkind: "choice", point: "时态", no: 5, itemId: "shot-3" },
        ];
        const waves = S.waves(items);
        const stage = S.create({ scene: S.sceneOf(items[0]), total: items.length });
        stage.top.prepend(S.closeButton("退出刷题，回到考场"));
        stage.setTitle("DRILL · 真题", "时态专项");
        stage.setWaveMarks(waves);
        stage.setEnemy({ ...waves[0], hp: waves[0].size, left: 2 }, { instant: true });
        stage.setHearts({ max: 3, left: 2 }, { instant: true });
        stage.setCombo(3);
        stage.setGauge(0.6);
        stage.setProgress(["right", "wrong", undefined], 2);
        host.append(stage.root);
        const body = document.createElement("div");
        body.className = "pkq-body";
        const card = document.createElement("div");
        card.className = "pkq-card";
        const q = document.createElement("p");
        q.textContent = "She ___ to school by bike every day.";
        card.append(q);
        for (const [key, text] of [
          ["A", "go"],
          ["B", "goes"],
          ["C", "went"],
          ["D", "going"],
        ]) {
          card.append(S.optionButton(key, text));
        }
        card.append(S.actionButton("出手"));
        body.append(card);
        host.append(body);
        const band = host.querySelector(".pkq-band");
        const box = band?.getBoundingClientRect();
        return {
          accessor: typeof slot?.get === "function",
          keys: Object.keys(S).toSorted(),
          deskExisted,
          waves: waves.length,
          bands: host.querySelectorAll(".pkq-band").length,
          options: card.querySelectorAll(".pkq-opt").length,
          bandHeight: box ? Math.round(box.height) : 0,
          bandPosition: band ? getComputedStyle(band).position : "",
        };
      },
      { name: BRIDGE, night: theme === "dark" },
    );
    console.log(`k6-game-stage(${theme}): ${JSON.stringify(report)}`);
    assert.equal(report.accessor, true, "native accessor must own __pinkieGameStage");
    assert.deepEqual(report.keys, [
      "SCENES",
      "actionButton",
      "closeButton",
      "create",
      "ghostButton",
      "icon",
      "optionButton",
      "rankBadge",
      "reduced",
      "sceneOf",
      "sfx",
      "speciesOf",
      "waves",
    ]);
    assert.equal(report.bands, 1, "exactly one stage band");
    assert.equal(report.options, 4);
    // The migrated stylesheet is live: the band is laid out by study-game-stage.css.
    assert.ok(report.bandHeight > 60, JSON.stringify(report));
    assert.notEqual(report.bandPosition, "static", JSON.stringify(report));
    assert.ok(blocked.size > 0, "legacy laolao-game-stage.* must be requested and blocked");
  },
});
