// K6 `laolao-metre-keys` PR screenshots (Pinkie mode).
//
// Captures the native `ui/src/styles/metre-keys.css` (wired in via
// `ui/src/styles.css`) rendering in Metre mode on the chat route, at 1440 and
// 820 widths, in both day and night themes.
//
// Blocked legacy injection file:
//   - laolao-metre-keys.css
//
// The legacy file is answered with a 200 empty `text/css` body via
// `page.route`, then the page is reloaded, so ONLY the native `metre-keys.css`
// tokens and key styles render. The script then asserts the native `--mk-wait`
// token resolved to the expected per-theme value before capturing.

import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-keys\.css(?:\?|$)/;

const sessionKey = "agent:metre:keys:current";
const now = Date.now();

const USER_TEXT = "帮我看看总谱的按键样式。";
const ASSISTANT_REPLY = "总谱按键已就绪：发送、等待与停止状态都使用原生样式。";
const DRAFT = "检查总谱按键状态";

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_REPLY }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now - 30_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "总谱按键",
          displayName: "总谱按键",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-keys",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, theme }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );

    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const applyMode = () => {
        document.documentElement.setAttribute("data-laolao-mode", "metre");
      };
      applyMode();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          applyMode();
        }
      });
    });

    await page.reload();

    await page
      .locator('html[data-laolao-mode="metre"]')
      .waitFor({ state: "attached", timeout: 30_000 });
    await page.getByText(ASSISTANT_REPLY).first().waitFor({ state: "visible", timeout: 30_000 });

    // Native metre-keys.css must supply the tokens on its own (legacy file blocked).
    const expectedWait = theme === "dark" ? "#d9a85c" : "#9a6b1f";
    await page.waitForFunction(
      (expected) =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--mk-wait")
          .trim()
          .toLowerCase() === expected,
      expectedWait,
      { timeout: 15_000 },
    );

    // A draft flips the primary send key from disabled to its enabled solid-ink style.
    const composer = page.locator(".agent-chat__composer-combobox textarea");
    await composer.focus();
    await composer.fill(DRAFT);
    await page.waitForTimeout(200);
  },
});
