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
//                              Taken while the new run is live, so the page
//                              wears Pinkie's own running look (laolao-cle-stage
//                              html[data-cle-live] fades sidebar / rail / top bar).
//   k6-queue-steer-interrupt-settled: the same sequence after the new run has
//                              answered and ended: full contrast, stopped
//                              output + follow-up + new answer on the timeline.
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
const REGROUPED = "好的，按项目分组：\n\n- 发送方式：接入了新的发送方式\n- 截图：修了截图脚本";

/**
 * Streams a partial reply, then sends FOLLOW_UP with the default "立即追加"
 * while the run is busy, and checks the interrupt-then-send order. Returns the
 * blocked legacy paths and the runId of the follow-up's run (already started).
 *
 * While any run is live, Pinkie's laolao-cle-stage.css (html[data-cle-live])
 * deliberately fades the sidebar, workspace rail, top bar, wallpaper and the
 * earlier chat groups ("运行期间：其他焦点退后，悬停即恢复"). That is the page's
 * own running look, not something queue-steer draws: the -interrupt shot is
 * taken in that state, the -interrupt-settled shot after the new run ends.
 */
async function interruptThenSend(page, gateway) {
  const blocked = await blockLegacy(page);
  // Wall-clock marks for the settled shot's chat.history: a real Gateway
  // never stamps a persisted turn earlier than the client sent it.
  const runStartedAt = Date.now();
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
  await page.locator(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)").first().click();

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
  // The follow-up's optimistic row was stamped before this chat.send went out.
  const followUpAt = Date.now();
  const order = await page.evaluate(() =>
    (window.openclawControlUiE2eGateway?.requests ?? [])
      .filter((r) => r.method === "chat.send" || r.method === "chat.abort")
      .map((r) => (r.method === "chat.send" ? `send:${r.params?.message ?? ""}` : "abort")),
  );
  // The follow-up is the 2nd chat.send (the 1st started the interrupted run).
  const second = await page.evaluate(
    () =>
      (window.openclawControlUiE2eGateway?.requests ?? []).filter(
        (r) => r.method === "chat.send",
      )[1],
  );
  if (!second?.params?.idempotencyKey) {
    throw new Error("second chat.send (the follow-up) is missing");
  }
  const nextRunId = second.params.idempotencyKey;
  await markRunning(gateway, nextRunId);
  await gateway.emitGatewayEvent("agent", {
    runId: nextRunId,
    sessionKey,
    stream: "lifecycle",
    data: { phase: "start" },
  });
  await page.locator(".chat-thread").getByText(FOLLOW_UP).first().waitFor({ timeout: 30_000 });

  const abortAt = order.indexOf("abort");
  const sendAt = order.findIndex((entry) => entry === `send:${FOLLOW_UP}`);
  if (abortAt < 0 || sendAt < 0 || abortAt > sendAt) {
    throw new Error(`expected abort then send of the follow-up, got ${order.join(" → ")}`);
  }
  const sends = order.filter((entry) => entry === `send:${FOLLOW_UP}`).length;
  if (sends !== 1) {
    throw new Error(`follow-up sent ${sends} times, expected once`);
  }
  return { blocked, followUpAt, nextRunId, order, runId, runStartedAt };
}

/** Timeline facts both interrupt shots check, measured on the page. */
async function timelineReport(page, { followUp, regrouped }) {
  return await page.evaluate(
    ({ followUpText, regroupedText }) => {
      const thread = document.querySelector(".chat-thread");
      const text = thread?.textContent ?? "";
      // Every rendered message body, user and assistant alike.
      const bodies = [...(thread?.querySelectorAll(".chat-text") ?? [])].map(
        (el) => el.textContent ?? "",
      );
      return {
        cleLive: document.documentElement.hasAttribute("data-cle-live"),
        partialKept: text.includes("修了截图脚本"),
        queueRows: document.querySelectorAll(".chat-queue__item").length,
        regrouped: text.includes("按项目分组："),
        followUpRows: bodies.filter((body) => body.includes(followUpText)).length,
        regroupedRows: bodies.filter((body) => body.includes(regroupedText)).length,
        // Consecutive identical rows collapse into one bubble with a ×N badge.
        duplicateBadges: thread?.querySelectorAll(".chat-duplicate-count").length ?? 0,
      };
    },
    { followUpText: followUp, regroupedText: regrouped },
  );
}

