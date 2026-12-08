// Run with: node --import tsx tools/pr-shots/k6-mode-menu-fx.mjs --out shots
// K6: mode menu portrait effects (ported 1:1 from laolao-mode-menu-fx.css into
// ui/src/styles/mode-menu-fx.css, imported by styles.css). Opens the mode menu
// from the sidebar brand so the portraits, halos and the current-mode check show.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-mode-menu-fx.css
// is answered with an empty 200 so the shot shows only what the native stylesheet
// draws. The legacy laolao-mode-switcher.js still renders the switcher and menu DOM
// (its native boot is cle-core#610). The route goes in `prepare`, which captureShots
// runs before the first navigation, so the legacy sheet is never applied.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-mode-menu-fx\.css(?:\?|$)/;
const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
const now = Date.now();
const sessionKey = "agent:main:main";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "换个模式吧，我想先想清楚再动手。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "点左上角的头像就能挑模式。" }],
      stopReason: "stop",
      timestamp: now - 50_000,
    },
  ],
};

await captureShots({
  name: "k6-mode-menu-fx",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
  },
  async setup({ page }) {
    if (!pinkie) {
      // Without the skin injection nothing renders the switcher yet (native boot: #610).
      return;
    }
    await page
      .getByText("点左上角的头像就能挑模式。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    const trigger = page.locator(".laolao-mode-switcher").first();
    await trigger.waitFor({ state: "attached", timeout: 30_000 });
    await trigger.waitFor({ state: "visible", timeout: 30_000 });
    // kreview3 13:13Z (820 light): at 820 the sidebar is an off-canvas drawer. The
    // switcher still has a size there, so isVisible() is true while it sits outside
    // the viewport and the click times out. Check the viewport instead and open the
    // drawer from the topbar first (same as kx12 #709@940b5eb5).
    const inView = () =>
      trigger.evaluate((node) => {
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth;
      });
    if (!(await inView())) {
      await page.locator(".topbar-nav-toggle").first().click();
      await page.waitForFunction(
        () => {
          const r = document.querySelector(".laolao-mode-switcher")?.getBoundingClientRect();
          return Boolean(r && r.width > 0 && r.left >= 0 && r.right <= innerWidth);
        },
        null,
        { timeout: 10_000 },
      );
    }
    await trigger.click();
    const portrait = page
      .locator(".laolao-mode-menu--fx .laolao-mode-menu__option .laolao-mode-button__portrait")
      .first();
    await portrait.waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator(".laolao-mode-menu--fx:not(.laolao-mode-menu--fx-opening)")
      .waitFor({ state: "attached", timeout: 30_000 });
    // The portrait wrapper's isolation comes only from mode-menu-fx.css; with the
    // legacy sheet blocked this proves the native stylesheet is the one painting.
    const isolation = await portrait.evaluate((node) => getComputedStyle(node).isolation);
    if (isolation !== "isolate") {
      throw new Error(`mode-menu-fx.css not applied: portrait isolation=${isolation}`);
    }
    // No settle wait: captureShots runs with reducedMotion "reduce", so the entry motion never plays.
  },
});
