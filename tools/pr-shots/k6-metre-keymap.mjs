// Run with: node --import tsx tools/pr-shots/k6-metre-keymap.mjs --out shots
// K6: Metre keymap (ported from laolao-metre-keymap.js, now installed from ui/src/main.ts).
// In Metre, a bare ? opens the shortcut overview, and the overview gains the Metre rows
// (会话: ⌘/Ctrl+1…9, Ctrl+Tab; 输入框: Esc 停止 / Esc 连按两下清空; 全局: 快捷键一览 · ?).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把登录页改成蓝色主题。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，我先看一下现在的样式。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // Pinkie mode: the mode switcher derives Metre from agent:metre:* keys, and
    // metre-lock would send a locked Metre back to chat.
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
          label: "登录页",
          displayName: "登录页",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-keymap",
  route: "chat",
  scenario,
  async setup({ page }) {
    // Blocked legacy injection file (200, empty body): laolao-metre-keymap.js (it has no
    // .css). The Metre rows in the overview, and ? opening it, can then only come from the
    // native ui/src/lib/metre-keymap boot.
    await page.route(/\/laolao-metre-keymap\.(?:js|css)(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the keymap acts in).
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
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    // ? is a typed character inside the composer; press it with focus on the page.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
    await page.keyboard.press("?");
    await page
      .locator(".pinkie-shortcuts")
      .filter({ hasText: "Esc 连按两下" })
      .waitFor({ state: "visible", timeout: 30_000 });
  },
});
