// Run with: node --import tsx tools/pr-shots/k6-message-actions-bridge.mjs --out shots
// K6-6: native window.__pinkieMessageActions compat bridge
// (ui/src/pages/chat/message-actions-bridge.ts, booted from main.ts at DOMContentLoaded).
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-message-actions.js / laolao-message-actions.css
// are answered with an empty 200, so the bridge on the page can only be the native one.
// The shot then proves it is live: the property must be the native non-configurable
// frozen object (the injection assigns a configurable one), carry the five legacy
// members, and historyItem must resolve the last assistant bubble to its history entry —
// the call laolao-chat-usage / -metre-cite / -metre-files / -metre-preview / -artifacts /
// -session-tools make. The native action row is shown by hovering the reply.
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

await captureShots({
  name: "k6-message-actions-bridge",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    await page.reload();
    await page.getByText(ANSWER, { exact: true }).first().waitFor({ timeout: 30_000 });
    await page
      .locator(".chat-group.assistant .chat-bubble[data-message-id]")
      .last()
      .waitFor({ state: "visible", timeout: 30_000 });
    const probe = await page.evaluate(() => {
      const key = "__pinkieMessageActions";
      const descriptor = Object.getOwnPropertyDescriptor(window, key);
      const bridge = descriptor?.value;
      const bubble = [
        ...document.querySelectorAll(".chat-group.assistant .chat-bubble[data-message-id]"),
      ].at(-1);
      const pane = bubble?.closest("openclaw-chat-pane");
      const history = pane?.state?.chatMessages;
      const item = bridge?.historyItem?.(bubble?.dataset.messageId, history);
      return {
        present: Boolean(bridge),
        native: descriptor?.configurable === false && Object.isFrozen(bridge),
        keys: bridge ? Object.keys(bridge).toSorted().join(",") : "",
        entry: item?.["__openclaw"]?.id ?? null,
      };
    });
    if (!probe.present || !probe.native) {
      throw new Error(`native __pinkieMessageActions not installed: ${JSON.stringify(probe)}`);
    }
    if (probe.keys !== "failureSay,historyItem,paint,plainText,reloadHistory") {
      throw new Error(`bridge shape differs from the injection: ${probe.keys}`);
    }
    if (probe.entry !== "entry-answer-1") {
      throw new Error(`historyItem did not resolve the last reply: ${JSON.stringify(probe)}`);
    }
    // Show the native action row (copy / regenerate / thumbs) under the reply.
    await page.locator(".chat-group.assistant").last().hover();
    await page
      .locator(".pinkie-msg-row--assistant")
      .last()
      .waitFor({ state: "visible", timeout: 30_000 });
  },
});
