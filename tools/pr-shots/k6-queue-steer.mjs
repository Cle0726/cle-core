// Run with: node --import tsx tools/pr-shots/k6-queue-steer.mjs --out shots
// K6: laolao-queue-steer.js migrated into cle-core — while a run is busy the
// composer shows the "立即追加 / 结束后发" toggle; switched to "结束后发", a
// follow-up stays queued with the "结束后发送" row label.
import { captureShots } from "./lib.mjs";

const sessionKey = "agent:main:main";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [],
};

await captureShots({
  name: "k6-queue-steer",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page, gateway }) {
    const input = page.locator(".agent-chat__input textarea");
    await input.waitFor({ timeout: 30_000 });
    await input.fill("帮我整理这周的周报");
    await page.locator(".agent-chat__input .chat-send-btn").first().click();
    const request = await gateway.waitForRequest("chat.send");
    await gateway.emitGatewayEvent("agent", {
      runId: request.params.idempotencyKey,
      sessionKey,
      stream: "lifecycle",
      data: { phase: "start" },
    });

    const toggle = page.locator(".agent-chat__input .laolao-followup-mode-btn");
    await toggle.waitFor({ state: "visible", timeout: 30_000 });
    await toggle.click();
    await page
      .locator('.agent-chat__input .laolao-followup-mode-btn[data-pinkie-followup-mode="queue"]')
      .waitFor({ timeout: 10_000 });

    await input.fill("顺便把上周的数据也对一下");
    await page
      .locator(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)")
      .first()
      .click();
    await page
      .locator('.chat-queue__item[data-pinkie-queue-label="结束后发送"]')
      .waitFor({ timeout: 30_000 });
    await page.waitForTimeout(300);
  },
});
