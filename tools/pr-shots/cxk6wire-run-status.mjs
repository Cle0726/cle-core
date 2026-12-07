import { captureShots } from "./lib.mjs";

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
  async setup({ page }) {
    await page.getByText("请核对计划", { exact: true }).first().waitFor();
    await page.locator(".pinkie-run-native").first().waitFor({ state: "attached" });
  },
});
