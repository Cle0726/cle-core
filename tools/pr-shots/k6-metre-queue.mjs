// K6: laolao-metre-queue.js migrated into cle-core — in Metre the native .chat-queue keeps its
// place but its title and big cards are hidden; <laolao-metre-queue>
// (ui/src/pages/chat/components/metre-queue-strip.ts, styles/boot/895-metre-queue.css) draws the
// compact 「待发送 N」 strip on the composer's top edge. The shot is taken expanded so the
// per-row 上移 / 下移 / 编辑 / 插话 / 删除 buttons are visible.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-metre-queue.js  -> 200, empty body   (it has no .css of its own)
// so the strip in the shot can only come from the new code.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-queue\.(?:js|css)(?:[?#]|$)/;
// run 48008772299: on agent:main:main the mode switcher settled on chat and overwrote the
// init script's data-laolao-mode="metre". Pinkie mode derives Metre from agent:metre:* keys,
// and metre-lock sends a locked Metre back to chat, so use a Metre key and mock the guard
// unlocked, same as k6-metre-library.
const sessionKey = "agent:metre:main";
const now = Date.now();
const blockedByPage = new WeakMap();

await captureShots({
  name: "k6-metre-queue",
  route: "chat",
  scenario: {
    assistantName: "Pinkie",
    activeMode: "metre",
    sessionKey,
    historyMessages: [],
    methodResponses: {
      "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
      "sessions.list": {
        count: 1,
        defaults: { model: null, modelProvider: null, contextTokens: null },
        path: "",
        ts: now,
        sessions: [
          {
            key: sessionKey,
            agentId: "metre",
            kind: "direct",
            label: "周报",
            displayName: "周报",
            updatedAt: now,
          },
        ],
      },
    },
  },
  widths: [1440, 820],
  async prepare({ page }) {
    const blocked = new Set();
    blockedByPage.set(page, blocked);
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page, gateway }) {
    // run 48036784963: after a bare reload the page settled on a fresh 「新会话」 row instead of
    // the mocked session, the first send's run was not tracked (chatRunId null, input not
    // cleared on the follow-up). Route to the Metre session explicitly, as k6-sidebar-publish
    // does, and only start once the routed session has stayed put after the splash.
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const routedKey = () =>
      page.evaluate(() => new URL(location.href).searchParams.get("session") ?? "");
    await page.waitForFunction(
      (key) => new URL(location.href).searchParams.get("session") === key,
      sessionKey,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(800);
    if ((await routedKey()) !== sessionKey) {
      throw new Error(`k6-metre-queue: page left ${sessionKey} for ${await routedKey()}`);
    }

    const composer = page.locator("openclaw-chat-pane .agent-chat__input:visible").first();
    const input = composer.locator(".agent-chat__composer-combobox textarea:visible").first();
    await input.waitFor({ state: "visible", timeout: 30_000 });
    const send = composer.locator(".chat-send-btn:not(.chat-send-btn--stop):visible").first();
    const stop = composer.locator(".chat-send-btn--stop:visible").first();
    await input.fill("帮我整理这周的周报");
    await send.click();
    const request = await gateway.waitForRequest("chat.send");
    const runSessionKey = request.params.sessionKey || sessionKey;
    const runId = request.params.idempotencyKey;
    console.log(`k6-metre-queue: first send on ${runSessionKey} (routed ${await routedKey()})`);
    await gateway.patchSession(runSessionKey, {
      activeRunIds: [runId],
      hasActiveRun: true,
      status: "running",
    });
    const keepBusy = async () => {
      await gateway.emitGatewayEvent("agent", {
        runId,
        sessionKey: runSessionKey,
        stream: "lifecycle",
        data: { phase: "start" },
      });
      // A chat delta (not just the agent badge) makes the composer own this run.
      await gateway.emitGatewayEvent("chat", {
        runId,
        sessionKey: runSessionKey,
        state: "delta",
        message: { role: "assistant", content: [{ type: "text", text: "正在整理周报。" }] },
      });
      await stop.waitFor({ timeout: 15_000 });
    };
    // The run must really be busy before the follow-ups, or they are sent instead of queued.
    await keepBusy();

    const diagnose = () =>
      page.evaluate(() => {
        const pane = document.querySelector("openclaw-chat-pane");
        const state = pane?.state;
        return {
          mode: document.documentElement.getAttribute("data-laolao-mode"),
          href: location.pathname + location.search,
          paneSession: state?.sessionKey ?? null,
          activeRow:
            document
              .querySelector(".sidebar-recent-session--active .sidebar-recent-session__name")
              ?.textContent?.trim() ?? null,
          input: document.querySelector(".agent-chat__composer-combobox textarea")?.value ?? null,
          stopBtn: document.querySelectorAll(".chat-send-btn--stop").length,
          chatRunId: state?.chatRunId ?? null,
          queue: (state?.chatQueue ?? []).map((item) => ({
            kind: item.kind,
            sendState: item.sendState,
            queueMode: item.queueMode,
          })),
          stripTag: document.querySelectorAll(".chat-queue > laolao-metre-queue").length,
          followUp: document
            .querySelector(".laolao-followup-mode-btn")
            ?.getAttribute("data-pinkie-followup-mode"),
        };
      });
    const texts = ["顺便把上周的数据也对一下，有出入的地方列个表", "最后再写两句下周计划"];
    for (const [index, text] of texts.entries()) {
      await keepBusy();
      await input.fill(text);
      await send.waitFor({ state: "visible", timeout: 10_000 });
      const hitTargets = await composer.evaluate((layer) => {
        const pane = layer.closest("openclaw-chat-pane");
        const stopButton = layer.querySelector("button.chat-send-btn--stop");
        const queueButton = layer.querySelector("button.chat-send-btn:not(.chat-send-btn--stop)");
        const inputBox = layer.querySelector("textarea")?.getBoundingClientRect();
        const stopBox = stopButton?.getBoundingClientRect();
        const queueBox = queueButton?.getBoundingClientRect();
        const isClickable = (button, box) =>
          Boolean(
            box?.width &&
            box.height &&
            button?.contains(
              document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
            ),
          );
        return {
          noModeToggle:
            !pane?.hasAttribute("data-pinkie-followup-mode") &&
            !layer.querySelector(".laolao-followup-mode-btn"),
          queueClickable: isClickable(queueButton, queueBox),
          stopClickable: isClickable(stopButton, stopBox),
          buttonGap: stopBox && queueBox ? Math.round(stopBox.left - queueBox.right) : null,
          inputGap: inputBox && queueBox ? Math.round(queueBox.left - inputBox.right) : null,
          queueTranslate: queueButton ? getComputedStyle(queueButton).translate : null,
        };
      });
      console.log(`k6-metre-queue: native busy controls ${JSON.stringify(hitTargets)}`);
      if (
        !hitTargets.noModeToggle ||
        !hitTargets.queueClickable ||
        !hitTargets.stopClickable ||
        hitTargets.buttonGap === null ||
        hitTargets.buttonGap < 4 ||
        hitTargets.inputGap === null ||
        hitTargets.inputGap < 0
      ) {
        throw new Error(
          "Metre queue button, stop button and draft must have separate usable space",
        );
      }
      if (index === 0) {
        await send.click();
      } else {
        const shortcut = await input.getAttribute("aria-keyshortcuts");
        if (shortcut !== "Enter" && shortcut !== "Control+Enter Meta+Enter") {
          throw new Error(`unsupported composer send shortcut: ${shortcut}`);
        }
        await input.press(shortcut === "Enter" ? "Enter" : "Control+Enter");
      }
      try {
        await page
          .locator(".chat-queue > laolao-metre-queue .metre-queue__count", {
            hasText: `待发送 ${index + 1}`,
          })
          .waitFor({ state: "visible", timeout: 10_000 });
      } catch (error) {
        console.error(
          `k6-metre-queue: follow-up ${index + 1} not queued ${JSON.stringify(await diagnose())}`,
        );
        throw error;
      }
    }

    const strip = page.locator(".chat-queue > laolao-metre-queue .metre-queue");
    await strip.waitFor({ state: "visible", timeout: 10_000 });
    await page.locator(".metre-queue__count", { hasText: "待发送 2" }).waitFor({ timeout: 10_000 });
    await strip.locator(".metre-queue__btn--toggle").click({ timeout: 8_000 });
    await page.locator('.metre-queue[data-open="true"] .metre-queue__row').nth(1).waitFor();
    // The separate backstage badge paints on gateway updates, not on the
    // synchronous queue render. Give the same active run its next update and
    // require both displays to describe the two real queued messages.
    await keepBusy();
    await page
      .locator(".pk-metre-backstage")
      .getByText("排队 2", { exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForTimeout(300);

    const report = await page.evaluate(() => {
      const list = document.querySelector(".chat-queue > .chat-queue__list");
      const box = document.querySelector(".metre-queue")?.getBoundingClientRect();
      const combo = document
        .querySelector(".agent-chat__composer-combobox")
        ?.getBoundingClientRect();
      const cat = document.querySelector(".pk-metre-perch .pk-metre-cat")?.getBoundingClientRect();
      const occludedActions = Array.from(
        document.querySelectorAll(".metre-queue .metre-queue__btn:not(:disabled)"),
      ).flatMap((button) => {
        const rect = button.getBoundingClientRect();
        const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.width && rect.height && button.contains(top)
          ? []
          : [{ action: button.getAttribute("data-act"), covering: top?.className ?? null }];
      });
      return {
        rows: document.querySelectorAll(".metre-queue__row").length,
        nativeListVisibility: list ? getComputedStyle(list).visibility : "absent",
        widthDelta: box && combo ? Math.round(box.width - combo.width) : null,
        gapToComposer: box && combo ? Math.round(combo.top - box.bottom) : null,
        catGap:
          box && cat && cat.width > 0 && cat.height > 0 ? Math.round(box.top - cat.bottom) : null,
        occludedActions,
      };
    });
    console.log(`k6-metre-queue: ${JSON.stringify(report)}`);
    if (report.rows !== 2) {
      throw new Error(`expected 2 queued rows, got ${report.rows}`);
    }
    if (report.nativeListVisibility === "visible") {
      throw new Error("native queue cards are still visible in Metre");
    }
    if (
      report.widthDelta === null ||
      Math.abs(report.widthDelta) > 2 ||
      report.gapToComposer === null ||
      Math.abs(report.gapToComposer) > 8
    ) {
      throw new Error("queue strip does not align with the composer");
    }
    if (report.catGap === null || report.catGap < 0) {
      throw new Error("the visible Metre cat overlaps the queue strip or was not rendered");
    }
    if (report.occludedActions.length > 0) {
      throw new Error("an enabled Metre queue action is covered");
    }
    const blocked = blockedByPage.get(page);
    if (!blocked?.size) {
      throw new Error("k6-metre-queue: laolao-metre-queue.js was never requested");
    }
    console.log(`k6-metre-queue: blocked ${[...blocked].join(", ")}`);
  },
});
