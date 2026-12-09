// K6: Metre「下一句建议」chips above the composer
// (ported from laolao-metre-suggest.js, now installed from main.ts via metre-suggest-boot.ts).
//
// Pinkie mode only (Metre is a skin mode). Per the 12-07 17:32 rule, the legacy injection this PR
// replaces is blocked so the chips in the shot can only come from the new code:
//   - laolao-metre-suggest.js  -> 200, empty body
//   - laolao-metre-suggest.css -> 200, empty body
// Nothing in cle-core dispatches `pinkie:run-view` itself yet (laolao-run-status.js does), so the
// busy -> idle transition after the last reply is replayed explicitly before the shot.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED_INJECTION = /\/laolao-metre-suggest\.(?:js|css)(?:[?#]|$)/;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "两个页面的暗色都要修。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "可以。先改哪个，登录页还是设置页？" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "暗色修复",
          displayName: "暗色修复",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "可以。先改哪个，登录页还是设置页？",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-suggest",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page.route(BLOCKED_INJECTION, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the chips show in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.reload();
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page
      .getByText("可以。先改哪个，登录页还是设置页？", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    await page.locator("openclaw-chat-pane .agent-chat__composer-shell").waitFor({ timeout: 30_000 });
    // The native bridge must be the owner; the legacy injection is blocked above.
    const owner = await page.evaluate(() => typeof window.Pinkie?.metreSuggest?.pick);
    if (owner !== "function") {
      throw new Error(`Pinkie.metreSuggest missing (${owner})`);
    }
    // Replay the run finishing: one busy run-view, then idle with the reply as last message.
    await page.evaluate(() => {
      const state = document.querySelector("openclaw-chat-pane")?.state;
      if (!state) {
        throw new Error("chat pane state missing");
      }
      const prev = state.chatRunId;
      state.chatRunId = "pr-shots-run";
      window.dispatchEvent(new Event("pinkie:run-view"));
      state.chatRunId = prev ?? null;
      window.dispatchEvent(new Event("pinkie:run-view"));
    });
    const chips = page.locator(".pk-metre-suggest .pk-metre-suggest__chip");
    await chips.nth(1).waitFor({ timeout: 30_000 });
    const labels = await chips.allTextContents();
    if (labels.join("|") !== "登录页|设置页") {
      throw new Error(`Unexpected chips: ${JSON.stringify(labels)}`);
    }
    await page.waitForTimeout(300);
  },
});
