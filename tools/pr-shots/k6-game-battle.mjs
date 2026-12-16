// K6 game-battle: native window.__pinkieGameBattle (ui/src/pages/chat/game-battle-boot.ts on top of
// lib/study-game-modes/battle.ts, styles in ui/src/styles/study-game-battle.css) replacing
// super-pinkie ui/injections/laolao-game-battle.js + laolao-game-battle.css.
// Shot: the study desk switched to the 讨伐 view (gamehunt, registered by the native boot) — the
// 到期 / 潜伏中 / 已收服 tabs and a grid of wrong-answer monsters — in Pinkie mode, 1440 / 820,
// day / night.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-game-battle.js
//   - laolao-game-battle.css
// answered with an empty 200 before navigation; pinkie mode asserts both were requested and
// blocked. The study desk and game HUD are still injected (N10 #532 not merged), so the native
// views register with the live window.__pinkieStudyDesk.
import { captureShots } from "./lib.mjs";

const BATTLE_KEY = "__pinkieGameBattle";
const DESK_KEY = "__pinkieStudyDesk";
const LEGACY = /\/laolao-game-battle\.(js|css)(?:\?|$)/;
const SESSION_KEY = "agent:learning:main";
const LEGACY_KEYS = "arena,attach,monsterEnemy,ultThreshold";
const DAY = 86_400_000;
const state = new WeakMap();

const now = Date.now();
const monster = (id, species, name, extra = {}) => ({ id, species, name, state: "due", ...extra });

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  historyMessages: [],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.learning.game.state": {
      boss: { exam: "pretco-b" },
      forms: [],
      wallet: { stars: 1280, seals: 6, shards: 42 },
    },
    "pinkie.learning.game.forms.list": { forms: [] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.game.monsters.list": {
      monsters: [
        monster("m1", "slime", "时态糊糊", {
          level: 3,
          region: "grammar",
          blurb: "过去完成时又写成了一般过去时",
        }),
        monster("m2", "bat", "介词蝙蝠", { level: 2, wins: 1, blurb: "in / on / at 分不清" }),
        monster("m3", "ghost", "拼写幽灵", { level: 5, evolved: true, dueAt: now + DAY }),
      ],
    },
  },
};

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.route(LEGACY, (route) => {
    const url = route.request().url();
    blocked.push(url);
    return route.fulfill({
      status: 200,
      contentType: url.includes(".css") ? "text/css" : "text/javascript",
      body: "",
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function setup({ page }) {
  const st = state.get(page);
  await page.waitForFunction((key) => Object.hasOwn(window, key), BATTLE_KEY, { timeout: 30000 });
  if (st?.pinkie) {
    await page.locator("#pinkie-study-desk").waitFor({ timeout: 30000 });
    await page.waitForFunction((key) => typeof window[key]?.go === "function", DESK_KEY, {
      timeout: 30000,
    });
    await page.evaluate((key) => window[key].go("gamehunt"), DESK_KEY);
    await page.locator("#pinkie-study-desk .pkb-hunt .pkb-mon").first().waitFor({
      timeout: 30000,
    });
  }
  const report = await page.evaluate((key) => {
    const desc = Object.getOwnPropertyDescriptor(window, key);
    const api = window[key];
    const rules = (sheet) => {
      try {
        return [...sheet.cssRules];
      } catch {
        return [];
      }
    };
    const legacySheet = (s) => /laolao-game-battle\.css/.test(s.href || "");
    const grid = document.querySelector("#pinkie-study-desk .pkb-hunt__grid");
    return {
      // The native bridge is an accessor; the injection assigned a plain data property.
      native: typeof desc?.get === "function" && Object.isFrozen(api),
      keys: api ? Object.keys(api).toSorted().join(",") : "",
      // The stubbed legacy <link> stays in document.styleSheets with an empty body, so only a
      // legacy sheet that actually carries rules counts.
      legacyCss: [...document.styleSheets].some((s) => legacySheet(s) && rules(s).length > 0),
      nativeCss: [...document.styleSheets].some(
        (s) =>
          !legacySheet(s) && rules(s).some((r) => (r.selectorText || "").includes(".pkb-hunt")),
      ),
      monsters: document.querySelectorAll("#pinkie-study-desk .pkb-hunt .pkb-mon").length,
      // Styled, the hunt grid is a CSS grid; unstyled it is a plain block.
      styled: grid ? getComputedStyle(grid).display === "grid" : false,
    };
  }, BATTLE_KEY);
  console.log("[game-battle] legacy injection blocked", st);
  console.log("[game-battle] boot", report);
  if (!report.native || report.keys !== LEGACY_KEYS || report.legacyCss || !report.nativeCss) {
    throw new Error(`window.__pinkieGameBattle is not the native boot: ${JSON.stringify(report)}`);
  }
  for (const ext of ["js", "css"]) {
    const file = `laolao-game-battle.${ext}`;
    if (st?.pinkie && !st.blocked.some((url) => new URL(url).pathname.endsWith(file))) {
      throw new Error(`pinkie mode: ${file} was never requested, so it was not blocked`);
    }
  }
  if (st?.pinkie && (report.monsters < 1 || !report.styled)) {
    throw new Error(`expected the styled hunt grid, got ${JSON.stringify(report)}`);
  }
}

await captureShots({
  name: "k6-game-battle",
  // lib.mjs only accepts [a-zA-Z0-9/_-] routes; the session comes from scenario.sessionKey.
  route: "chat",
  scenario,
  prepare,
  // learning mode hides #laolao-session-manager; the study desk is the landmark.
  ready: "#pinkie-study-desk",
  setup,
});
