// Run with: node --import tsx tools/pr-shots/k6-metre-read.mjs --out shots
// K6: Metre 「朗读这条回答」 key migrated from laolao-metre-read.js into cle-core
// (ui/src/lib/metre-read/metre-read-boot.ts, wired by ui/src/boot/831-metre-read.ts). The
// installed Pinkie bundle still ships the legacy injection, so before
// navigation this file is answered with 200 and an empty body:
//   - laolao-metre-read.js
// (the injection has no stylesheet of its own; the key's styles stay in
// laolao-metre-cite.css, which is not part of this migration). No other
// injection is blocked.
//
// Headless Chromium has no usable voices, so speechSynthesis is replaced by a
// silent stand-in that never finishes: the shot shows the key mid-read
// (aria-pressed=true, the stop icon). Every shot asserts the native boot owns
// window.Pinkie.metreRead (only createMetreRead's instance has start()).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: Metre mode, its skin and the message footer row are Pinkie injections.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-read.mjs needs SHOTS_MODE=pinkie");
}

const now = Date.now();
const scenario = {
  assistantName: "Metre",
  // agent:metre:* puts the mode switcher in Metre ahead of laolao:active-mode.
  sessionKey: "agent:metre:main",
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "用两句话说说今天的安排。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "上午先把评审意见过一遍，改完再提交。下午留出一小时整理笔记，傍晚前把明天的清单写好。",
        },
      ],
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
    // laolao-metre-lock.js: unlocked, so no lock curtain covers the page.
    "pinkie.guard.metreStatus": { locked: false },
    "pinkie.metre.today": { ok: true },
  },
};

async function prepare({ page }) {
  await page.route("**/laolao-metre-read.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.addInitScript(() => {
    window.shotMetreUtterances = [];
    const silent = {
      getVoices: () => [{ lang: "zh-CN", name: "shot", localService: true }],
      cancel: () => {},
      speak: (utterance) => window.shotMetreUtterances.push(utterance.text),
    };
    Object.defineProperty(window, "speechSynthesis", { value: silent, configurable: true });
    // Plain constructor function: the module only checks typeof === "function" and calls new.
    window.SpeechSynthesisUtterance = function SilentUtterance(text) {
      this.text = text;
    };
  });
}

await captureShots({
  name: "k6-metre-read",
  route: "chat",
  scenario,
  prepare,
  setup: async ({ page }) => {
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
    // setup precedes the harness's splash wait. A force-click otherwise hits the
    // loading screen, not the underlying button (the old run's actual failure image).
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const answer = scenario.historyMessages[1].content[0].text;
    const group = page.locator(".chat-group.assistant").filter({ hasText: answer });
    await group.hover();
    const key = group.locator(".chat-group-footer .pk-mread");
    await key.waitFor({ state: "visible", timeout: 30_000 });
    const native = await page.evaluate(() => typeof window.Pinkie?.metreRead?.start === "function");
    assert.equal(native, true, "native metre-read boot should own window.Pinkie.metreRead");
    assert.equal(await key.getAttribute("aria-label"), "朗读");
    await key.click({ timeout: 15_000 });
    const spoken = await page.evaluate(() => window.shotMetreUtterances.join(""));
    assert.equal(
      spoken,
      answer.slice(0, answer.indexOf("。") + 1),
      "a real click must send the first sentence to the speech engine",
    );
    assert.equal(await key.getAttribute("aria-pressed"), "true");
    assert.equal(await key.getAttribute("aria-label"), "停止朗读");
    assert.equal(await page.evaluate(() => window.Pinkie.metreRead.playing), true);
    await page.mouse.move(0, 0);
  },
});
