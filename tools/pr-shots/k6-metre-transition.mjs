// Run with: node --import tsx tools/pr-shots/k6-metre-transition.mjs --out shots
// K6: Metre's enter/leave cover migrated from laolao-metre-transition.js into
// cle-core (ui/src/lib/metre-transition/metre-transition-boot.ts, wired in
// ui/src/main.ts). The installed Pinkie bundle still ships the legacy
// injection, so before navigation this file is answered with 200 and an empty
// body (see stubLegacyInjection):
//   - laolao-metre-transition.js   (the injection has no stylesheet)
// No other injection is blocked; laolao-mode-switcher.js keeps calling
// window.PinkieMetreTransition, which is now the native bridge.
//
// lib.mjs opens every context with reducedMotion "reduce". Each shot first
// asserts the cover declines there (play() === null, so the switcher swaps in
// place), then turns reduced motion off for this page only and freezes the
// cover at the end of the count-in (all four beats landed, before the page
// opens: play() holds until finish() is called).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-transition.mjs needs SHOTS_MODE=pinkie");
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-metre-transition.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-metre-transition-countin",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const bridge = await page.evaluate(() => {
      const slot = Object.getOwnPropertyDescriptor(window, "PinkieMetreTransition");
      return {
        native: slot?.writable === false && Object.isFrozen(slot.value),
        keys: Object.keys(slot?.value ?? {}).toSorted(),
      };
    });
    assert.ok(bridge.native, "native bridge should own window.PinkieMetreTransition");
    assert.deepEqual(bridge.keys, ["leave", "play"]);

    // Don't rely on the context default alone: CI pages have reported
    // prefers-reduced-motion as unset here. Turn on both signals the module
    // reads (the media query and Pinkie's own switch) before asserting.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const declined = await page.evaluate(() => {
      document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
      return window.PinkieMetreTransition.play() === null;
    });
    assert.ok(declined, "under reduced motion the cover should decline");
    assert.equal(await page.locator(".pk-metre-transition").count(), 0);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(async () => {
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
      const run = window.PinkieMetreTransition.play();
      if (!run) {
        throw new Error("play() declined with reduced motion off");
      }
      await run.covered;
      // Past the last beat (1200ms) and HOLD (1250ms): the full count-in is on screen.
      await new Promise((resolve) => {
        setTimeout(resolve, 1100);
      });
    });
    const overlay = page.locator("section.pk-metre-transition");
    assert.equal(await overlay.count(), 1);
    assert.equal(await overlay.getAttribute("aria-label"), "正在切换到 Metre");
  },
});
