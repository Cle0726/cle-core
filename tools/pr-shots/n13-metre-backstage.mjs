// Run with: [SHOTS_MODE=bare] node --import tsx tools/pr-shots/n13-metre-backstage.mjs --out shots
// N13: Metre backstage band (ui/src/lib/metre-backstage-boot.ts). The legacy
// laolao-metre-backstage.js injection is answered with an empty 200 (page.route) so only the
// native band runs. The mock gateway reports the run as active while the page is idle, so the
// native run-status runtime drives the band into "unsynced"; the shot shows the opened details
// dialog with its 同步 button, and asserts PinkieMetreBackstage was never published.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:main:main",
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
    "pinkie.run.status": { active: true, runId: "run-shot" },
    "pinkie.plan.get": { plan: null },
    "pinkie.engines.status": { enabled: true, running: true },
    // The native run-status runtime double-checks an active run against sessions.list on its
    // first tick; without this row the mock default (hasActiveRun: false) overrules run-shot
    // as interrupted and the band never shows the unsynced state.
    "sessions.list": {
      count: 1,
      defaults: { contextTokens: null, model: "gpt-5.5", modelProvider: "openai" },
      path: "",
      sessions: [
        {
          key: "agent:main:main",
          agentId: "main",
          kind: "direct",
          displayName: "Main",
          label: "Main",
          hasActiveRun: true,
          status: "running",
          model: "gpt-5.5",
          modelProvider: "openai",
          contextTokens: null,
          totalTokens: 0,
          updatedAt: Date.now(),
        },
      ],
      ts: Date.now(),
    },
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
    });
    const band = page.locator(".chat-main .agent-chat__composer-controls .pk-metre-backstage");
    await band.waitFor({ timeout: 30_000 });
    // The unsynced text only appears after the 3s grace window and the next 1s repaint. Stop
    // early if run-status overruled the mock run as interrupted, so that fails with its cause.
    const BAND_TEXT = ".chat-main .agent-chat__composer-controls .pk-metre-backstage span";
    await page.waitForFunction(
      (sel) =>
        document.querySelector(sel)?.textContent === "不同步 · 同步" ||
        (document.body.textContent ?? "").includes("这一轮中断了"),
      BAND_TEXT,
      { timeout: 10_000 },
    );
    assert.equal(
      await page.evaluate(() => (document.body.textContent ?? "").includes("这一轮中断了")),
      false,
      "run-status overruled the mock run as interrupted (check the sessions.list mock)",
    );
    assert.equal(await page.locator(BAND_TEXT).textContent(), "不同步 · 同步");
    const shape = await band.evaluate((el) => ({
      tag: el.tagName,
      popup: el.getAttribute("aria-haspopup"),
      dot: Boolean(el.querySelector(":scope > i")),
    }));
    assert.deepEqual(shape, { tag: "BUTTON", popup: "dialog", dot: true });
    assert.equal(await page.locator(".pk-metre-backstage").count(), 1);
    // Open the details dialog: the four cells plus the 同步 button on the unsynced run cell.
    await band.click();
    const dialog = page.locator(".pk-bs__pop[role=dialog]");
    await dialog.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal((await dialog.locator(".pk-bs__seg").count()) >= 4, true);
    await dialog.locator(".pk-bs__sync").waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await band.getAttribute("aria-expanded"), "true");
    // Only laolao-metre-backstage.js publishes PinkieMetreBackstage and it is stubbed above, so
    // its absence proves the native band publishes nothing. __pinkieRunStatus /
    // __pinkieMetreBoardData belong to laolao-run-status.js / laolao-metre-board-data.js, which
    // stay live here; the band never reads them (unit tests cover that).
    const published = await page.evaluate(() => Object.hasOwn(window, "PinkieMetreBackstage"));
    assert.equal(published, false, "native band must not publish window.PinkieMetreBackstage");
  },
});
