// K6: laolao-icons.css migrated into cle-core (ui/src/styles/pinkie-icons.css). The icon registry
// itself (ui/src/lib/pinkie-icons.ts, window.PinkieIcons) was already installed from main.ts by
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

await captureShots({
  name: "k6-icons",
  route: "chat",
  widths: [1440, 820],
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    await page.reload();
    await page.waitForFunction((key) => typeof window[key]?.markup === "function", "PinkieIcons", {
      timeout: 30_000,
    });
    let count = 0;
    try {
      await page.locator("svg.pinkie-ic").first().waitFor({ state: "attached", timeout: 15_000 });
      count = await page.locator("svg.pinkie-ic").count();
    } catch {
      // No surface on this route drew an icon: show the native set in a plain button row instead.
      await page.evaluate((key) => {
        const row = document.createElement("div");
        row.style.cssText =
          "position:fixed;right:16px;bottom:16px;z-index:9999;display:flex;gap:6px;" +
          "padding:8px;border-radius:10px;background:var(--card);color:var(--text)";
        for (const name of window[key].names) {
          const button = document.createElement("button");
          button.type = "button";
          button.style.cssText = "all:unset;display:inline-flex;width:22px;height:22px";
          button.append(window[key].node(name));
          row.append(button);
        }
        document.body.append(row);
      }, "PinkieIcons");
    }
    const report = await page.evaluate(() => {
      const icons = [...document.querySelectorAll("svg.pinkie-ic")];
      const style = icons[0] ? getComputedStyle(icons[0]) : null;
      const mark = document.querySelector("svg.pinkie-ic .pk-f");
      return {
        icons: icons.length,
        names: [...new Set(icons.map((el) => el.dataset.pinkieIc || "?"))],
        fill: style?.fill ?? null,
        strokeWidth: style?.strokeWidth ?? null,
        markFill: mark ? getComputedStyle(mark).fill : null,
      };
    });
    console.log(`k6-icons: native-drawn=${count} ${JSON.stringify(report)}`);
    if (report.fill !== "none" || report.strokeWidth !== "1.6px") {
      throw new Error(`pinkie-icons.css not applied (${report.fill}, ${report.strokeWidth})`);
    }
    if (blocked.size === 0) {
      console.warn("k6-icons: laolao-icons.js/.css were never requested");
    } else {
      console.log(`k6-icons: blocked ${[...blocked].join(", ")}`);
    }
    await page.waitForTimeout(300);
  },
});
