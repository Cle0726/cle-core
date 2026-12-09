// K6-20 companion: native window.__pinkieBuddy (ui/src/lib/companion/companion-boot.ts +
// ui/src/styles/companion.css) replacing super-pinkie ui/injections/laolao-companion.js
// + laolao-companion.css. Two captures: the 小碧琪 buddy on the composer, and its
// menu opened by clicking her.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-companion.js
//   - laolao-companion.css
// answered with an empty 200 before navigation, so the buddy, its menu and its
// styles on the page all come from the native boot. laolao-buddy-rig.js stays
// (it still supplies window.__pinkieBuddyRig until cle-core#581 lands); under the
// harness's reduced motion the rig declines and the buddy shows its static art.
import { captureShots } from "./lib.mjs";

const BUDDY_KEY = "__pinkieBuddy";
const LEGACY_COMPANION = /\/laolao-companion\.(js|css)(?:\?|$)/;
const state = new WeakMap();

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.route(LEGACY_COMPANION, (route) => {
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
  historyMessages: [
    {
      role: "user",
      content: "今天要做什么？",
      timestamp: now - 4000,
      __openclaw: { id: "user-1" },
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "先把昨天没写完的那一节收个尾吧。" }],
      stopReason: "stop",
      timestamp: now - 2000,
      __openclaw: { id: "assistant-1" },
    },
  ],
};

async function checkNative(page) {
  const st = state.get(page);
  await page.waitForFunction((key) => Object.hasOwn(window, key), BUDDY_KEY, { timeout: 30000 });
  await page.locator(".agent-chat__composer-shell .pinkie-buddy").waitFor({ timeout: 30000 });
  const report = await page.evaluate((key) => {
    const api = window[key];
    return {
      native: Boolean(api) && Object.isFrozen(api) && typeof api.prefs === "object",
      buddies: document.querySelectorAll(".pinkie-buddy").length,
      legacyCss: [...document.styleSheets].some((s) => /laolao-companion\.css/.test(s.href || "")),
      buddyPositioned:
        getComputedStyle(document.querySelector(".pinkie-buddy")).position === "absolute",
    };
  }, BUDDY_KEY);
  console.log("[companion] legacy injection blocked", st);
  console.log("[companion] boot", report);
  if (!report.native || report.buddies !== 1 || !report.buddyPositioned) {
    throw new Error(
      `expected one native buddy styled by companion.css, got ${JSON.stringify(report)}`,
    );
  }
}

// 1. Buddy resting on the composer.
await captureShots({
  name: "k6-20-companion",
  route: "chat",
  scenario,
  prepare,
  async setup({ page }) {
    await checkNative(page);
  },
});

// 2. Menu opened by clicking the buddy.
await captureShots({
  name: "k6-20-companion-menu",
  route: "chat",
  scenario,
  prepare,
  async setup({ page }) {
    await checkNative(page);
    await page.locator(".pinkie-buddy__figure").click();
    await page.locator(".pinkie-buddy__menu.is-shown .pinkie-buddy__item").first().waitFor({
      timeout: 10000,
    });
    const items = await page
      .locator(".pinkie-buddy__menu .pinkie-buddy__item")
      .evaluateAll((els) => els.map((el) => el.textContent?.trim()));
    console.log("[companion] menu", items);
  },
});
