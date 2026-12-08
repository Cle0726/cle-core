// Run with: node --import tsx tools/pr-shots/k6-selection-actions.mjs --out shots
// K6: the chat text-selection toolbar migrated from laolao-selection-actions.js
// into cle-core (ui/src/pages/chat/selection-actions-toolbar.ts). The installed
// Pinkie bundle still ships the legacy injection, so before navigation this one
// file is answered with 200 and an empty body (see stubLegacyInjection):
//   - laolao-selection-actions.js
// No other injection is blocked: laolao-companion.js registers its 「问碧琪」
// action into the native window.__pinkieSelectionActions bridge, which every
// shot asserts (native accessor + the companion button inside the toolbar).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the registrant (laolao-companion.js) and the toolbar's
// styles (laolao-companion.css) are Pinkie injections.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-selection-actions.mjs needs SHOTS_MODE=pinkie");
}

const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "什么是复利？" }],
      timestamp: now - 6000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "复利就是利息也会继续产生利息，时间越长差别越大。" }],
      timestamp: now - 5000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-selection-actions.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-selection-actions",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const text = page.locator(".chat-group.assistant .chat-text").first();
    await text.waitFor({ timeout: 30_000 });
    // Let Pinkie's startup settle first: the splash and the composer's
    // auto-focus collapse a selection made while they are still running
    // (run 47969100049: the debug shot had no highlight and no toolbar).
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const native = await page.evaluate(
      () => typeof Object.getOwnPropertyDescriptor(window, "__pinkieSelectionActions")?.get,
    );
    assert.equal(native, "function", "native bridge should own __pinkieSelectionActions");
    // 「问碧琪」 comes from the deferred laolao-companion.js; wait until it is in
    // the native registry instead of assuming it registered before setup ran.
    await page.waitForFunction(
      () =>
        (window.Pinkie?.selectionActions?.getActions?.() ?? []).some(
          (action) => action.id === "ask",
        ),
      undefined,
      { timeout: 30_000 },
    );
    const bar = page.locator(".pinkie-selection-actions:not([hidden])");
    const select = () =>
      text.evaluate((node) => {
        document.activeElement?.blur?.();
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const first = walker.nextNode();
        const selection = document.getSelection();
        selection.setBaseAndExtent(first, 0, first, Math.min(first.length, 6));
        document.dispatchEvent(new Event("selectionchange"));
        return String(selection);
      });
    let shown = false;
    for (let attempt = 0; attempt < 5 && !shown; attempt += 1) {
      assert.equal(await select(), "复利就是利息");
      shown = await bar
        .waitFor({ timeout: 3_000 })
        .then(() => true)
        .catch(() => false);
    }
    assert.equal(shown, true, "selection toolbar should appear for a chat selection");
    assert.equal(await page.locator(".pinkie-selection-actions").count(), 1);
    assert.equal(await bar.getAttribute("role"), "toolbar");
    await bar.locator(".pinkie-buddy-ask").waitFor();
    assert.equal(await page.evaluate(() => String(document.getSelection())), "复利就是利息");
  },
});
