// Run with: [SHOTS_MODE=bare] node --import tsx tools/pr-shots/n13-metre-backstage.mjs --out shots
// N13: degraded Metre backstage band (ui/src/lib/metre-backstage-boot.ts). The legacy
// laolao-metre-backstage.js injection is answered with an empty 200 (page.route) so only the
// native band runs. Drives the unsynced state with open events only (chat gateway-event +
// run-view) and asserts none of the legacy globals were published.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  for (const glob of ["**/laolao-metre-backstage.js*", "**/laolao-metre-backstage.css*"]) {
    await page.route(glob, (route) =>
      route.fulfill({
        status: 200,
        contentType: glob.endsWith("css*") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  }
}

await captureShots({
  name: "n13-metre-backstage",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator(".agent-chat__composer-combobox textarea").waitFor({ timeout: 30_000 });
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
      // Backend says running, page says idle -> unsynced after the 3s grace window.
      window.dispatchEvent(
        new CustomEvent("pinkie:gateway-event", {
          detail: { event: "chat", payload: { state: "delta" } },
        }),
      );
      window.dispatchEvent(
        new CustomEvent("pinkie:run-view", { detail: { live: { active: false } } }),
      );
    });
    const band = page.locator(".chat-main .agent-chat__composer-controls .pk-metre-backstage");
    await band.waitFor({ timeout: 30_000 });
    // The unsynced text only appears after the 3s grace window and the next 1s repaint.
    await page.waitForFunction(
      () =>
        document.querySelector(".chat-main .agent-chat__composer-controls .pk-metre-backstage")
          ?.textContent === "不同步",
      null,
      { timeout: 10_000 },
    );
    const shape = await band.evaluate((el) => ({
      tag: el.tagName,
      role: el.getAttribute("role"),
      tabindex: el.hasAttribute("tabindex"),
      dot: Boolean(el.querySelector(":scope > i")),
    }));
    assert.deepEqual(shape, { tag: "SPAN", role: "status", tabindex: false, dot: true });
    assert.equal(await page.locator(".pk-metre-backstage").count(), 1);
    // Only laolao-metre-backstage.js publishes PinkieMetreBackstage and it is stubbed above, so
    // its absence proves the native band publishes nothing. __pinkieRunStatus /
    // __pinkieMetreBoardData belong to laolao-run-status.js / laolao-metre-board-data.js, which
    // stay live here; the band never reads them (unit tests cover that).
    const published = await page.evaluate(() => Object.hasOwn(window, "PinkieMetreBackstage"));
    assert.equal(published, false, "native band must not publish window.PinkieMetreBackstage");
  },
});
