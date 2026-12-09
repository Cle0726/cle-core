// K6: native update card (ported from laolao-update-dialog.js + .css, now installed from
// main.ts via ui/src/pages/config/update-dialog-boot.ts).
//
// Per the 12-07 17:32 rule, Pinkie mode blocks the legacy injection this PR replaces, so the
// card in the shot can only come from the new code:
//   - laolao-update-dialog.js  -> 200, empty body
//   - laolao-update-dialog.css -> 200, empty body
// The desktop shell normally supplies window.pywebview.api; a mock updater stands in for it and
// the card is opened in the "available" stage with release notes, like the shell does.
import { captureShots } from "./lib.mjs";

const BLOCKED_INJECTION = /\/laolao-update-dialog\.(?:js|css)(?:[?#]|$)/;
// Native host contract name (the desktop shells call it); passed into the page as an argument.
const DIALOG_KEY = "__pinkieUpdateDialog";

await captureShots({
  name: "k6-update-dialog",
  route: "chat",
  async setup({ page }) {
    await page.route(BLOCKED_INJECTION, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    await page.addInitScript(() => {
      localStorage.setItem("pinkie-update-route", "official");
      const pending = () => new Promise(() => {});
      window.pywebview = {
        api: { check_for_updates: pending, prepare_update: pending, apply_update: pending },
      };
    });
    await page.reload();
    await page.locator("html[data-laolao-mode]").waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction((key) => typeof window[key]?.open === "function", DIALOG_KEY, {
      timeout: 30_000,
    });
    const opened = await page.evaluate(
      (key) =>
        window[key].open({
          available: true,
          version: "3.0.0",
          summary: "碧琪这次把更新窗口搬进了自己家里。",
          details: ["夜间配色跟着应用主题走", "下载线路会记住你上次的选择"],
        }),
      DIALOG_KEY,
    );
    if (opened !== true) {
      throw new Error(`update dialog did not open (${opened})`);
    }
    // The legacy stylesheet is blocked, so a styled card proves update-dialog.css is in the bundle.
    const position = await page
      .locator("#pinkie-update-v2")
      .evaluate((el) => getComputedStyle(el).position);
    if (position !== "fixed") {
      throw new Error(`update-dialog.css not applied (position=${position})`);
    }
    const title = await page.locator("#pinkie-upd-title").textContent();
    if (title !== "有新版本啦") {
      throw new Error(`Unexpected title: ${JSON.stringify(title)}`);
    }
    await page.waitForTimeout(300);
  },
});
