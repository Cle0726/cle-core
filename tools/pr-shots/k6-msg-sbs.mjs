// Run with: node --import tsx tools/pr-shots/k6-msg-sbs.mjs --out shots
// K6: the native assistant action row (message-actions-view.ts) gets the 「并排再答」
// key the legacy laolao-message-actions.js:349 adds when `Pinkie.sideBySide` is there.
//
// Pinkie mode, 1440 / 820 x day / night. laolao-message-actions.js / .css are answered
// with an empty 200 (coordinator rule 12-07 17:32), so the action row on the page can
// only be the native one. laolao-side-by-side.js is left alone: it (or, without it, the
// native side-by-side-controller shim) provides `Pinkie.sideBySide`, which is what the
// key reads. Before shooting the script requires the legacy row file to have been
// requested and blocked, the key to sit between the regenerate split and copy, and every
// icon in the row (the key's two-column icon included) to paint as SVG.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-message-actions\.(?:js|css)(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:main:main";
const QUESTION = "帮我把这段话改得口语一点。";
const ANSWER = "好呀，改成这样：「我们周五见，到时候再细聊。」";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: QUESTION }],
      timestamp: now - 60_000,
      __openclaw: { id: "entry-user-1" },
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ANSWER }],
      stopReason: "stop",
      timestamp: now - 50_000,
      __openclaw: { id: "entry-answer-1" },
    },
  ],
};

const blocked = new Set();

async function rowState(page) {
  return page.evaluate(() => {
    const rows = document.querySelectorAll(".pinkie-msg-row--assistant");
    const last = rows[rows.length - 1];
    const sbs = window.Pinkie?.sideBySide;
    const key = last?.querySelector('.pinkie-msg-btn--sbs[aria-label="并排再答"]');
    return {
      labels: [...(last?.querySelectorAll(".pinkie-msg-btn") ?? [])].map((button) =>
        button.getAttribute("aria-label"),
      ),
      sideBySide: sbs
        ? {
            start: typeof sbs.start === "function",
            startComparison: typeof sbs.startComparison === "function",
            supported: typeof sbs.supported === "function" ? sbs.supported() : null,
          }
        : null,
      afterSplit: Boolean(key?.previousElementSibling?.classList.contains("pinkie-msg-split")),
      beforeCopy: Boolean(key?.nextElementSibling?.querySelector('[aria-label="复制"]')),
      unpainted: [...(last?.querySelectorAll(".pinkie-msg-btn") ?? [])]
        .filter((button) => {
          const shapes = [...button.querySelectorAll("svg > *")];
          return (
            !shapes.length ||
            !shapes.every(
              (shape) => shape instanceof SVGGraphicsElement && shape.getBBox().width > 0,
            )
          );
        })
        .map((button) => button.getAttribute("aria-label")),
    };
  });
}

// The row is opacity 0 until `.chat-group:hover` (message-actions.css) and Playwright's
// "visible" ignores opacity, so hover and require the computed opacity to reach 1
// (same as k6-message-actions-bridge.mjs, run 48062906016).
async function showActionRow(page) {
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  const group = page.locator(".chat-group.assistant").last();
  const row = page.locator(".pinkie-msg-row--assistant").last();
  const opaque = () =>
    page
      .waitForFunction(
        () => {
          const rows = document.querySelectorAll(".pinkie-msg-row--assistant");
          const last = rows[rows.length - 1];
          return Boolean(last) && getComputedStyle(last).opacity === "1";
        },
        undefined,
        { timeout: 5_000 },
      )
      .then(
        () => true,
        () => false,
      );
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await group.hover();
    await row.waitFor({ state: "visible", timeout: 30_000 });
    if (await opaque()) {
      return;
    }
    console.log("[action-row] hover lost; moving the pointer away and back");
    await page.mouse.move(0, 0);
  }
  throw new Error("assistant action row stayed transparent after hover");
}

await captureShots({
  name: "k6-msg-sbs",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname.split("/").pop());
      return route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page }) {
    await page.getByText(ANSWER, { exact: true }).first().waitFor({ timeout: 30_000 });
    if (!blocked.has("laolao-message-actions.js")) {
      throw new Error(
        `legacy laolao-message-actions.js was not requested/blocked: ${[...blocked]}`,
      );
    }
    const native = await page.evaluate(() => {
      const descriptor = Object.getOwnPropertyDescriptor(window, "__pinkieMessageActions");
      return descriptor?.configurable === false && Object.isFrozen(descriptor.value);
    });
    if (!native) {
      throw new Error("__pinkieMessageActions is not the native frozen bridge despite the block");
    }
    await showActionRow(page);
    const key = page.locator(
      '.pinkie-msg-row--assistant .pinkie-msg-btn--sbs[aria-label="并排再答"]',
    );
    try {
      await key.last().waitFor({ state: "visible", timeout: 15_000 });
    } catch {
      throw new Error(
        `并排再答 key missing from the native row: ${JSON.stringify(await rowState(page))}`,
      );
    }
    const state = await rowState(page);
    console.log(`[sbs] ${JSON.stringify(state)}`);
    if (!state.afterSplit || !state.beforeCopy) {
      throw new Error(`并排再答 key is out of place: ${JSON.stringify(state)}`);
    }
    if (state.unpainted.length) {
      throw new Error(`assistant action icons not painted: ${state.unpainted.join(", ")}`);
    }
    await showActionRow(page);
  },
});
