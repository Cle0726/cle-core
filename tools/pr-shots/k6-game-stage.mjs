// Run with: node --import tsx tools/pr-shots/k6-game-stage.mjs --out shots
// K6: laolao-game-stage.js (+ .css) migrated into cle-core. The stage is the K6-22a port in
// ui/src/lib/study-game/stage.ts; ui/src/pages/chat/game-stage-boot.ts publishes it as the lazy
// window.__pinkieGameStage accessor, and its styles moved to ui/src/styles/study-game-stage.css.
//
// Blocked legacy injection (200, empty body): laolao-game-stage.js, laolao-game-stage.css.
// The practice page that mounts the band (laolao-game-practice.js) is the next K6 PR, so the
// script mounts one band + answer-page controls through the native bridge into a study-desk
// host, as the practice page does (mountSet), and asserts the native accessor owns the name.
//
// Coordinator 12-08 01:58 (run 48014110731 showed only the empty project-mode chat home): the
// page now boots in learning mode (session agent:learning:main) so the live learning desk mounts
// #pinkie-study-desk (still the laolao-study-desk.js injection: the native host is not on main
// yet), and the band is laid into that desk. lib.mjs forces laolao:active-mode=project in its
// init script; until kx6's readySelector option lands, the init script below rewrites that write.
// setup waits for the same boot signals lib.mjs:122 waits for BEFORE mounting, then waits for the
// band to be really visible (getClientRects, topmost at its centre) and scrolls it into view.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-game-stage.mjs needs SHOTS_MODE=pinkie");
}

const BRIDGE = "__pinkieGameStage";
const BLOCKED = /\/laolao-game-stage\.(?:js|css)(?:[?#]|$)/;
const SESSION_KEY = "agent:learning:main";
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
    // Learning mode: the live learning desk mounts #pinkie-study-desk (no desk of our own).
    await page.locator("#pinkie-study-desk").waitFor({ state: "attached", timeout: 30_000 });
    // Boot first (same signals lib.mjs waits for after setup), so nothing re-renders over the band.
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.waitForFunction(
      (want) => document.getElementById("pinkie-study-desk")?.dataset.theme === want,
      theme === "dark" ? "night" : "day",
      { timeout: 30_000 },
    );
    const report = await page.evaluate(
      ({ name }) => {
        const slot = Object.getOwnPropertyDescriptor(window, name);
        const S = window[name];
        // The live learning desk (mounted in learning mode). Its rail/content stay
        // as they are; the practice set is laid over them, as the practice page shows it.
        const desk = document.getElementById("pinkie-study-desk");
        const host = document.createElement("section");
        host.className = "view pkq pkp-set";
        host.dataset.k6ShotHost = "";
        Object.assign(host.style, {
          position: "fixed",
          inset: "64px 8% auto",
          maxHeight: "calc(100vh - 96px)",
          overflow: "auto",
          zIndex: "2147483000",
          display: "block",
          // The desk's chat view is pointer-events:none; the practice set takes input.
          pointerEvents: "auto",
        });
        // #613 shots 48036726508: a fixed 8% inset ran over the session sidebar and the
        // composer. Lay the set over the chat column instead: the widest visible
        // textarea's left/right edges, ending just above it.
        const composer = [...document.querySelectorAll("textarea")]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 200 && r.height > 0)
          .toSorted((a, b) => b.width - a.width)[0];
        if (composer && composer.top - 76 >= 360) {
          Object.assign(host.style, {
            inset: "auto",
            top: "64px",
            left: `${Math.round(composer.left)}px`,
            width: `${Math.round(composer.width)}px`,
            maxHeight: `${Math.round(composer.top - 76)}px`,
          });
        }
        desk.append(host);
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
        // Stem as laolao-game-practice.js:294-297 builds it: h3.pkq-stem, a .pkq-blank per gap.
        const q = document.createElement("h3");
        q.className = "pkq-stem";
        ["She ", " to school by bike every day."].forEach((part, index) => {
          if (index) {
            const blank = document.createElement("span");
            blank.className = "pkq-blank";
            q.append(blank);
          }
          q.append(document.createTextNode(part));
        });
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
          mode: document.documentElement.dataset.laolaoMode ?? "",
          desks: document.querySelectorAll("#pinkie-study-desk").length,
          deskTheme: desk.dataset.theme ?? "",
          waves: waves.length,
          bands: host.querySelectorAll(".pkq-band").length,
          options: card.querySelectorAll(".pkq-opt").length,
          bandHeight: box ? Math.round(box.height) : 0,
          bandPosition: band ? getComputedStyle(band).position : "",
        };
      },
      { name: BRIDGE },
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
    assert.equal(report.mode, "learning", JSON.stringify(report));
    assert.equal(
      report.desks,
      1,
      "exactly one #pinkie-study-desk (the live desk, none of our own)",
    );
    assert.equal(report.deskTheme, theme === "dark" ? "night" : "day", JSON.stringify(report));
    // Coordinator 12-08 01:58: the band must be really on screen, not only in the DOM.
    const topmost = () =>
      page.evaluate(() => {
        const band = document.querySelector("[data-k6-shot-host] .pkq-band");
        if (!band || band.getClientRects().length === 0) {
          return false;
        }
        const r = band.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.width > 0 && r.height > 0 && Boolean(hit && band.contains(hit));
      });
    await page.waitForFunction(
      () => {
        const band = document.querySelector("[data-k6-shot-host] .pkq-band");
        return Boolean(band && band.getClientRects().length > 0);
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.locator("[data-k6-shot-host] .pkq-band").scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    assert.equal(await topmost(), true, "stage band must be visible and topmost at its centre");
    assert.equal(
      await page.locator("[data-k6-shot-host] .pkq-card .pkq-opt").first().isVisible(),
      true,
      "answer options must be visible",
    );
  },
});
