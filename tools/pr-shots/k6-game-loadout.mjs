// K6 game-loadout: native window.__pinkieLoadout (ui/src/pages/chat/game-loadout-boot.ts on top of
// lib/study-game-modes/loadout.ts, styles in ui/src/styles/study-game-loadout.css) replacing
// super-pinkie ui/injections/laolao-game-loadout.js + laolao-game-loadout.css.
// Shot: the study desk switched to the 商店 view (gameshop), whose shelf cards draw one loadout
// emblem per item (hit hexagon / particle circle / ult star / result shield / cover) with its
// one-line tag, in Pinkie mode, 1440 / 820, day / night.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-game-loadout.js
//   - laolao-game-loadout.css
// answered with an empty 200 before navigation; pinkie mode asserts both were requested and
// blocked. The shop itself is still the injection on this branch (its native boot is #619), so
// every emblem on the shelf comes from the native loadout bridge.
import { captureShots } from "./lib.mjs";

const LOADOUT_KEY = "__pinkieLoadout";
const DESK_KEY = "__pinkieStudyDesk";
const LEGACY = /\/laolao-game-loadout\.(js|css)(?:\?|$)/;
const SESSION_KEY = "agent:learning:main";
const LEGACY_KEYS = "burst,canDemo,current,demo,emblem,hit,result,styleOf,tables,tagOf,ultOf";
const state = new WeakMap();

// Loadout item ids are "<slot>:<name>" from the loadout style tables.
const sku = (itemId, kind, name, price, extra = {}) => ({
  sku: `sku-${itemId.replace(":", "-")}`,
  kind,
  itemId,
  name,
  price,
  ...extra,
});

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
      items: { equipped: { hit: "hit:star" } },
    },
    "pinkie.learning.game.forms.list": { forms: [] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.game.shop.catalog": {
      refreshAt: "2026-12-09T00:00:00+08:00",
      shelves: {
        daily: [
          sku("hit:ink", "hit", "墨痕命中", { stars: 320 }),
          sku("particles:sakura", "particles", "落樱", { stars: 260 }),
          sku("cover:night", "cover", "夜空书封", { stars: 180 }, { owned: true }),
        ],
        rare: [
          sku("ult:warp", "ult", "跃迁", { seals: 2 }),
          sku("result:ribbon", "result", "缎带结算", { shards: 30 }),
          sku("hit:stamp", "hit", "金印", { seals: 1 }, { discount: 20 }),
        ],
      },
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
  await page.waitForFunction((key) => Object.hasOwn(window, key), LOADOUT_KEY, {
    timeout: 30000,
  });
  if (st?.pinkie) {
    await page.locator("#pinkie-study-desk").waitFor({ timeout: 30000 });
    await page.waitForFunction((key) => typeof window[key]?.go === "function", DESK_KEY, {
      timeout: 30000,
    });
    await page.evaluate((key) => window[key].go("gameshop"), DESK_KEY);
    await page.locator("#pinkie-study-desk .pks-sku .pkl-emblem").first().waitFor({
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
    const legacySheet = (s) => /laolao-game-loadout\.css/.test(s.href || "");
    const emblems = [...document.querySelectorAll("#pinkie-study-desk .pks-sku .pkl-emblem")];
    return {
      // The native bridge is an accessor; the injection assigned a plain data property.
      native: typeof desc?.get === "function" && Object.isFrozen(api),
      keys: api ? Object.keys(api).toSorted().join(",") : "",
      // The stubbed legacy <link> stays in document.styleSheets with an empty body, so only a
      // legacy sheet that actually carries rules counts.
      legacyCss: [...document.styleSheets].some((s) => legacySheet(s) && rules(s).length > 0),
      nativeCss: [...document.styleSheets].some(
        (s) =>
          !legacySheet(s) && rules(s).some((r) => (r.selectorText || "").includes(".pkl-emblem")),
      ),
      emblems: emblems.map((e) => e.dataset.slot).join(","),
      // A styled emblem is a sized grid box; unstyled it collapses to an inline element.
      styled: emblems.length > 0 && emblems.every((e) => getComputedStyle(e).display === "grid"),
    };
  }, LOADOUT_KEY);
  console.log("[game-loadout] legacy injection blocked", st);
  console.log("[game-loadout] boot", report);
  if (!report.native || report.keys !== LEGACY_KEYS || report.legacyCss || !report.nativeCss) {
    throw new Error(`window.__pinkieLoadout is not the native boot: ${JSON.stringify(report)}`);
  }
  for (const ext of ["js", "css"]) {
    const file = `laolao-game-loadout.${ext}`;
    if (st?.pinkie && !st.blocked.some((url) => new URL(url).pathname.endsWith(file))) {
      throw new Error(`pinkie mode: ${file} was never requested, so it was not blocked`);
    }
  }
  if (st?.pinkie && !report.styled) {
    throw new Error(`expected styled loadout emblems on the shelf, got ${JSON.stringify(report)}`);
  }
}

await captureShots({
  name: "k6-game-loadout",
  // lib.mjs only accepts [a-zA-Z0-9/_-] routes; the session comes from scenario.sessionKey.
  route: "chat",
  scenario,
  prepare,
  // learning mode hides #laolao-session-manager; the study desk is the landmark.
  ready: "#pinkie-study-desk",
  setup,
});
