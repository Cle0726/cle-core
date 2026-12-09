// Run with: node --import tsx tools/pr-shots/cxk6wire-run-status.mjs --out shots
// K6-10: run-status wired natively in cle-core (ui/src/pages/chat/run-status-*.ts,
// mounted by chat-pane.ts as .pinkie-run-native). The installed Pinkie bundle
// still ships the legacy injection, so before navigation both of its files are
// answered with 200 and an empty body:
//   - laolao-run-status.js, laolao-run-status.css
// No other injection is blocked. The shot then asserts the legacy strip
// (a non-native .pk-run, window.__pinkieRunStatus) never ran and the native strip is visible.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the legacy injection being replaced is a Pinkie-mode file.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("cxk6wire-run-status.mjs needs SHOTS_MODE=pinkie");
}

const BLOCKED = /\/laolao-run-status\.(?:js|css)(?:\?|$)/;
const sessionKey = "agent:main:main";

await captureShots({
  name: "cxk6wire-run-status",
  route: "chat",
  scenario: {
    sessionKey,
    historyMessages: [{ role: "user", content: "请核对计划", timestamp: 1700000000000 }],
    methodResponses: {
      "pinkie.run.status": { active: true, runId: "run-1" },
      "pinkie.plan.get": {
        plan: {
          items: [
            { text: "准备", status: "completed" },
            { text: "核对计划", status: "in_progress" },
          ],
        },
      },
    },
  },
  async prepare({ page }) {
    await page.route(BLOCKED, (route) => {
      const css = route.request().url().includes(".css");
      return route.fulfill({
        status: 200,
        contentType: css ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page }) {
    await page.getByText("请核对计划", { exact: true }).first().waitFor();
    await page.locator(".pinkie-run-native").first().waitFor({ state: "visible", timeout: 30_000 });
    const legacy = await page.evaluate(() => ({
      // The native section also carries .pk-run (skin compatibility), so only count others.
      strip: document.querySelectorAll(".pk-run:not(.pinkie-run-native)").length,
      global: "__pinkieRunStatus" in window,
    }));
    assert.deepEqual(
      legacy,
      { strip: 0, global: false },
      "legacy laolao-run-status.js must not run; the strip must be the native one",
    );
  },
});
