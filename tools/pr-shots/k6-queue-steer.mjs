// Run with: node --import tsx tools/pr-shots/k6-queue-steer.mjs --out shots
// K6: laolao-queue-steer.js migrated into cle-core — while a run is busy the
// composer shows the "立即追加 / 结束后发" toggle.
//   k6-queue-steer:            switched to "结束后发", a follow-up stays queued
//                              with the "结束后发送" row label.
//   k6-queue-steer-interrupt:  default "立即追加" — sending while the run is busy
//                              interrupts it (chat.abort) and the message goes
//                              out as the next run right away; the output that
//                              was already streamed stays on the timeline and
//                              no queue row is left behind (user ruling 12-07 20:44).
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-queue-steer.js   (and .css, should one ever ship)
// is answered with an empty 200 so the shot shows only what the native code
// draws — with the legacy script present the native layer stands down, so an
// unblocked shot would be the old injection. captureShots runs `setup` after
// the first navigation, so the route is installed there and the page reloaded.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-queue-steer\.(?:js|css)(?:\?|$)/;
const sessionKey = "agent:main:main";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [],
};

async function blockLegacy(page) {
  const blocked = new Set();
  await page.route(BLOCKED, (route) => {
    blocked.add(new URL(route.request().url()).pathname);
    const css = route.request().url().includes(".css");
    return route.fulfill({
      status: 200,
      contentType: css ? "text/css" : "text/javascript",
      body: "",
    });
  });
  await page.reload();
  return blocked;
}

function reportBlocked(tag, blocked) {
  if (blocked.size === 0) {
    // Not fatal for the shot, but the evidence would be ambiguous: say so.
    console.warn(`${tag}: laolao-queue-steer.js was never requested`);
  } else {
    console.log(`${tag}: blocked ${[...blocked].join(", ")}`);
  }
}

/** Sends the first message and starts its run; returns the composer textarea. */
async function startRun(page, gateway, text) {
  const input = page.locator(".agent-chat__input textarea");
  await input.waitFor({ timeout: 30_000 });
  await input.fill(text);
  await page.locator(".agent-chat__input .chat-send-btn").first().click();
  const request = await gateway.waitForRequest("chat.send");
  await markRunning(gateway, request.params.idempotencyKey);
  await gateway.emitGatewayEvent("agent", {
    runId: request.params.idempotencyKey,
    sessionKey,
    stream: "lifecycle",
    data: { phase: "start" },
  });
  return { input, runId: request.params.idempotencyKey };
}

/**
 * A real Gateway lists the session as running while a run is live. Without
 * this the mock says `hasActiveRun: false`, and Pinkie's laolao-resume.js
 * queued-busy probe takes that as "run ended": it force-idles the pane and
 * drains the queue, so a 结束后发送 item goes out mid-run.
 */
async function markRunning(gateway, runId) {
  await gateway.patchSession(sessionKey, {
    activeRunIds: [runId],
    hasActiveRun: true,
    status: "running",
  });
}

await captureShots({
  name: "k6-queue-steer",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, gateway }) {
    const blocked = await blockLegacy(page);
    const { input } = await startRun(page, gateway, "帮我整理这周的周报");

    // Native toggle only: the legacy script is blocked, so this button can only
    // have been drawn by the cle-core queue-steer wiring.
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

    // Review #468 checks, measured on the page so the log carries the numbers.
    const report = await page.evaluate(() => {
      const rect = (el) => (el ? el.getBoundingClientRect() : null);
      const followUp = document.querySelector(".agent-chat__input .laolao-followup-mode-btn");
      const buddy = document.querySelector(".agent-chat__composer-shell > .pinkie-buddy");
      const toast = rect(document.querySelector(".laolao-toast.laolao-toast--show"));
      // Only a rendered toolbar element counts: in Pinkie mode the settings
      // wrapper can be present but display:none, whose rect is all zeros.
      const toolbar =
        [
          ...document.querySelectorAll(
            ".agent-chat__input .chat-settings-popover-wrapper, .agent-chat__input .agent-chat__attach-menu",
          ),
        ]
          .map(rect)
          .find((r) => r && r.width > 0 && r.height > 0) ?? null;
      return {
        label: followUp?.dataset.pinkieFollowupLabel ?? null,
        buddyVisibility: buddy ? getComputedStyle(buddy).visibility : "absent",
        toastText: document.querySelector(".laolao-toast")?.textContent ?? null,
        toastCenter: toast ? (toast.top + toast.bottom) / 2 : null,
        toolbarCenter: toolbar ? (toolbar.top + toolbar.bottom) / 2 : null,
      };
    });
    console.log(`k6-queue-steer: ${JSON.stringify(report)}`);
    if (report.label !== "结束后发") {
      throw new Error(`toggle label is ${report.label}, expected 结束后发`);
    }
    if (report.buddyVisibility === "visible") {
      throw new Error("companion still drawn over the queue row");
    }
    if (report.toastCenter != null && report.toolbarCenter != null) {
      const delta = report.toastCenter - report.toolbarCenter;
      if (Math.abs(delta) > 3) {
        throw new Error(`toast is ${delta.toFixed(1)}px off the toolbar row`);
      }
    } else {
      console.warn("k6-queue-steer: toast or toolbar not found, baseline not checked");
    }
    reportBlocked("k6-queue-steer", blocked);
  },
});

