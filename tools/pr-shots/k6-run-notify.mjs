// K6-15b run-notify parity: the one-time notification ask ("碧琪做完事，要不要敲敲你？")
// above the composer after a 60-second run, drawn by the native chat pane
// (ui/src/pages/chat/run-notify-ask.ts + chat-pane.ts) and the running mark in
// the sidebar.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-run-notify.js   (and .css, should one ever ship)
// is answered with an empty 200 so the shot shows only what the native code
// draws. captureShots runs `setup` after the first navigation, so the route is
// installed there and the page reloaded once.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-run-notify\.(?:js|css)(?:\?|$)/;
const sessionKey = "agent:project:dashboard:current";
const now = Date.now();

await captureShots({
  name: "k6-run-notify",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "把这个月的销售数据整理成一张表。" }],
        timestamp: now - 3000,
      },
    ],
  },
  setup: async ({ page, gateway }) => {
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
    // Headless Chromium reports "denied"; the ask only appears while undecided.
    await page.addInitScript(() => {
      localStorage.removeItem("pinkie.runNotify.permissionAsked.v1");
      if (typeof Notification === "function") {
        Object.defineProperty(Notification, "permission", { get: () => "default" });
      }
    });
    await page.clock.install();
    await page.reload();
    await page.locator(".agent-chat__input textarea").waitFor({ timeout: 30000 });
    await gateway.emitGatewayEvent("agent", {
      runId: "shot-run-1",
      sessionKey,
      stream: "lifecycle",
      data: { phase: "start" },
    });
    await page.clock.fastForward(61_000);
    await page.locator(".pk-notify-ask").waitFor({ timeout: 15000 });
    if (blocked.size === 0) {
      console.warn("k6-run-notify: laolao-run-notify.js was never requested");
    } else {
      console.log(`k6-run-notify: blocked ${[...blocked].join(", ")}`);
    }
  },
});
