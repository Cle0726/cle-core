// K6 metre-skin (JS half of laolao-metre-skin.js): the Metre chat page with the
// skin controller now started by the native
// ui/src/lib/metre-skin/metre-skin-boot.ts from main.ts. Day / night, 1440 / 820.
//
// The Metre cat on the composer strolls at random when motion is on, which made
// day and night disagree (one shot caught it mid-walk 107px from home). Pinkie's
// motion setting is `pinkie.motion.reduce.v1` and laolao-motion-preference.js
// rewrites the reduced-motion media queries to follow it, so the context's
// reducedMotion alone does not hold; the key is set to "1" before load and the
// cat is asserted to sit at its home spot in every shot.
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-skin.mjs --out shots
//
// Blocked in Pinkie mode: laolao-metre-skin.js only (answered with an empty
// 200). laolao-metre-skin.css has no native counterpart yet and is NOT blocked.
// Every shot asserts:
//  - window.__pinkieMetreShowsText is the native accessor (the injection
//    assigns a plain function), __pinkieMetreSkin is a native accessor too
//    (held so a late legacy injection stays inert) and __pinkieMetreWords is
//    absent;
//  - every decorative Pinkie stylesheet in <head> is link.disabled in Metre,
//    which is the controller's own work.
//
// In e2e mode (no Pinkie bundle, so no injections) the page is switched to
// Metre by hand and a decorative stylesheet appended, which checks the
// main.ts wiring end to end.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-skin\.js(?:\?|$)/;
const DECOR_SOURCE =
  "\\/laolao-(?:redesign|divider|night|companion|splash|mode-transition-fx|mode-menu-fx|learning-[a-z-]+|study-desk[a-z-]*|desk-[a-z-]+|game-[a-z-]+)\\.css(?:\\?|$)";
const now = Date.now();
const sessionKey = "agent:metre:shot";

const scenario = {
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把这段节拍整理一下。" }],
      timestamp: now - 6000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "好的，已经按小节排好了。" }],
      timestamp: now - 3000,
    },
  ],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "整理节拍",
          displayName: "整理节拍",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "把这段节拍整理一下。",
          updatedAt: now,
        },
      ],
    },
  },
};

async function assertNativeSkin(page) {
  const state = await page.evaluate((source) => {
    const decor = new RegExp(source);
    const slot = Object.getOwnPropertyDescriptor(window, "__pinkieMetreShowsText");
    const links = [...document.querySelectorAll('link[rel~="stylesheet"]')].filter((link) =>
      decor.test(link.getAttribute("href") || ""),
    );
    return {
      bridge: slot ? (typeof slot.get === "function" ? "native" : "legacy") : "missing",
      skin: (() => {
        const d = Object.getOwnPropertyDescriptor(window, "__pinkieMetreSkin");
        return d ? (typeof d.get === "function" ? "native" : "legacy") : "missing";
      })(),
      words: Object.hasOwn(window, "__pinkieMetreWords"),
      mode: document.documentElement.getAttribute("data-laolao-mode"),
      decor: links.length,
      off: links.filter((link) => link.disabled).length,
    };
  }, DECOR_SOURCE);
  assert.equal(state.bridge, "native", "__pinkieMetreShowsText must be the native accessor");
  assert.equal(state.skin, "native", "__pinkieMetreSkin must be the native accessor");
  assert.equal(state.words, false, "__pinkieMetreWords must not be republished");
  assert.equal(state.mode, "metre");
  assert.ok(state.decor > 0, "expected at least one decorative stylesheet");
  assert.equal(state.off, state.decor, "every decorative stylesheet is disabled in Metre");
}

async function openMetre(page) {
  // Registered in setup, i.e. after lib.mjs' own init script, so Metre wins over "project".
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
  });
  await page.goto(
    page.url().replace(/\/chat.*$/, `/chat?session=${encodeURIComponent(sessionKey)}`),
  );
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.waitForFunction(
    () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
    null,
    { timeout: 30_000 },
  );
}

// Pinkie mode: motion is reduced and the composer cat sits at home (no stroll
// offset), so day and night show it in the same place over its blue shadow.
async function assertCatHome(page) {
  await page.locator(".agent-chat__composer-combobox > .pk-metre-perch").waitFor({
    state: "attached",
    timeout: 15_000,
  });
  const cat = await page.evaluate(() => ({
    reduce: document.documentElement.hasAttribute("data-pinkie-reduce-motion"),
    transform: document.querySelector(".pk-metre-perch")?.style.transform ?? null,
  }));
  assert.equal(cat.reduce, true, "Pinkie motion setting must be reduce");
  assert.ok(
    ["", "translateX(0)", "translateX(0px)"].includes(cat.transform),
    `cat must sit at home, got transform ${JSON.stringify(cat.transform)}`,
  );
}

// e2e fallback: no Pinkie bundle, so switch to Metre and add a decorative sheet by hand.
async function fakeMetre(page) {
  await page
    .locator(".agent-chat__composer-shell, .chat-main")
    .first()
    .waitFor({ timeout: 30_000 });
  await page.evaluate(() => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/laolao-redesign.css?v=shot";
    document.head.append(link);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });
  await page.waitForFunction(
    () => document.querySelector('link[href^="/laolao-redesign.css"]')?.disabled === true,
    null,
    { timeout: 10_000 },
  );
}

await captureShots({
  name: "k6-metre-skin",
  route: "chat",
  scenario,
  async prepare({ page, pinkie }) {
    if (pinkie) {
      await page.route(BLOCKED, (route) =>
        route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
      );
      await page.addInitScript(() => localStorage.setItem("pinkie.motion.reduce.v1", "1"));
    }
  },
  async setup({ page }) {
    const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
    if (pinkie) {
      await openMetre(page);
      await assertCatHome(page);
    } else {
      await fakeMetre(page);
    }
    await assertNativeSkin(page);
  },
});
