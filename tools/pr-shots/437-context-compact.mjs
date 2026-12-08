// K6-3d context-compact (cle-core#437): the native context-ring viewer and
// manual-compact button in the composer, rendered by
// ui/src/lib/composer-extensions/context-compact.ts.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-context-compact.js   (and .css, should one ever ship)
// is answered with an empty 200 so the shot shows only what the native code
// draws, never the old injection. captureShots runs `setup` after the first
// navigation, so the route is installed there and the page reloaded once.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-context-compact\.(?:js|css)(?:\?|$)/;
const now = Date.now();

await captureShots({
  name: "437-context-compact",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:project:dashboard:current",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "帮我整理一下这段对话的要点。" }],
        timestamp: now - 3000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "好的，要点如下：一、先读旧注入；二、接上原生渲染。" }],
        stopReason: "stop",
        timestamp: now - 2000,
      },
    ],
  },
  setup: async ({ page }) => {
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
    await page.locator(".agent-chat__input textarea").waitFor({ timeout: 30000 });
    // Native K6-3d viewer only: the legacy script is blocked, so this ring can
    // only have been drawn by context-compact.ts.
    await page
      .locator(".agent-chat__composer-meta .laolao-context-viewer")
      .waitFor({ state: "attached", timeout: 15000 });
    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("437-context-compact: laolao-context-compact.js was never requested");
    } else {
      console.log(`437-context-compact: blocked ${[...blocked].join(", ")}`);
    }
  },
});