function checkTimeline(report, { settled }) {
  if (!report.partialKept) {
    throw new Error("streamed output was lost on interrupt");
  }
  if (report.queueRows !== 0) {
    throw new Error(`${report.queueRows} queue row(s) left after interrupt-then-send`);
  }
  // Review 12-08 07:58: the settled 1440-light shot drew the follow-up and its
  // answer twice. Zero is a failure too (the selector would have missed).
  if (report.followUpRows !== 1) {
    throw new Error(`follow-up user row drawn ${report.followUpRows} times, expected once`);
  }
  if (settled && report.regroupedRows !== 1) {
    throw new Error(`regrouped answer drawn ${report.regroupedRows} times, expected once`);
  }
  if (report.duplicateBadges !== 0) {
    throw new Error(`${report.duplicateBadges} collapsed duplicate row(s) on the timeline`);
  }
}

const COUNTED = { followUp: FOLLOW_UP, regrouped: "好的，按项目分组：" };

// The new run is live: the page wears Pinkie's running look (see above).
await captureShots({
  name: "k6-queue-steer-interrupt",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, gateway }) {
    const { blocked, order } = await interruptThenSend(page, gateway);
    await page.waitForTimeout(300);
    const report = await timelineReport(page, COUNTED);
    console.log(`k6-queue-steer-interrupt: ${JSON.stringify({ order, ...report })}`);
    checkTimeline(report, { settled: false });
    reportBlocked("k6-queue-steer-interrupt", blocked);
  },
});

// Same sequence, then the follow-up's run answers and ends: once Pinkie's
// running look lifts the whole page is at full contrast, with the stopped
// turn's output, the follow-up and the new answer all on the timeline.
await captureShots({
  name: "k6-queue-steer-interrupt-settled",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, gateway }) {
    const { blocked, followUpAt, nextRunId, order, runId, runStartedAt } = await interruptThenSend(
      page,
      gateway,
    );
    // A real Gateway has persisted both turns by now (the aborted one with the
    // output it had streamed); the UI reloads chat.history when the run ends.
    // Stamps follow real Gateway order: never earlier than the client sent the
    // turn, and the final event carries the same timestamp as its persisted
    // copy. Back-dated stamps (the old at-4000 fixture) made a chat.history
    // that was in flight across the final look older than the local rows, so
    // the late-optimistic-tail merge kept both copies (review 12-08 07:58).
    const finalAt = Math.max(Date.now(), followUpAt + 1);
    let seq = 0;
    const entry = (role, text, timestamp, sendRunId) => ({
      __openclaw: {
        id: `k6-queue-steer-${++seq}`,
        seq,
        ...(sendRunId ? { idempotencyKey: `${sendRunId}:user` } : {}),
      },
      content: [{ text, type: "text" }],
      role,
      timestamp,
    });
    await gateway.setHistoryMessages([
      entry("user", "帮我整理这周的周报", runStartedAt, runId),
      entry("assistant", PARTIAL, runStartedAt + 1),
      entry("user", FOLLOW_UP, followUpAt, nextRunId),
      entry("assistant", REGROUPED, finalAt),
    ]);
    await gateway.emitGatewayEvent("chat", {
      message: {
        content: [{ text: REGROUPED, type: "text" }],
        role: "assistant",
        timestamp: finalAt,
      },
      runId: nextRunId,
      sessionKey,
      state: "final",
    });
    await gateway.emitGatewayEvent("agent", {
      runId: nextRunId,
      sessionKey,
      stream: "lifecycle",
      data: { phase: "end" },
    });
    await gateway.patchSession(sessionKey, {
      activeRunIds: [],
      hasActiveRun: false,
      status: "done",
    });
    await page.locator(".chat-thread").getByText("按项目分组：").first().waitFor({
      timeout: 30_000,
    });
    // laolao-cle-stage holds the running look through its finish card (up to
    // ~6.9s) before it lifts; wait for that, then for the .7s fade.
    await page.waitForFunction(
      () => !document.documentElement.hasAttribute("data-cle-live"),
      undefined,
      {
        timeout: 20_000,
      },
    );
    await page.waitForTimeout(900);
    const report = await timelineReport(page, COUNTED);
    console.log(`k6-queue-steer-interrupt-settled: ${JSON.stringify({ order, ...report })}`);
    checkTimeline(report, { settled: true });
    if (report.cleLive || !report.regrouped) {
      throw new Error(`run did not settle: ${JSON.stringify(report)}`);
    }
    reportBlocked("k6-queue-steer-interrupt-settled", blocked);
  },
});
