// K6-20 startup-home: native window.__laolaoStartupHome (ui/src/lib/companion/startup-home-boot.ts
// + ui/src/styles/startup-home.css) replacing super-pinkie ui/injections/laolao-startup-home.js
// + laolao-startup-home.css. One capture: the greeting home on a cold /chat launch.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-startup-home.js
//   - laolao-startup-home.css
// answered with an empty 200 before navigation, so the home on the page comes
// from the native boot.
//
// The harness marks the home as already seen in pinkie mode
// (sessionStorage["laolao:startup-home-seen"] = "1"), which skips it. This page
// registers an init script before the harness's that ignores writes of that one
// key, so the launch is a real first visit; nothing else in storage changes.
import { captureShots } from "./lib.mjs";

const HOME_KEY = "__laolaoStartupHome";
const SEEN_KEY = "laolao:startup-home-seen";
const LEGACY_HOME = /\/laolao-startup-home\.(js|css)(?:\?|$)/;
const state = new WeakMap();

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.addInitScript((seenKey) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === window.sessionStorage && key === seenKey) {
        return;
      }
      return setItem.call(this, key, value);
    };
  }, SEEN_KEY);
  await page.route(LEGACY_HOME, (route) => {
    const url = route.request().url();
    blocked.push(url);
    return route.fulfill({
      status: 200,
      contentType: url.includes(".css") ? "text/css" : "application/javascript",
      body: "",
    });
  });
}

const now = Date.now();
const scenario = {
  sessionKey: "agent:main:main",
  // Recent rows (the home lists them via __laolaoSidebar.gwRequest in pinkie mode). The legacy
  // sidebar only lists rows with a lastMessagePreview, so each row carries one and the sidebar
  // 最近 shows the same three sessions as the home.
  methodResponses: {
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: "agent:main:main",
          derivedTitle: "今天的安排",
          updatedAt: now - 60_000,
          lastMessagePreview: "下午三点和小林对一下排期",
        },
        {
          key: "agent:main:work-1",
          derivedTitle: "重构首页",
          updatedAt: now - 3_600_000,
          lastMessagePreview: "先把最近列表挪到输入框下面",
        },
        {
          key: "agent:main:trip",
          derivedTitle: "周末去哪儿",
          updatedAt: now - 86_400_000,
          lastMessagePreview: "西湖边走走，再找家面馆",
        },
      ],
    },
  },
  historyMessages: [],
};

await captureShots({
  name: "k6-20-startup-home",
  route: "chat",
  scenario,
  prepare,
  async setup({ page }) {
    const st = state.get(page);
    await page.waitForFunction((key) => Object.hasOwn(window, key), HOME_KEY, { timeout: 30000 });
    await page.locator(".chat-main .laolao-startup-home h2").waitFor({ timeout: 30000 });
    const report = await page.evaluate((key) => {
      const api = window[key];
      return {
        native: Boolean(api) && Object.isFrozen(api) && typeof api.status === "function",
        status: api?.status?.(),
        homes: document.querySelectorAll(".laolao-startup-home").length,
        greeting: document.querySelector(".laolao-startup-home h2")?.textContent ?? "",
        // The stubbed legacy <link> stays in document.styleSheets with an empty
        // body, so only a legacy sheet that actually carries rules counts.
        legacyCss: [...document.styleSheets].some((s) => {
          if (!/laolao-startup-home\.css/.test(s.href || "")) {
            return false;
          }
          try {
            return s.cssRules.length > 0;
          } catch {
            return true;
          }
        }),
      };
    }, HOME_KEY);
    console.log("[startup-home] legacy injection blocked", st);
    console.log("[startup-home] boot", report);
    const stubbed = (ext) => st.blocked.some((u) => new URL(u).pathname.endsWith(`.${ext}`));
    if (st.pinkie && !(stubbed("js") && stubbed("css"))) {
      throw new Error(
        `expected both legacy startup-home files stubbed, got ${JSON.stringify(st.blocked)}`,
      );
    }
    if (!report.native || !report.status?.active || report.homes !== 1 || report.legacyCss) {
      throw new Error(`expected one native startup home, got ${JSON.stringify(report)}`);
    }
  },
});
