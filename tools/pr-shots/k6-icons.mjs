// K6: laolao-icons.css migrated into cle-core (ui/src/styles/boot/824-pinkie-icons.css). The icon registry
// itself (ui/src/lib/pinkie-icons.ts, window.PinkieIcons) was already installed through the boot registry by
// K6-17 (#90); this PR adds the stylesheet those icons need.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-icons.js   -> 200, empty body
//   laolao-icons.css  -> 200, empty body
// so every .pinkie-ic on the page is drawn from the native registry and styled only by the new
// stylesheet. Without it the icons would render as filled blobs; the script asserts the thin
// currentColor line style.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-icons\.(?:js|css)(?:[?#]|$)/;

const blockedByPage = new WeakMap();

await captureShots({
  name: "k6-icons",
  route: "chat",
  widths: [1440, 820],
  async prepare({ page }) {
    const blocked = new Set();
    blockedByPage.set(page, blocked);
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page }) {
    const blocked = blockedByPage.get(page);
    await page.waitForFunction((key) => typeof window[key]?.markup === "function", "PinkieIcons", {
      timeout: 30_000,
    });
    const liveIcons = page.locator("svg.pinkie-ic:visible");
    await liveIcons.first().waitFor({ state: "visible", timeout: 30_000 });
    const count = await liveIcons.count();
    if (!count) {
      throw new Error("No native icon was visible on the unmodified chat page");
    }
    const report = await liveIcons.first().evaluate((icon) => {
      const style = getComputedStyle(icon);
      return { name: icon.dataset.pinkieIc, fill: style.fill, strokeWidth: style.strokeWidth };
    });
    console.log(`k6-icons: native-drawn=${count} ${JSON.stringify(report)}`);
    if (report.fill !== "none" || report.strokeWidth !== "1.6px") {
      throw new Error(`pinkie-icons.css not applied (${report.fill}, ${report.strokeWidth})`);
    }
    if (!blocked?.size) {
      throw new Error("k6-icons: no legacy icon asset was intercepted before navigation");
    }
    console.log(`k6-icons: blocked ${[...blocked].join(", ")}`);
    await page.waitForTimeout(300);
  },
});
