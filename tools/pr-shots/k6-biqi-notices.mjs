// Run with: node --import tsx tools/pr-shots/k6-biqi-notices.mjs --out shots
// K6: Pinkie-voiced system notices migrated from laolao-biqi-notices.js into
// cle-core (ui/src/pages/chat/biqi-notices-boot.ts, wired in ui/src/main.ts).
// The installed Pinkie bundle still ships the legacy injection, so before
// navigation this file is answered with 200 and an empty body:
//   - laolao-biqi-notices.js
// (the injection has no stylesheet of its own; its styles are already in
// cle-core ui/src/styles/chat/biqi-notices.css). No other injection is blocked.
//
// The chat history ends with a gateway "⚠️ Gateway is restarting" system
// bubble. The shot shows it rewritten in Pinkie's words with the 原文 toggle
// opened, so the original English is visible underneath.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the legacy injection and Pinkie's voice are Pinkie-mode features.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-biqi-notices.mjs needs SHOTS_MODE=pinkie");
}

const RAW = "⚠️ Gateway is restarting";
const SAID = "碧琪的后台正在重启，几秒钟就回来，稍等再发～";

const now = Date.now();
const scenario = {
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我看看今天的待办。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: RAW }],
      timestamp: now - 3000,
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

async function prepare({ page }) {
  await page.route("**/laolao-biqi-notices.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-biqi-notices",
  route: "chat",
  scenario,
  prepare,
  setup: async ({ page }) => {
    const bubble = page.locator(".chat-group.assistant .chat-bubble[data-message-text]").last();
    await bubble.waitFor({ timeout: 30_000 });
    const text = bubble.locator(".chat-text");
    const toggle = text.locator(".pinkie-biqi-notice-raw-toggle");
    await toggle.waitFor({ timeout: 30_000 });
    // The legacy file is stubbed empty, so the guard and bridge can only come from the native boot.
    const native = await page.evaluate(
      ([guard, bridge]) => window[guard] === true && typeof window[bridge] === "function",
      ["__pinkieBiqiNotices", "__pinkieBiqiTranslateNotice"],
    );
    assert.equal(native, true, "native biqi-notices boot should own the guard and bridge");
    assert.ok(
      ((await text.textContent()) || "").includes(SAID),
      "the ⚠️ bubble should be in Pinkie's words",
    );
    assert.equal(await toggle.textContent(), "原文");
    await toggle.click();
    assert.equal(await toggle.textContent(), "收起");
    const raw = text.locator(".pinkie-biqi-notice-raw");
    assert.equal(await raw.isVisible(), true);
    // cleanNoticeText drops the leading ⚠️.
    assert.equal((await raw.textContent())?.trim(), "Gateway is restarting");
    await page.mouse.move(0, 0);
  },
});
