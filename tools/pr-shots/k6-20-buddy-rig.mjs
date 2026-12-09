// K6-20 buddy-rig: native window.__pinkieBuddyRig (ui/src/lib/companion/buddy-rig-boot.ts)
// replacing super-pinkie ui/injections/laolao-buddy-rig.js. The composer buddy
// is still mounted by the legacy laolao-companion.js, which now attaches the
// native WebGL rig; the capture shows the buddy drawn by that rig.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-buddy-rig.js
// answered with an empty 200 before navigation, so the only rig on the page is
// the native one. The harness forces reduced motion (where attach() returns
// null, like the injection), so this page turns it back off.
import { captureShots } from "./lib.mjs";

const RIG_KEY = "__pinkieBuddyRig";
const LEGACY_RIG = /\/laolao-buddy-rig\.js(?:\?|$)/;
const state = new WeakMap();

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route(LEGACY_RIG, (route) => {
    blocked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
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

await captureShots({
  name: "k6-20-buddy-rig",
  route: "chat",
  scenario,
  prepare,
  async setup({ page }) {
    const st = state.get(page);
    await page.waitForFunction((key) => Object.hasOwn(window, key), RIG_KEY, {
      timeout: 30000,
    });
    if (st?.pinkie) {
      // laolao-companion attaches once the page settles (>1.5 s, splash gone);
      // is-rig is set by the rig's first drawn frame (onReady).
      await page.locator(".pinkie-buddy.is-rig canvas.pinkie-buddy__rig").waitFor({
        timeout: 30000,
      });
    }
    const report = await page.evaluate((key) => {
      const api = window[key];
      return {
        native: Boolean(api) && Object.isFrozen(api),
        keys: api ? Object.keys(api).toSorted() : [],
        buddies: document.querySelectorAll(".pinkie-buddy").length,
        rigCanvases: document.querySelectorAll("canvas.pinkie-buddy__rig").length,
        isRig: document.querySelectorAll(".pinkie-buddy.is-rig").length,
      };
    }, RIG_KEY);
    console.log("[buddy-rig] legacy injection blocked", st);
    console.log("[buddy-rig] boot", report);
    if (!report.native) {
      throw new Error(`window.__pinkieBuddyRig is not the native boot: ${JSON.stringify(report)}`);
    }
    if (st?.pinkie && (report.rigCanvases !== 1 || report.isRig !== 1)) {
      throw new Error(
        `expected one native rig on the composer buddy, got ${JSON.stringify(report)}`,
      );
    }
  },
});