const PARTIAL = "先列一下这周完成的事：\n\n1. 接入了新的发送方式\n2. 修了截图脚本";
const FOLLOW_UP = "先停一下，改成按项目分组";

await captureShots({
  name: "k6-queue-steer-interrupt",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, gateway }) {
    const blocked = await blockLegacy(page);
    const { input, runId } = await startRun(page, gateway, "帮我整理这周的周报");
    // Output already on the timeline before the interrupt.
    await gateway.emitGatewayEvent("chat", {
      deltaText: PARTIAL,
      message: {
        content: [{ text: PARTIAL, type: "text" }],
        role: "assistant",
        timestamp: Date.now(),
      },
      runId,
      sessionKey,
      state: "delta",
    });
    await page.locator(".chat-thread").getByText("修了截图脚本").first().waitFor({
      timeout: 30_000,
    });
    await page
      .locator('.agent-chat__input .laolao-followup-mode-btn[data-pinkie-followup-mode="steer"]')
      .waitFor({ state: "visible", timeout: 30_000 });

    // Default "立即追加": send while the run is busy.
    await input.fill(FOLLOW_UP);
    await page
      .locator(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)")
      .first()
      .click();

    // The mock answers chat.abort with an "aborted" chat event; the follow-up
    // must then go out as a second chat.send, right away.
    await gateway.waitForRequest("chat.abort");
    await page.waitForFunction(
      () =>
        (window.openclawControlUiE2eGateway?.requests ?? []).filter((r) => r.method === "chat.send")
          .length >= 2,
      undefined,
      { timeout: 10_000 },
    );
    const order = await page.evaluate(() =>
      (window.openclawControlUiE2eGateway?.requests ?? [])
        .filter((r) => r.method === "chat.send" || r.method === "chat.abort")
        .map((r) => (r.method === "chat.send" ? `send:${r.params?.message ?? ""}` : "abort")),
    );
    const second = await gateway.waitForRequest("chat.send");
    await markRunning(gateway, second.params.idempotencyKey);
    await gateway.emitGatewayEvent("agent", {
      runId: second.params.idempotencyKey,
      sessionKey,
      stream: "lifecycle",
      data: { phase: "start" },
    });
    await page.locator(".chat-thread").getByText(FOLLOW_UP).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(300);

    const report = await page.evaluate(() => ({
      partialKept: document.querySelector(".chat-thread")?.textContent?.includes("修了截图脚本"),
      queueRows: document.querySelectorAll(".chat-queue__item").length,
    }));
    console.log(`k6-queue-steer-interrupt: ${JSON.stringify({ order, ...report })}`);
    const abortAt = order.indexOf("abort");
    const sendAt = order.findIndex((entry) => entry === `send:${FOLLOW_UP}`);
    if (abortAt < 0 || sendAt < 0 || abortAt > sendAt) {
      throw new Error(`expected abort then send of the follow-up, got ${order.join(" → ")}`);
    }
    const sends = order.filter((entry) => entry === `send:${FOLLOW_UP}`).length;
    if (sends !== 1) {
      throw new Error(`follow-up sent ${sends} times, expected once`);
    }
    if (!report.partialKept) {
      throw new Error("streamed output was lost on interrupt");
    }
    if (report.queueRows !== 0) {
      throw new Error(`${report.queueRows} queue row(s) left after interrupt-then-send`);
    }
    reportBlocked("k6-queue-steer-interrupt", blocked);
  },
});
