// Run with: node --import tsx tools/pr-shots/k6-message-actions-bridge.mjs --out shots
// K6-6: native window.__pinkieMessageActions compat bridge
// (ui/src/pages/chat/message-actions-bridge.ts, booted from main.ts).
//
// Two passes over the installed Pinkie bundle:
//
// 1. k6-message-actions-bridge (1440 / 820 x day / night): the legacy injection
//    laolao-message-actions.js / .css is answered with an empty 200 (coordinator rule
//    12-07 17:32), so the bridge on the page can only be the native one. The shot proves
//    it is live: the property must be the native non-configurable frozen object, carry
//    the five legacy members, and historyItem must resolve the last assistant bubble to
//    its history entry, the call laolao-chat-usage / -metre-cite / -metre-files /
//    -metre-preview / -artifacts / -session-tools make.
//
// 2. k6-message-actions-bridge-legacy (1440 day): nothing blocked, so the legacy file
//    loads in the real order, a `<script defer>` after the entry module in the same
//    deferred queue (main.ts runs first, readyState already "interactive"). The native
//    boot must wait for DOMContentLoaded and leave the legacy object alone, otherwise
//    the legacy guard `if (window.__pinkieMessageActions) return;` switches the whole
//    injection off. Asserts the module really precedes the legacy script, that the
//    property is the legacy one (a plain assignment, so configurable), and that the
//    action row still renders.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-message-actions\.(?:js|css)(?:\?|$)/;
const LEGACY_SRC = /\/laolao-message-actions\.js(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:main:main";
const QUESTION = "帮我把这段话改得口语一点。";
const ANSWER = "好呀，改成这样：「我们周五见，到时候再细聊。」";
const KEYS = "failureSay,historyItem,paint,plainText,reloadHistory";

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

async function waitForReply(page) {
  await page.getByText(ANSWER, { exact: true }).first().waitFor({ timeout: 30_000 });
  await page
    .locator(".chat-group.assistant .chat-bubble[data-message-id]")
    .last()
    .waitFor({ state: "visible", timeout: 30_000 });
  // DOMContentLoaded has fired by now, so the boot has made its decision.
  await page.waitForFunction(() => document.readyState !== "loading");
}

async function probeBridge(page) {
  return page.evaluate((legacySource) => {
    const key = "__pinkieMessageActions";
    const descriptor = Object.getOwnPropertyDescriptor(window, key);
    const bridge = descriptor?.value;
    const bubble = [
      ...document.querySelectorAll(".chat-group.assistant .chat-bubble[data-message-id]"),
    ].at(-1);
    const pane = bubble?.closest("openclaw-chat-pane");
    const history = pane?.state?.chatMessages;
    const item = bridge?.historyItem?.(bubble?.dataset.messageId, history);
    const scripts = [...document.querySelectorAll("script[src]")];
    const legacyPattern = new RegExp(legacySource);
    const moduleAt = scripts.findIndex((node) => node.type === "module");
    const legacyAt = scripts.findIndex((node) => legacyPattern.test(node.src));
    return {
      present: Boolean(bridge),
      native: descriptor?.configurable === false && Object.isFrozen(bridge),
      legacy: descriptor?.configurable === true && Object.isFrozen(bridge),
      keys: bridge ? Object.keys(bridge).toSorted().join(",") : "",
      entry: item?.["__openclaw"]?.id ?? null,
      moduleAt,
      legacyAt,
      legacyDefer: legacyAt >= 0 ? scripts[legacyAt].defer : null,
    };
  }, LEGACY_SRC.source);
}

async function showActionRow(page) {
  await page.locator(".chat-group.assistant").last().hover();
  await page
    .locator(".pinkie-msg-row--assistant")
    .last()
    .waitFor({ state: "visible", timeout: 30_000 });
}

// 1. Legacy injection blocked: the native bridge is the one on the page.
await captureShots({
  name: "k6-message-actions-bridge",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page }) {
    await waitForReply(page);
    const probe = await probeBridge(page);
    if (!probe.present || !probe.native) {
      throw new Error(`native __pinkieMessageActions not installed: ${JSON.stringify(probe)}`);
    }
    if (probe.keys !== KEYS) {
      throw new Error(`bridge shape differs from the injection: ${probe.keys}`);
    }
    if (probe.entry !== "entry-answer-1") {
      throw new Error(`historyItem did not resolve the last reply: ${JSON.stringify(probe)}`);
    }
    await showActionRow(page);
  },
});

// 2. Legacy injection loaded in the real order: the native boot must stand aside.
await captureShots({
  name: "k6-message-actions-bridge-legacy",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  async setup({ page }) {
    await waitForReply(page);
    const probe = await probeBridge(page);
    if (probe.legacyAt < 0 || probe.moduleAt < 0 || probe.moduleAt > probe.legacyAt) {
      throw new Error(
        `not the real load order (module, then legacy defer): ${JSON.stringify(probe)}`,
      );
    }
    if (!probe.legacyDefer) {
      throw new Error(
        `legacy laolao-message-actions.js is not a defer script: ${JSON.stringify(probe)}`,
      );
    }
    if (!probe.present || !probe.legacy) {
      throw new Error(
        `legacy __pinkieMessageActions was displaced by the native bridge: ${JSON.stringify(probe)}`,
      );
    }
    if (probe.keys !== KEYS || probe.entry !== "entry-answer-1") {
      throw new Error(`legacy bridge not working: ${JSON.stringify(probe)}`);
    }
    await showActionRow(page);
  },
});
