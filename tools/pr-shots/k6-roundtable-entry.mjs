// Run with: node --import tsx tools/pr-shots/k6-roundtable-entry.mjs --out shots
// K6: laolao-roundtable-entry.js wired into cle-core — the 灵感圆桌 launcher
// (lib/entry-routes, #150) is mounted as the last child of the collapsed
// workspace rail by pages/chat/workspace-rail-entries.ts.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-roundtable-entry.js
// is answered with an empty 200 (it has no .css; its style lived in the JS) so
// the shot shows only what the native code draws. The route is installed in
// `prepare`, before the first navigation.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-roundtable-entry\.js(?:\?|$)/;
const blocked = new Set();

await captureShots({
  name: "k6-roundtable-entry",
  route: "chat",
  widths: [1440, 820],
  scenario: { assistantName: "Pinkie", sessionKey: "agent:main:main" },
  async prepare({ page }) {
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
  },
  async setup({ page, width, theme }) {
    const link = page.locator(".chat-workspace-rail--collapsed > #pinkie-roundtable-entry");
    await link.waitFor({ state: "attached", timeout: 30_000 });
    // At narrow widths the whole workspace rail is hidden by the chat layout;
    // the link goes with it. Only demand a visible link when the rail shows.
    const railVisible = await page.locator(".chat-workspace-rail--collapsed").first().isVisible();
    if (railVisible) {
      await link.waitFor({ state: "visible", timeout: 30_000 });
    } else {
      console.log(
        `k6-roundtable-entry ${width}-${theme}: rail hidden at this width, link attached`,
      );
    }
    await page
      .waitForFunction(
        () => {
          const img = document.querySelector("#pinkie-roundtable-entry img");
          return img instanceof HTMLImageElement && img.complete;
        },
        null,
        { timeout: 10_000 },
      )
      .catch(() => {});
    const report = await page.evaluate(() => {
      const entries = document.querySelectorAll("#pinkie-roundtable-entry");
      const node = entries[0];
      const img = node?.querySelector("img");
      return {
        count: entries.length,
        inRail: Boolean(node?.parentElement?.matches(".chat-workspace-rail")),
        // Pinkie mode still loads the other rail injections (party entry,
        // laser launcher, ...); they append after this link, as they did
        // after the legacy one, so what follows is logged, not asserted.
        after: (() => {
          const rest = [];
          for (let next = node?.nextElementSibling; next; next = next.nextElementSibling) {
            rest.push(next.id ? `#${next.id}` : `${next.localName}.${next.classList[0] ?? ""}`);
          }
          return rest;
        })(),
        href: node?.getAttribute("href") ?? null,
        label: node?.querySelector("span")?.textContent ?? null,
        aria: node?.getAttribute("aria-label") ?? null,
        img: img?.getAttribute("src") ?? null,
        imgLoaded: Boolean(img && img.naturalWidth > 0),
        nativeStyle: Boolean(document.getElementById("pinkie-roundtable-entry-style")),
      };
    });
    console.log(`k6-roundtable-entry ${width}-${theme}: ${JSON.stringify(report)}`);
    if (report.count !== 1) {
      throw new Error(`expected one roundtable entry, found ${report.count}`);
    }
    // The legacy mount only kept the link a direct child of the rail
    // (`if (link?.parentElement === rail) return;`); it never stayed last once
    // later injections appended. CI run 47977307297 (Pinkie mode) failed the
    // old "last child" check for that reason.
    if (!report.inRail) {
      throw new Error("roundtable entry is not a direct child of the rail");
    }
    if (report.label !== "灵感圆桌" || report.aria !== "进入灵感圆桌") {
      throw new Error(`unexpected entry text ${report.label} / ${report.aria}`);
    }
    if (report.href !== "http://127.0.0.1:18891/") {
      throw new Error(`href is ${report.href}`);
    }
    if (!report.nativeStyle) {
      throw new Error("native roundtable entry style was not injected");
    }
    if (!report.imgLoaded) {
      console.warn(`k6-roundtable-entry: ${report.img} did not load`);
    }

    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("k6-roundtable-entry: laolao-roundtable-entry.js was never requested");
    } else {
      console.log(`k6-roundtable-entry: blocked ${[...blocked].join(", ")}`);
    }
  },
});
