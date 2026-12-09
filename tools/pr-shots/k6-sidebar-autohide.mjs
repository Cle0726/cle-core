// Run with: node --import tsx tools/pr-shots/k6-sidebar-autohide.mjs --out shots
// K6: sidebar auto-hide (ported from laolao-sidebar-autohide.js, now started from
// main.ts via sidebar-autohide-boot.ts). Collapsing the sidebar hides it fully and
// leaves a thin handle on the left edge; clicking the handle brings the sidebar
// back as a floating card. Auto-hide only runs above 1100px, so 1440 only.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-sidebar-autohide.js   (and .css, should one ever ship)
// is answered with an empty 200 so the shot shows only what the native code
// draws; with the legacy script present the native boot stands down. captureShots
// runs `setup` after the first navigation, so the route is installed there and
// the page reloaded.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-sidebar-autohide\.(?:js|css)(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:main:main";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把侧栏收起来，我想看宽一点。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "收起了，鼠标靠到左边就能叫出来。" }],
      stopReason: "stop",
      timestamp: now - 50_000,
    },
  ],
};

await captureShots({
  name: "k6-sidebar-autohide",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    await page.reload();
    await page
      .getByText("收起了，鼠标靠到左边就能叫出来。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    // Pin → auto-hide: the native collapse button (the controller marks it).
    const toggle = page.locator(".shell--chat .sidebar [data-pinkie-sidebar-toggle]").first();
    await toggle.waitFor({ timeout: 30_000 });
    await toggle.click();
    await page.locator('html[data-pinkie-sidebar-auto="1"]').waitFor({ state: "attached" });
    // Bring it back as the floating card from the left-edge handle.
    // Until super-pinkie#892 lands, the Pinkie index.html loads the entry as
    // `index-*.js?v=…` while lazy chunks import it without the query, so main.ts
    // runs twice and two handles appear. That is fixed in super-pinkie, not here
    // (kx2 review 12-08); flag the run as pending #892 instead of failing it.
    const edge = page.locator(".pinkie-sidebar-edge");
    await edge.first().waitFor({ timeout: 30_000 });
    const handles = await edge.count();
    if (handles > 1) {
      console.log(
        `::warning title=待 super-pinkie#892::${handles} .pinkie-sidebar-edge handles (entry module evaluated twice); expected 1 once #892 lands`,
      );
    }
    // With two handles they sit on the same spot and the later one covers the first
    // (run 48033236004: "intercepts pointer events"), so click the one actually on
    // top. With one handle this is that handle.
    const topIndex = await edge.evaluateAll((nodes) => {
      const box = nodes[0].getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return nodes.findIndex((node) => node === hit || node.contains(hit));
    });
    if (topIndex < 0) {
      throw new Error(
        `no .pinkie-sidebar-edge handle is on top at its own position (${handles} handles)`,
      );
    }
    await edge.nth(topIndex).click();
    await page.locator('html[data-pinkie-sidebar-peek="1"]').waitFor({ state: "attached" });
    await page.waitForTimeout(500);
  },
});
