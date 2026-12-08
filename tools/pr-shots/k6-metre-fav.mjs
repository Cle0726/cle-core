// K6 PR screenshots: `laolao-metre-fav` (model favourites) in Metre mode.
//
// Captures the native implementation only — `ui/src/lib/metre-fav/metre-fav-boot.ts`
// plus `ui/src/styles/metre-fav.css` — with the chat model picker open and the
// current model favourited, at 1440 and 820 widths, day and night.
//
// K6 isolation rule (Pinkie mode): the legacy injection files are blocked so
// nothing but native code can render the favourites UI:
//   - laolao-metre-fav.js
//   - laolao-metre-fav.css
// Both are intercepted via `page.route` and answered with 200 + an empty body,
// then the page is reloaded so the first paint already runs without them.

import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-fav\.(?:js|css)(?:\?|$)/;

const sessionKey = "agent:metre:fav:current";
const now = Date.now();

const USER_TEXT = "帮我收藏当前模型。";
const ASSISTANT_REPLY = "好的，打开模型选择器就能收藏啦。";

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [
    { id: "gpt-5.5", provider: "openai", name: "GPT-5.5" },
    { id: "claude-sonnet-4-6", provider: "anthropic", name: "Claude Sonnet 4.6" },
    { id: "gemini-2.5-pro", provider: "google", name: "Gemini 2.5 Pro" },
  ],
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
      timestamp: now - 55_000,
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
          label: "模型收藏",
          displayName: "模型收藏",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-fav",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(BLOCKED, (route) => {
      const isCss = /\.css(?:\?|$)/.test(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: isCss ? "text/css" : "text/javascript",
        body: "",
      });
    });

    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      localStorage.removeItem("pinkie:metre:fav-models:v1");
      const markMetre = () => {
        document.documentElement?.setAttribute("data-laolao-mode", "metre");
      };
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });

    await page.reload();

    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.getByText(ASSISTANT_REPLY).first().waitFor({ state: "visible", timeout: 30_000 });
    await page.waitForFunction(
      () => typeof window.Pinkie?.metre?.fav?.decoratePicker === "function",
    );

    const pickerSummary = page
      .locator(
        "details.chat-controls__model > summary, details.chat-controls__model-picker > summary",
      )
      .first();
    await pickerSummary.waitFor({ state: "visible", timeout: 30_000 });
    await pickerSummary.click();

    const favCurrent = page.locator("[data-pinkie-picker-surface] .pk-fav-current").first();
    await favCurrent.waitFor({ state: "visible", timeout: 30_000 });
    // Metre idle: full-width .pinkie-run-native__details (z-index 58) overlaps the picker's bottom edge and eats clicks (fixed in run-status.css).
    // Focus + Enter still exercises real interactive activation of .pk-fav-current.
    await favCurrent.focus();
    await page.keyboard.press("Enter");

    const favPressed = page
      .locator('[data-pinkie-picker-surface] .pk-fav-current[aria-pressed="true"]')
      .first();
    await favPressed.waitFor({ state: "visible", timeout: 15_000 });
    const pressedText = (await favPressed.textContent()) ?? "";
    if (!pressedText.includes("★ 已收藏")) {
      throw new Error(`expected favourite button to read "★ 已收藏", got: ${pressedText}`);
    }

    await page.waitForTimeout(200);
  },
});
