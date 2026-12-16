// K6 game-shop: native window.__pinkieGameShop (ui/src/pages/chat/game-shop-boot.ts on top of
// lib/study-game-modes/shop.ts, styles in ui/src/styles/study-game-shop.css) replacing
// super-pinkie ui/injections/laolao-game-shop.js + laolao-game-shop.css.
// Shot: the study desk switched to the 商店 view (gameshop) — shelves of item cards with prices —
// in Pinkie mode, 1440 / 820, day / night.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-game-shop.js
//   - laolao-game-shop.css
// answered with an empty 200 before navigation; pinkie mode asserts both were requested and
// blocked. The study desk, game HUD, loadout and stage are still injected (N10 #532 not
// merged), so the native views register with the live window.__pinkieStudyDesk.
import { captureShots } from "./lib.mjs";

const SHOP_KEY = "__pinkieGameShop";
const DESK_KEY = "__pinkieStudyDesk";
const LEGACY = /\/laolao-game-shop\.(js|css)(?:\?|$)/;
const SESSION_KEY = "agent:learning:main";
const state = new WeakMap();

const sku = (id, kind, name, price, extra = {}) => ({
  sku: `sku-${id}`,
  kind,
  itemId: id,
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
    },
    "pinkie.learning.game.forms.list": { forms: [] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.game.shop.catalog": {
      refreshAt: "2026-12-09T00:00:00+08:00",
      shelves: {
        daily: [
          sku("cover-dawn", "cover", "晨光书封", { stars: 320 }, { desc: "上岸之书换一张封面" }),
          sku("title-steady", "title", "稳稳过线", { stars: 180 }, { discount: 0.8 }),
          sku("stickers-cat", "stickers", "猫猫贴纸", { stars: 120 }, { owned: true }),
        ],
        rare: [
          sku("hit-ink", "hit", "墨痕命中", { seals: 2 }),
          sku("particles-gold", "particles", "金色浮尘", { shards: 30 }),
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
  await page.waitForFunction((key) => Object.hasOwn(window, key), SHOP_KEY, { timeout: 30000 });
  if (st?.pinkie) {
    await page.locator("#pinkie-study-desk").waitFor({ timeout: 30000 });
    await page.waitForFunction((key) => typeof window[key]?.go === "function", DESK_KEY, {
      timeout: 30000,
    });
    await page.evaluate((key) => window[key].go("gameshop"), DESK_KEY);
    await page.locator("#pinkie-study-desk .pks-sku").first().waitFor({ timeout: 30000 });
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
    const legacySheet = (s) => /laolao-game-shop\.css/.test(s.href || "");
    return {
      // The native bridge is an accessor; the injection assigned a plain data property.
      native: typeof desc?.get === "function" && Object.isFrozen(api),
      keys: api ? Object.keys(api).toSorted() : [],
      // The stubbed legacy <link> stays in document.styleSheets with an empty body, so only a
      // legacy sheet that actually carries rules counts.
      legacyCss: [...document.styleSheets].some((s) => {
        if (!legacySheet(s)) {
          return false;
        }
        try {
          return s.cssRules.length > 0;
        } catch {
          return true;
        }
      }),
      nativeCss: [...document.styleSheets].some(
        (s) => !legacySheet(s) && rules(s).some((r) => (r.selectorText || "").includes(".pks-sku")),
      ),
      cards: document.querySelectorAll("#pinkie-study-desk .pks-sku").length,
    };
  }, SHOP_KEY);
  console.log("[game-shop] legacy injection blocked", st);
  console.log("[game-shop] boot", report);
  if (
    !report.native ||
    report.keys.join(",") !== "RARITY,preview" ||
    report.legacyCss ||
    !report.nativeCss
  ) {
    throw new Error(`window.__pinkieGameShop is not the native boot: ${JSON.stringify(report)}`);
  }
  for (const ext of ["js", "css"]) {
    const file = `laolao-game-shop.${ext}`;
    if (st?.pinkie && !st.blocked.some((url) => new URL(url).pathname.endsWith(file))) {
      throw new Error(`pinkie mode: ${file} was never requested, so it was not blocked`);
    }
  }
  if (st?.pinkie && report.cards < 1) {
    throw new Error(`expected the shop shelves, got ${JSON.stringify(report)}`);
  }
}

await captureShots({
  name: "k6-game-shop",
  // lib.mjs only accepts [a-zA-Z0-9/_-] routes; the session comes from scenario.sessionKey.
  route: "chat",
  scenario,
  prepare,
  // learning mode hides #laolao-session-manager; the study desk is the landmark.
  ready: "#pinkie-study-desk",
  setup,
});
